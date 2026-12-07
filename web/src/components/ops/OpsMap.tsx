'use client'
// ---------------------------------------------------------------------------
// The operations map canvas: Leaflet + Leaflet-Geoman.
//
// Owns only what is on screen. The plan itself lives in OpsWorkspace; this
// component draws `objects`, turns clicks and drags into callbacks, and runs
// the transient tools (measure, range rings) that never touch the plan.
//
// Loaded with next/dynamic({ ssr: false }) — Leaflet needs `window`.
// ---------------------------------------------------------------------------
import { useEffect, useRef, type MutableRefObject } from 'react'
import L from 'leaflet'
import '@geoman-io/leaflet-geoman-free'
import 'leaflet/dist/leaflet.css'
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'
import { createBaseLayers } from '@/lib/mapBaseLayers'
import { renderSymbolSvg, shapeStyle, AFFILIATION_COLORS } from '@/lib/ops/symbols'
import {
  arrowHead, bearingDeg, distanceM, formatArea, formatBearing, formatDistance, rangeRings,
  simplifyLine, areaM2, type LngLat,
} from '@/lib/ops/geometry'
import { gridSpacingForZoom, utmGridLines } from '@/lib/ops/coords'
import type { Geometry, MapObject, ObjKind } from '@/lib/ops/types'

export type Tool =
  | { type: 'select' }
  | { type: 'place'; symbol: string }
  | { type: 'draw'; kind: 'line' | 'polygon' | 'rectangle' | 'circle'; graphic?: string }
  | { type: 'freehand' }
  | { type: 'text' }
  | { type: 'measure' }
  | { type: 'rings' }

export type LayerKey = 'symbols' | 'areas' | 'graphics' | 'routes' | 'labels'
export type LayerState = Record<LayerKey, { on: boolean; opacity: number }> & { grid: boolean }

export const DEFAULT_LAYERS: LayerState = {
  symbols:  { on: true, opacity: 1 },
  areas:    { on: true, opacity: 1 },
  graphics: { on: true, opacity: 1 },
  routes:   { on: true, opacity: 1 },
  labels:   { on: true, opacity: 1 },
  grid: false,
}

/** The base maps offered, by the names lib/mapBaseLayers gives them. */
export const BASE_MAPS = [
  { name: '🗺️ Streets', key: 'ops.base.street' },
  { name: '🛰️ Satellite + Streets', key: 'ops.base.satellite' },
  { name: '⛰️ Terrain', key: 'ops.base.terrain' },
  { name: '🌑 Dark (Tactical)', key: 'ops.base.dark' },
] as const

export interface NewShape {
  kind: ObjKind
  graphic_type: string | null
  symbol_code: string | null
  geometry: Geometry
  radius_m: number | null
}

export interface OpsMapHandle {
  flyTo(lat: number, lng: number, zoom?: number): void
  fitObjects(objects: MapObject[]): void
  mark(lat: number, lng: number): void
  /** Turn rotation handles on or off for the selected shape. Returns the new state. */
  toggleRotate(id: string): boolean
  /** Show where the other people in the plan are pointing. */
  setPeers(peers: { id: string; name: string; color: string; lat: number; lng: number }[]): void
  /** Live GPS trackers committed to the operation. */
  setTrackers(trackers: { id: string; name: string; kind: 'OFFICER' | 'VEHICLE'; color: string; lat: number; lng: number; outside: boolean }[]): void
}

interface Props {
  /** Filled with the map's imperative handle once it exists. */
  handleRef: MutableRefObject<OpsMapHandle | null>
  objects: MapObject[]
  /** Bump to force every object to redraw, e.g. after a drag whose save was cancelled. */
  redrawNonce: number
  selectedId: string | null
  tool: Tool
  editable: boolean
  phaseFilter: string | null
  layers: LayerState
  baseMap: string
  ringDistances: number[]
  onSelect(id: string | null): void
  onCreate(shape: NewShape): void
  onGeometryChange(id: string, geometry: Geometry, radiusM: number | null): void
  onCursor(lat: number, lng: number): void
  onMeasure?(text: string | null): void
}

