'use client'

import { useEffect, useImperativeHandle, useRef, useState, forwardRef, useMemo } from 'react'
import 'leaflet/dist/leaflet.css'
import { createBaseLayers } from '@/lib/mapBaseLayers'
import { prepareMapContainer, enableClickToFly, flyToFocus } from '@/lib/mapFocus'
import {
  GEO_KIND_COLOR, GEO_KIND_LABEL, type GeoPoint, type GeoKind, shortDate,
} from '@/lib/intel-client'
import clsx from 'clsx'
import { useGraphTheme, type GraphTheme } from '@/lib/chart-theme'

// ---------------------------------------------------------------------------
// GIS crime map (spec §8, §9, §17).
//
// Reuses the Leaflet stack and Google hybrid base layers the RNP and RDF map
// views already run on, so this is the same map surface operators know rather
// than a second, differently-behaved one.
//
// Markers are drawn per event kind (crime scene, incident, residence, custody,
// sighting…) and clustered by hand at low zoom — a grid-cell aggregation, which
// is enough for the marker volumes this API returns and keeps the dependency
// list unchanged.
// ---------------------------------------------------------------------------

export interface IntelMapHandle {
  /** PNG data URL of the current view, for embedding in the report (spec §17). */
  toPNG(): Promise<string>
  focus(pointId: string): void
  fit(): void
}

interface Props {
  points: GeoPoint[]
  selectedNodeId?: string | null
  onSelectPoint?: (point: GeoPoint) => void
  height?: number
  /** Rendered into the exported image so the artefact carries its context. */
  caption?: string
}

type LeafletModule = typeof import('leaflet')
/* eslint-disable @typescript-eslint/no-explicit-any */
type LMap = any
type LLayer = any

const RWANDA_CENTER: [number, number] = [-1.9403, 29.8739]

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Distinct marker silhouettes per kind — colour alone is not accessible. */
function markerHtml(kind: GeoKind, count: number, active: boolean): string {
  const color = GEO_KIND_COLOR[kind] ?? '#cbd5e1'
  if (count > 1) {
    const size = count > 50 ? 44 : count > 10 ? 38 : 32
    return `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};
      opacity:.88;border:2px solid rgb(var(--c-slate-900));display:flex;align-items:center;justify-content:center;
      color:rgb(var(--c-slate-900));font-weight:800;font-size:${size / 3}px;box-shadow:0 0 0 4px ${color}33">${count}</div>`
  }
  const glyph: Record<GeoKind, string> = {
    CRIME_SCENE: '✖', INCIDENT: '!', RESIDENCE: '⌂', WORKPLACE: '▣', CUSTODY: '▤',
    SIGHTING: '◉', REPORT: '✎', BIRTHPLACE: '★', CASE: '▲', OTHER: '•',
  }
  const ring = active ? `box-shadow:0 0 0 5px ${color}66;` : ''
  return `<div style="width:24px;height:24px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);
    background:${color};border:2px solid rgb(var(--c-slate-900));${ring}display:flex;align-items:center;justify-content:center">
    <span style="transform:rotate(45deg);color:rgb(var(--c-slate-900));font-weight:800;font-size:12px;line-height:1">${glyph[kind] ?? '•'}</span>
  </div>`
}

function popupHtml(points: GeoPoint[]): string {
  const head = points.length > 1
    ? `<p style="margin:0 0 6px;font-weight:700;color:rgb(var(--c-slate-200))">${points.length} records at this location</p>`
    : ''
  const body = points.slice(0, 8).map(p => `
    <div style="padding:6px 0;border-top:1px solid rgb(var(--c-slate-800))">
      <p style="margin:0;font-weight:600;color:rgb(var(--c-slate-200));font-size:12px">${esc(p.label)}</p>
      <p style="margin:2px 0 0;color:rgb(var(--c-slate-400));font-size:10px">
        ${esc(GEO_KIND_LABEL[p.kind] ?? p.kind)}${p.occurred_at ? ` · ${esc(shortDate(p.occurred_at))}` : ''}
      </p>
      <p style="margin:2px 0 0;color:rgb(var(--c-slate-500));font-size:10px">
        Source: ${esc(p.provenance.record_type)}${p.provenance.source_institution ? ` · ${esc(p.provenance.source_institution)}` : ''}${p.provenance.reference ? ` · ${esc(p.provenance.reference)}` : ''}
      </p>
      ${[p.village, p.cell, p.sector, p.district, p.province].filter(Boolean).length
        ? `<p style="margin:2px 0 0;color:rgb(var(--c-slate-500));font-size:10px">${esc([p.village, p.cell, p.sector, p.district, p.province].filter(Boolean).join(', '))}</p>`
        : ''}
    </div>`).join('')
  const more = points.length > 8 ? `<p style="margin:6px 0 0;color:rgb(var(--c-slate-500));font-size:10px">+${points.length - 8} more</p>` : ''
  return `<div style="min-width:210px;max-width:290px;font-family:system-ui,sans-serif">${head}${body}${more}</div>`
}

export const IntelMap = forwardRef<IntelMapHandle, Props>(function IntelMap({
  points, selectedNodeId, onSelectPoint, height = 460, caption,
}, ref) {
  // The report figure is drawn to a 2D canvas, which cannot read CSS variables.
  const gt = useGraphTheme()
  const divRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<LMap | null>(null)
  const LRef = useRef<LeafletModule | null>(null)
  const layerRef = useRef<LLayer | null>(null)
  const markerIndex = useRef<Map<string, LLayer>>(new Map())

  const [ready, setReady] = useState(false)
  const [hiddenKinds, setHiddenKinds] = useState<Set<GeoKind>>(new Set())
  const [cluster, setCluster] = useState(true)

  const visible = useMemo(
    () => points.filter(p => !hiddenKinds.has(p.kind)),
    [points, hiddenKinds],
  )

  const kindCounts = useMemo(() => {
    const m = new Map<GeoKind, number>()
    for (const p of points) m.set(p.kind, (m.get(p.kind) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [points])

  // ── Initialise Leaflet ──────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      // Leaflet touches `window` at import time, so it can only be loaded in the
      // browser — every map in this codebase loads it the same way.
      const L = (await import('leaflet')) as unknown as LeafletModule
      if (mapRef.current || !prepareMapContainer(divRef.current, cancelled)) return

      LRef.current = L
      const map = (L as any).map(divRef.current, {
        center: RWANDA_CENTER,
        zoom: 8,
        zoomControl: true,
        preferCanvas: true,
      })
      // Same base-layer set (and same satellite+streets default) as the RNP and
      // RDF map views, so operators get one map surface across the system.
      const { layers, initialLayer } = createBaseLayers(L as any)
      initialLayer.addTo(map)
      ;(L as any).control.layers(layers, {}, { position: 'topright', collapsed: true }).addTo(map)

      layerRef.current = (L as any).layerGroup().addTo(map)
      // Clicking a point flies the camera down onto it, Google Earth style.
      enableClickToFly(L, map)
      mapRef.current = map
      setReady(true)
    })()

    return () => {
      cancelled = true
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
      layerRef.current = null
      markerIndex.current.clear()
    }
  }, [])

  // ── Draw markers ────────────────────────────────────────────────────────
  useEffect(() => {
    const L = LRef.current
    const map = mapRef.current
    const layer = layerRef.current
    if (!ready || !L || !map || !layer) return

    layer.clearLayers()
    markerIndex.current.clear()
    if (visible.length === 0) return

    // Grid clustering: bucket by rounded coordinate. The cell shrinks as zoom
    // increases so markers separate naturally instead of popping apart.
    const zoom = map.getZoom() ?? 8
    const precision = !cluster ? 6 : zoom >= 14 ? 5 : zoom >= 11 ? 3 : zoom >= 9 ? 2 : 1
    const buckets = new Map<string, GeoPoint[]>()
    for (const p of visible) {
      const key = `${p.lat.toFixed(precision)},${p.lng.toFixed(precision)}`
      const list = buckets.get(key)
      if (list) list.push(p)
      else buckets.set(key, [p])
    }

    for (const [, group] of buckets) {
      const head = group[0]
      const active = !!selectedNodeId && group.some(
        p => p.node_id === selectedNodeId || p.subject_node_id === selectedNodeId
      )
      const lat = group.reduce((s, p) => s + p.lat, 0) / group.length
      const lng = group.reduce((s, p) => s + p.lng, 0) / group.length

      const marker = (L as any).marker([lat, lng], {
        icon: (L as any).divIcon({
          html: markerHtml(head.kind, group.length, active),
          className: 'ims-intel-marker',
          iconSize: group.length > 1 ? [38, 38] : [24, 24],
          iconAnchor: group.length > 1 ? [19, 19] : [12, 24],
        }),
        zIndexOffset: active ? 1000 : 0,
      })
      marker.bindPopup(popupHtml(group), { maxWidth: 320 })
      marker.on('click', () => onSelectPoint?.(head))
      marker.addTo(layer)
      for (const p of group) markerIndex.current.set(p.id, marker)
    }

    const onZoom = () => {
      // Re-bucket on zoom by nudging the effect through a state-free redraw.
      const evt = new CustomEvent('ims-intel-map-zoom')
      divRef.current?.dispatchEvent(evt)
    }
    map.on('zoomend', onZoom)
    return () => { map.off('zoomend', onZoom) }
  }, [ready, visible, cluster, selectedNodeId, onSelectPoint])

  // The workspace hides the map with CSS rather than unmounting it, so that
  // full-screen mode does not reset the operator's pan and zoom. Leaflet
  // measures its container on creation, so a map that was laid out while hidden
  // renders as a grey box until it is told to re-measure.
  useEffect(() => {
    const el = divRef.current
    if (!el || !ready) return
    const ro = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect
      if (!r || r.width === 0 || r.height === 0) return
      mapRef.current?.invalidateSize({ animate: false })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ready])

  // Redraw when the user zooms so cluster granularity tracks the view.
  const [, forceRedraw] = useState(0)
  useEffect(() => {
    const el = divRef.current
    if (!el) return
    const h = () => forceRedraw(x => x + 1)
    el.addEventListener('ims-intel-map-zoom', h)
    return () => el.removeEventListener('ims-intel-map-zoom', h)
  }, [])

  // ── Fit to the points we have ───────────────────────────────────────────
  const fit = () => {
    const L = LRef.current, map = mapRef.current
    if (!L || !map || visible.length === 0) return
    if (visible.length === 1) {
      map.setView([visible[0].lat, visible[0].lng], 14)
      return
    }
    const bounds = (L as any).latLngBounds(visible.map(p => [p.lat, p.lng]))
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 })
  }

  const fitKey = visible.map(p => p.id).join('|')
  useEffect(() => {
    if (ready && visible.length) fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitKey])

  useImperativeHandle(ref, () => ({
    fit,
    focus(pointId: string) {
      const marker = markerIndex.current.get(pointId)
      const point = points.find(p => p.id === pointId)
      if (marker && mapRef.current && point) {
        // Opening the popup triggers the click-to-fly camera move; an already
        // open popup fires no event, so fly there directly.
        if (marker.isPopupOpen?.()) flyToFocus(mapRef.current, { lat: point.lat, lng: point.lng })
        else marker.openPopup()
      }
    },
    async toPNG() {
      // Leaflet composites DOM tiles, so there is no canvas to read back and no
      // way to rasterise cross-origin tiles without tainting it. What CAN be
      // exported faithfully is the marker geometry, so the report gets a
      // vector plot of the same points over the same bounds, clearly labelled
      // as a plot rather than a screenshot.
      return renderPointPlot(visible, gt, caption)
    },
  }), [points, visible, caption, gt, fit])

  const toggleKind = (kind: GeoKind) => {
    setHiddenKinds(prev => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-800" style={{ height }}>
      <div ref={divRef} className="h-full w-full bg-slate-950" />

      {/* Legend / layer switches — spec §8 wants layers per event type */}
      <div className="absolute left-2 top-2 z-[500] max-w-[190px] rounded-lg border border-slate-700 bg-slate-900/95 p-2 backdrop-blur">
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Location types</p>
        <div className="space-y-0.5">
          {kindCounts.map(([kind, count]) => (
            <button
              key={kind}
              onClick={() => toggleKind(kind)}
              className={clsx(
                'flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12px] transition hover:bg-slate-800',
                hiddenKinds.has(kind) && 'opacity-35'
              )}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: GEO_KIND_COLOR[kind] }} />
              <span className="flex-1 truncate text-slate-300">{GEO_KIND_LABEL[kind] ?? kind}</span>
              <span className="font-mono text-slate-500">{count}</span>
            </button>
          ))}
          {kindCounts.length === 0 && (
            <p className="text-[12px] text-slate-500">No mapped locations</p>
          )}
        </div>
        <div className="mt-2 flex gap-1 border-t border-slate-800 pt-2">
          <button
            onClick={() => setCluster(c => !c)}
            className={clsx(
              'flex-1 rounded px-1.5 py-1 text-[12px] font-medium transition',
              cluster ? 'bg-slate-800 text-slate-300' : 'bg-sky-950 text-sky-300'
            )}
          >
            {cluster ? 'Clustered' : 'All markers'}
          </button>
          <button
            onClick={fit}
            className="rounded bg-slate-800 px-1.5 py-1 text-[12px] font-medium text-slate-300 transition hover:bg-slate-700"
          >
            Fit
          </button>
        </div>
      </div>

      {visible.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p className="rounded-lg bg-slate-900/90 px-3 py-2 text-xs text-slate-400 backdrop-blur">
            No geographic information is recorded for these entities.
          </p>
        </div>
      )}
    </div>
  )
})