interface Drawn { group: L.FeatureGroup; main: L.Layer; sig: string }

function layerOf(o: MapObject): LayerKey {
  if (o.kind === 'symbol') return 'symbols'
  if (o.kind === 'text') return 'labels'
  if (o.graphic_type === 'ROUTE' || o.kind === 'route') return 'routes'
  if (o.kind === 'line' || o.kind === 'freehand') return 'graphics'
  return 'areas'
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const toLatLng = (c: [number, number]): L.LatLngTuple => [c[1], c[0]]

/** Geometry of a Leaflet layer as stored GeoJSON (circles: centre point + radius). */
function geometryOf(layer: L.Layer): { geometry: Geometry; radius: number | null } {
  if (layer instanceof L.Circle) {
    const c = layer.getLatLng()
    return { geometry: { type: 'Point', coordinates: [c.lng, c.lat] }, radius: Math.round(layer.getRadius()) }
  }
  const gj = (layer as L.Polyline | L.Marker).toGeoJSON()
  return { geometry: gj.geometry as unknown as Geometry, radius: null }
}

/** Keeps a click on an object from also reaching the map's own click handler. */
const stopMapClick = (e: L.LeafletEvent) => { L.DomEvent.stopPropagation(e as unknown as Event) }

export default function OpsMap(props: Props) {
  const divRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const baseRef = useRef<{ layers: Record<string, L.Layer>; current: L.Layer | null }>({ layers: {}, current: null })
  const drawnRef = useRef<Map<string, Drawn>>(new Map())
  const gridRef = useRef<L.LayerGroup | null>(null)
  const toolLayerRef = useRef<L.LayerGroup | null>(null)
  const markRef = useRef<L.CircleMarker | null>(null)
  const peerLayerRef = useRef<L.LayerGroup | null>(null)
  const trackerLayerRef = useRef<L.LayerGroup | null>(null)
  // Callbacks change every render; handlers registered once read the latest through this.
  const propsRef = useRef(props)
  propsRef.current = props

  props.handleRef.current = {
    flyTo(lat, lng, zoom) {
      mapRef.current?.flyTo([lat, lng], zoom ?? Math.max(mapRef.current.getZoom(), 15), { duration: 0.8 })
    },
    fitObjects(objects) {
      const map = mapRef.current
      if (!map || objects.length === 0) return
      const b = L.latLngBounds([])
      for (const o of objects) {
        const g = L.geoJSON(o.geometry as GeoJSON.Geometry)
        b.extend(g.getBounds())
        if (o.kind === 'circle' && o.radius_m && o.geometry.type === 'Point') {
          b.extend(L.latLng(toLatLng(o.geometry.coordinates)).toBounds(o.radius_m * 2))
        }
      }
      if (b.isValid()) map.fitBounds(b.pad(0.15), { maxZoom: 17 })
    },
    mark(lat, lng) {
      const map = mapRef.current
      if (!map) return
      markRef.current?.remove()
      markRef.current = L.circleMarker([lat, lng], {
        radius: 12, color: '#f59e0b', weight: 3, fill: false, className: 'ops-mark',
      }).addTo(map)
    },
    setPeers(peers) {
      const layer = peerLayerRef.current
      if (!layer) return
      layer.clearLayers()
      for (const p of peers) {
        L.circleMarker([p.lat, p.lng], {
          radius: 6, color: '#ffffff', weight: 2, fillColor: p.color, fillOpacity: 1, interactive: false,
        })
          .bindTooltip(p.name, { permanent: true, direction: 'right', offset: [8, 0], className: 'ops-peer-label' })
          .addTo(layer)
      }
    },
    setTrackers(trackers) {
      const layer = trackerLayerRef.current
      if (!layer) return
      layer.clearLayers()
      for (const t of trackers) {
        const ring = t.outside ? 'box-shadow:0 0 0 3px #ef4444;' : ''
        L.marker([t.lat, t.lng], {
          interactive: false, zIndexOffset: 1000,
          icon: L.divIcon({
            className: '', iconSize: [26, 26], iconAnchor: [13, 13],
            html: `<div style="width:26px;height:26px;border-radius:50%;background:${t.color};border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-size:12px;${ring}">${t.kind === 'VEHICLE' ? '🚓' : '👮'}</div>`,
          }),
        })
          .bindTooltip(t.name, { permanent: true, direction: 'right', offset: [14, 0], className: 'ops-peer-label' })
          .addTo(layer)
      }
    },
    toggleRotate(id) {
      const d = drawnRef.current.get(id)
      const pm = (d?.main as unknown as { pm?: { rotateEnabled?(): boolean; enableRotate?(): void; disableRotate?(): void } })?.pm
      if (!pm?.enableRotate || !pm.rotateEnabled) return false
      if (pm.rotateEnabled()) { pm.disableRotate?.(); return false }
      pm.enableRotate()
      return true
    },
  }

  // ── Map initialisation: once ────────────────────────────────────────────────
  useEffect(() => {
    if (!divRef.current || mapRef.current) return
    const map = L.map(divRef.current, {
      center: [-1.9403, 29.8739], zoom: 9, zoomSnap: 0.5, zoomDelta: 0.5, doubleClickZoom: true,
    })
    mapRef.current = map

    const { layers } = createBaseLayers(L, { includeGoogle: false })
    baseRef.current.layers = layers as Record<string, L.Layer>

    L.control.scale({ position: 'bottomleft', metric: true, imperial: false }).addTo(map)

    const North = L.Control.extend({
      onAdd() {
        const d = L.DomUtil.create('div', 'ops-north')
        d.innerHTML = '<svg width="34" height="44" viewBox="0 0 34 44" aria-label="North"><path d="M17 4 L27 30 L17 24 L7 30 Z" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.5"/><path d="M17 4 L17 24 L7 30 Z" fill="#0f172a"/><text x="17" y="42" text-anchor="middle" font-size="11" font-weight="700" fill="#e2e8f0" stroke="#0f172a" stroke-width="0.6" font-family="Arial">N</text></svg>'
        return d
      },
    })
    new North({ position: 'topright' }).addTo(map)

    gridRef.current = L.layerGroup().addTo(map)
    toolLayerRef.current = L.layerGroup().addTo(map)
    peerLayerRef.current = L.layerGroup().addTo(map)
    trackerLayerRef.current = L.layerGroup().addTo(map)

    map.pm.setGlobalOptions({ snappable: true, snapDistance: 14, allowSelfIntersection: false })
    map.pm.setPathOptions({ color: '#2563eb', weight: 3 })

    let frame = 0
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        propsRef.current.onCursor(e.latlng.lat, e.latlng.lng)
      })
    })

    map.on('pm:create', (e: { layer: L.Layer; shape: string }) => {
      const tool = propsRef.current.tool
      e.layer.remove()
      if (tool.type !== 'draw') return
      const { geometry, radius } = geometryOf(e.layer)
      const kind: ObjKind = tool.graphic === 'ROUTE' ? 'route' : tool.kind
      propsRef.current.onCreate({
        kind, graphic_type: tool.graphic ?? null, symbol_code: null, geometry, radius_m: radius,
      })
    })

    const style = document.createElement('style')
    style.id = 'ops-map-css'
    style.textContent = `
      .ops-north { pointer-events:none; filter: drop-shadow(0 1px 2px rgba(0,0,0,.6)); }
      .ops-symbol { background:none; border:none; }
      .ops-symbol.ops-selected svg { filter: drop-shadow(0 0 4px #f59e0b) drop-shadow(0 0 2px #f59e0b); }
      .ops-label { background:rgba(15,23,42,.82); color:#f1f5f9; border:none; box-shadow:none; font:600 11px/1.2 system-ui,sans-serif; padding:1px 5px; border-radius:3px; white-space:nowrap; }
      .ops-label::before { display:none; }
      .ops-text { background:none; border:none; font:700 14px/1.1 system-ui,sans-serif; white-space:nowrap; text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 2px #fff; }
      .ops-grid-label { background:none; border:none; font:600 10px/1 'courier new',monospace; color:#0f172a; text-shadow:0 0 3px #fff,0 0 3px #fff; }
      .ops-measure { background:rgba(15,23,42,.9); color:#fde68a; border:1px solid #f59e0b; font:600 12px/1.3 system-ui,sans-serif; border-radius:4px; }
      .ops-peer-label { background:rgba(15,23,42,.85); color:#f1f5f9; border:none; box-shadow:none; font:600 10px/1.2 system-ui,sans-serif; padding:1px 5px; border-radius:3px; white-space:nowrap; }
      .ops-peer-label::before { display:none; }
      .ops-mark { animation: ops-mark-pulse 1.2s ease-out 3; }
      @keyframes ops-mark-pulse { 0%{stroke-opacity:1} 100%{stroke-opacity:.2} }
      .leaflet-container.ops-crosshair { cursor: crosshair; }
    `
    if (!document.getElementById('ops-map-css')) document.head.appendChild(style)

    return () => {
      map.remove()
      mapRef.current = null
      drawnRef.current.clear()
    }
  }, [])

  // ── Base map ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const next = baseRef.current.layers[props.baseMap] ?? Object.values(baseRef.current.layers)[0]
    if (!next || next === baseRef.current.current) return
    baseRef.current.current?.remove()
    next.addTo(map)
    baseRef.current.current = next
  }, [props.baseMap])

  // ── Objects ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const { objects, selectedId, editable, phaseFilter, layers } = props
    const drawn = drawnRef.current
    const keep = new Set<string>()

    for (const o of objects) {
      const lk = layerOf(o)
      const visible = layers[lk].on && (!phaseFilter || !o.phase_id || o.phase_id === phaseFilter)
      if (!visible) continue
      keep.add(o.id)
      const selected = o.id === selectedId
      const sig = JSON.stringify([o, selected, editable, layers[lk].opacity, layers.labels.on, props.redrawNonce])
      const existing = drawn.get(o.id)
      if (existing && existing.sig === sig) continue
      existing?.group.remove()
      const d = drawObject(o, selected, editable, layers[lk].opacity, layers.labels.on)
      d.group.addTo(map)
      drawn.set(o.id, { ...d, sig })
    }
    for (const [id, d] of drawn) {
      if (!keep.has(id)) {
        d.group.remove()
        drawn.delete(id)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.objects, props.selectedId, props.editable, props.phaseFilter, props.layers, props.redrawNonce])

  function drawObject(o: MapObject, selected: boolean, editable: boolean, opacity: number, labelsOn: boolean):
    { group: L.FeatureGroup; main: L.Layer } {
    const group = L.featureGroup()
    let main: L.Layer
    const g = o.geometry
    const select = (e: L.LeafletEvent) => {
      if (propsRef.current.tool.type !== 'select') return
      stopMapClick(e)
      propsRef.current.onSelect(o.id)
    }

    if ((o.kind === 'symbol' || o.kind === 'text') && g.type === 'Point') {
      const latlng = toLatLng(g.coordinates)
      const icon = o.kind === 'symbol'
        ? L.divIcon({
          className: `ops-symbol${selected ? ' ops-selected' : ''}`,
          html: renderSymbolSvg({
            code: o.symbol_code ?? 'CUSTOM', affiliation: o.affiliation, status: o.status,
            institution: o.properties?.institution, echelon: o.properties?.echelon,
            customText: o.properties?.custom_text, customColor: o.properties?.custom_color, size: 38,
          }),
          iconSize: [38, 38], iconAnchor: [19, 19],
        })
        : L.divIcon({
          className: `ops-text${selected ? ' ops-selected' : ''}`,
          html: `<span style="color:${AFFILIATION_COLORS[o.affiliation].line}">${esc(o.label || '…')}</span>`,
          iconSize: undefined, iconAnchor: [0, 10],
        })
      const marker = L.marker(latlng, { icon, opacity, draggable: selected && editable, keyboard: false })
      if (o.kind === 'symbol' && o.label && labelsOn) {
        marker.bindTooltip(esc(o.label), { permanent: true, direction: 'bottom', offset: [0, 16], className: 'ops-label' })
      }
      marker.on('dragend', () => {
        const p = marker.getLatLng()
        propsRef.current.onGeometryChange(o.id, { type: 'Point', coordinates: [p.lng, p.lat] }, null)
      })
      main = marker
    } else if (o.kind === 'circle' && g.type === 'Point') {
      const s = shapeStyle(o)
      main = L.circle(toLatLng(g.coordinates), {
        radius: o.radius_m ?? 50, color: s.color, weight: s.weight, dashArray: s.dashArray ?? undefined,
        fillColor: s.fillColor, fillOpacity: s.fillOpacity * opacity, opacity: s.opacity * opacity,
      })
    } else if (g.type === 'LineString') {
      const s = shapeStyle(o)
      const latlngs = g.coordinates.map(toLatLng)
      if (o.graphic_type === 'ROUTE') {
        // White casing under the route keeps it readable over any base map.
        L.polyline(latlngs, { color: '#ffffff', weight: s.weight + 4, opacity: 0.8 * opacity, interactive: false }).addTo(group)
      }
      main = L.polyline(latlngs, {
        color: s.color, weight: s.weight, dashArray: s.dashArray ?? undefined, opacity: s.opacity * opacity,
      })
      if (o.graphic_type === 'AXIS') {
        const head = arrowHead(g.coordinates as LngLat[], 80)
        if (head && head.type === 'Polygon') {
          L.polygon(head.coordinates[0].map(toLatLng), {
            color: s.color, fillColor: s.color, fillOpacity: opacity, weight: 1, interactive: false,
          }).addTo(group)
        }
      }
      if (o.graphic_type === 'PHASE_LINE' && labelsOn) {
        const name = `PL ${o.label ?? ''}`.trim()
        for (const end of [latlngs[0], latlngs[latlngs.length - 1]]) {
          L.tooltip({ permanent: true, direction: 'top', className: 'ops-label' })
            .setLatLng(end).setContent(esc(name)).addTo(group)
        }
      }
    } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      const s = shapeStyle(o)
      const latlngs = g.type === 'Polygon'
        ? g.coordinates.map(r => r.map(toLatLng))
        : g.coordinates.map(p => p.map(r => r.map(toLatLng)))
      main = L.polygon(latlngs as L.LatLngExpression[][], {
        color: s.color, weight: s.weight, dashArray: s.dashArray ?? undefined,
        fillColor: s.fillColor, fillOpacity: s.fillOpacity * opacity, opacity: s.opacity * opacity,
      })
    } else {
      main = L.layerGroup()
    }

    // Labels for areas and lines (symbols carry their own tooltip).
    if (labelsOn && o.kind !== 'symbol' && o.kind !== 'text' && o.graphic_type !== 'PHASE_LINE' && (o.label || o.properties?.cell_no)) {
      const text = o.graphic_type === 'SEARCH_CELL' ? String(o.properties?.cell_no ?? o.label) : o.label!
      ;(main as L.Path).bindTooltip?.(esc(text), {
        permanent: true, direction: 'center', className: 'ops-label',
      })
    }

    main.on('click', select)
    group.addLayer(main)

    if (selected && editable && !(main instanceof L.Marker)) {
      const pmLayer = main as L.Layer & { pm?: { enable(o?: object): void } }
      pmLayer.pm?.enable({ allowSelfIntersection: false, snappable: true })
      main.on('pm:edit', () => {
        const { geometry, radius } = geometryOf(main)
        propsRef.current.onGeometryChange(o.id, geometry, radius)
      })
      main.on('pm:rotateend', () => {
        const { geometry, radius } = geometryOf(main)
        propsRef.current.onGeometryChange(o.id, geometry, radius)
      })
    }
    if (selected && !(main instanceof L.Marker)) {
      ;(main as L.Path).setStyle?.({ color: '#f59e0b' })
    }
    return { group, main }
  }

  // ── Tools ────────────────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current
    const toolLayer = toolLayerRef.current
    if (!map || !toolLayer) return
    const tool = props.tool
    const container = map.getContainer()
    const cleanups: (() => void)[] = []

    map.pm.disableDraw()
    toolLayer.clearLayers()
    propsRef.current.onMeasure?.(null)
    container.classList.toggle('ops-crosshair', tool.type !== 'select')

    if (tool.type === 'select') {
      const onClick = () => propsRef.current.onSelect(null)
      map.on('click', onClick)
      cleanups.push(() => map.off('click', onClick))
    }

    if (tool.type === 'draw') {
      const shape = { line: 'Line', polygon: 'Polygon', rectangle: 'Rectangle', circle: 'Circle' }[tool.kind]
      map.pm.enableDraw(shape, { snappable: true, continueDrawing: false, finishOn: tool.kind === 'line' ? 'dblclick' : undefined } as object)
      cleanups.push(() => map.pm.disableDraw())
    }

    if (tool.type === 'place' || tool.type === 'text') {
      const onClick = (e: L.LeafletMouseEvent) => {
        propsRef.current.onCreate({
          kind: tool.type === 'place' ? 'symbol' : 'text',
          graphic_type: null,
          symbol_code: tool.type === 'place' ? tool.symbol : null,
          geometry: { type: 'Point', coordinates: [e.latlng.lng, e.latlng.lat] },
          radius_m: null,
        })
      }
      map.on('click', onClick)
      cleanups.push(() => map.off('click', onClick))
    }

    if (tool.type === 'freehand') {
      map.dragging.disable()
      let pts: LngLat[] | null = null
      let temp: L.Polyline | null = null
      const down = (e: L.LeafletMouseEvent) => {
        pts = [[e.latlng.lng, e.latlng.lat]]
        temp = L.polyline([e.latlng], { color: '#2563eb', weight: 3 }).addTo(toolLayer)
      }
      const move = (e: L.LeafletMouseEvent) => {
        if (!pts || !temp) return
        pts.push([e.latlng.lng, e.latlng.lat])
        temp.addLatLng(e.latlng)
      }
      const up = () => {
        if (!pts) return
        const line = simplifyLine(pts, 2)
        pts = null
        temp?.remove()
        temp = null
        if (line.length >= 2) {
          propsRef.current.onCreate({
            kind: 'freehand', graphic_type: null, symbol_code: null,
            geometry: { type: 'LineString', coordinates: line }, radius_m: null,
          })
        }
      }
      map.on('mousedown', down)
      map.on('mousemove', move)
      map.on('mouseup', up)
      cleanups.push(() => {
        map.off('mousedown', down); map.off('mousemove', move); map.off('mouseup', up)
        map.dragging.enable()
      })
    }

    if (tool.type === 'measure') {
      map.doubleClickZoom.disable()
      const pts: LngLat[] = []
      let finished = false
      const line = L.polyline([], { color: '#f59e0b', weight: 3, dashArray: '6 4' }).addTo(toolLayer)
      const rubber = L.polyline([], { color: '#f59e0b', weight: 2, dashArray: '2 6' }).addTo(toolLayer)
      let poly: L.Polygon | null = null
      const describe = (extra?: LngLat): string => {
        const all = extra ? [...pts, extra] : pts
        let total = 0
        for (let i = 1; i < all.length; i++) total += distanceM(all[i - 1], all[i])
        const parts = [`Σ ${formatDistance(total)}`]
        if (all.length >= 2) {
          const a = all[all.length - 2]
          const b = all[all.length - 1]
          parts.push(`${formatDistance(distanceM(a, b))} @ ${formatBearing(bearingDeg(a, b))}`)
        }
        if (finished && pts.length >= 3) {
          const ring = [...pts, pts[0]]
          parts.push(`□ ${formatArea(areaM2({ type: 'Polygon', coordinates: [ring] }))}`)
        }
        return parts.join(' · ')
      }
      const click = (e: L.LeafletMouseEvent) => {
        if (finished) { pts.length = 0; finished = false; poly?.remove(); poly = null }
        pts.push([e.latlng.lng, e.latlng.lat])
        line.setLatLngs(pts.map(toLatLng))
        L.circleMarker(e.latlng, { radius: 3, color: '#f59e0b', fillOpacity: 1 }).addTo(toolLayer)
        propsRef.current.onMeasure?.(describe())
      }
      const move = (e: L.LeafletMouseEvent) => {
        if (finished || pts.length === 0) return
        rubber.setLatLngs([toLatLng(pts[pts.length - 1]), e.latlng])
        propsRef.current.onMeasure?.(describe([e.latlng.lng, e.latlng.lat]))
      }
      const dbl = () => {
        finished = true
        rubber.setLatLngs([])
        if (pts.length >= 3) {
          poly = L.polygon(pts.map(toLatLng), { color: '#f59e0b', weight: 1, fillOpacity: 0.1, dashArray: '4 4' }).addTo(toolLayer)
        }
        propsRef.current.onMeasure?.(describe())
      }
      map.on('click', click)
      map.on('mousemove', move)
      map.on('dblclick', dbl)
      cleanups.push(() => {
        map.off('click', click); map.off('mousemove', move); map.off('dblclick', dbl)
        map.doubleClickZoom.enable()
      })
    }

    if (tool.type === 'rings') {
      const click = (e: L.LeafletMouseEvent) => {
        toolLayer.clearLayers()
        const center: LngLat = [e.latlng.lng, e.latlng.lat]
        L.circleMarker(e.latlng, { radius: 4, color: '#f59e0b', fillOpacity: 1 }).addTo(toolLayer)
        for (const r of rangeRings(center, propsRef.current.ringDistances)) {
          L.circle(e.latlng, { radius: r.radiusM, color: '#f59e0b', weight: 2, fill: false, dashArray: '6 4', interactive: false }).addTo(toolLayer)
          const north = L.latLng(e.latlng).toBounds(r.radiusM * 2).getNorth()
          L.tooltip({ permanent: true, direction: 'center', className: 'ops-label' })
            .setLatLng([north, e.latlng.lng]).setContent(formatDistance(r.radiusM)).addTo(toolLayer)
        }
      }
      map.on('click', click)
      cleanups.push(() => map.off('click', click))
    }

    return () => {
      cleanups.forEach(f => f())
      container.classList.remove('ops-crosshair')
    }
  }, [props.tool])

  // ── UTM / MGRS grid ─────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current
    const grid = gridRef.current
    if (!map || !grid) return
    const redraw = () => {
      grid.clearLayers()
      if (!propsRef.current.layers.grid) return
      const spacing = gridSpacingForZoom(map.getZoom())
      if (!spacing) return
      const b = map.getBounds()
      const lines = utmGridLines(b.getSouth(), b.getWest(), b.getNorth(), b.getEast(), spacing)
      for (const line of lines) {
        L.polyline(line.points, { color: '#0f172a', weight: 1, opacity: 0.55, interactive: false }).addTo(grid)
        // Label each line where it crosses the left (northings) or bottom (eastings) edge.
        const at = line.axis === 'E'
          ? line.points.reduce((best, p) => (Math.abs(p[0] - b.getSouth()) < Math.abs(best[0] - b.getSouth()) ? p : best))
          : line.points.reduce((best, p) => (Math.abs(p[1] - b.getWest()) < Math.abs(best[1] - b.getWest()) ? p : best))
        if (b.contains(at)) {
          L.marker(at, {
            interactive: false, keyboard: false,
            icon: L.divIcon({ className: 'ops-grid-label', html: line.label, iconSize: [24, 12], iconAnchor: line.axis === 'E' ? [12, 14] : [-2, 6] }),
          }).addTo(grid)
        }
      }
    }
    redraw()
    map.on('moveend', redraw)
    return () => { map.off('moveend', redraw) }
  }, [props.layers.grid])

  return <div ref={divRef} className="h-full w-full" style={{ background: 'rgb(var(--c-slate-900))' }} />
}