/**
 * Vector plot of the mapped points, used as the report's geographic figure.
 *
 * Deliberately not a basemap screenshot: the tile providers are third-party and
 * cross-origin, so a canvas that drew them could not be read back, and shipping
 * an unreadable or silently-blank image into an intelligence report is worse
 * than shipping an honest plot of the coordinates with a scale and a legend.
 */
async function renderPointPlot(points: GeoPoint[], gt: GraphTheme, caption?: string): Promise<string> {
  if (points.length === 0) return ''
  const W = 1000, H = 640, PAD = 60

  const lats = points.map(p => p.lat), lngs = points.map(p => p.lng)
  let minLat = Math.min(...lats), maxLat = Math.max(...lats)
  let minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
  // A single point (or a perfectly collinear set) has zero extent — give it one.
  const padLat = Math.max(0.01, (maxLat - minLat) * 0.15)
  const padLng = Math.max(0.01, (maxLng - minLng) * 0.15)
  minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng

  const x = (lng: number) => PAD + ((lng - minLng) / (maxLng - minLng)) * (W - PAD * 2)
  const y = (lat: number) => H - PAD - ((lat - minLat) / (maxLat - minLat)) * (H - PAD * 2)

  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')
  if (!g) return ''

  g.fillStyle = gt.bg; g.fillRect(0, 0, W, H)

  // Graticule
  g.strokeStyle = gt.grid; g.lineWidth = 1
  g.font = '10px system-ui, sans-serif'; g.fillStyle = gt.labelFaint
  for (let i = 0; i <= 4; i++) {
    const lat = minLat + ((maxLat - minLat) * i) / 4
    const lng = minLng + ((maxLng - minLng) * i) / 4
    const py = y(lat), px = x(lng)
    g.beginPath(); g.moveTo(PAD, py); g.lineTo(W - PAD, py); g.stroke()
    g.beginPath(); g.moveTo(px, PAD); g.lineTo(px, H - PAD); g.stroke()
    g.fillText(lat.toFixed(3), 6, py + 3)
    g.fillText(lng.toFixed(3), px - 18, H - PAD + 16)
  }

  for (const p of points) {
    const px = x(p.lng), py = y(p.lat)
    g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2)
    g.fillStyle = GEO_KIND_COLOR[p.kind] ?? '#cbd5e1'
    g.globalAlpha = 0.9; g.fill(); g.globalAlpha = 1
    g.strokeStyle = gt.nodeOutline; g.lineWidth = 1.5; g.stroke()
  }

  // Legend
  const kinds = [...new Set(points.map(p => p.kind))]
  g.font = '11px system-ui, sans-serif'
  kinds.forEach((kind, i) => {
    const ly = PAD + i * 18
    g.beginPath(); g.arc(W - PAD - 130, ly, 5, 0, Math.PI * 2)
    g.fillStyle = GEO_KIND_COLOR[kind] ?? '#cbd5e1'; g.fill()
    g.fillStyle = gt.label
    g.fillText(GEO_KIND_LABEL[kind] ?? kind, W - PAD - 118, ly + 4)
  })

  g.fillStyle = gt.labelFaint; g.font = '11px system-ui, sans-serif'
  g.fillText(
    caption ?? `${points.length} mapped location${points.length === 1 ? '' : 's'} — coordinate plot (WGS 84)`,
    PAD, 26,
  )
  g.fillText('Coordinate plot of recorded locations — not a basemap rendering.', PAD, H - 16)

  return canvas.toDataURL('image/png')
}
