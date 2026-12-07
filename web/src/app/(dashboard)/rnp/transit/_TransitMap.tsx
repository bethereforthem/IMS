'use client'
/**
 * _TransitMap — origin, destination and the road between them.
 *
 * Reuses the existing stack deliberately: `createBaseLayers` for the Google
 * hybrid basemap every other map in the system uses, and `attachMapNavigation`
 * for search and routing, which already proxies through /api/v1/geo/search and
 * /api/v1/geo/route. Nothing here talks to a mapping service directly, so the
 * auth gate, the User-Agent and the in-memory TTL cache on those proxies all
 * still apply.
 *
 * Leaflet is imported dynamically. It touches `window` on load, so a static
 * import breaks the production build during prerendering.
 */
import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import { createBaseLayers } from '@/lib/mapBaseLayers'
import { prepareMapContainer, enableClickToFly } from '@/lib/mapFocus'
import { attachMapNavigation, type MapNavHandle } from '@/lib/mapNav'
import type { TransitRecord } from '@/types'

/** Escape before interpolating into a Leaflet popup — bindPopup takes raw HTML. */
function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// Rwanda, comfortably framed.
const CENTER: [number, number] = [-1.94, 29.87]
const ZOOM = 8

export interface TransitMapProps {
  transits: TransitRecord[]
  /** Focused journey — drawn emphasised, and the map fits to it. */
  selected?: TransitRecord | null
}

export default function TransitMap({ transits, selected }: TransitMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<Record<string, unknown> | null>(null)
  const layerRef = useRef<Record<string, unknown> | null>(null)
  const navRef = useRef<MapNavHandle | null>(null)
  const [ready, setReady] = useState(false)

  // Mount once. The map is never torn down and rebuilt on a data change: that
  // would reset the operator's pan and zoom every time the register refreshed.
  useEffect(() => {
    let cancelled = false
    let cleanup: (() => void) | undefined

    import('leaflet').then(mod => {
      if (mapRef.current || !prepareMapContainer(containerRef.current, cancelled)) return
      const L = (mod.default ?? mod) as unknown as Record<string, (...a: unknown[]) => never>

      const { initialLayer } = createBaseLayers(L as never)
      const map = (L.map as never as (el: HTMLElement, o: unknown) => Record<string, unknown>)(
        containerRef.current, { center: CENTER, zoom: ZOOM, layers: [initialLayer] })

      mapRef.current = map
      layerRef.current = (L.layerGroup as never as () => Record<string, unknown>)()
      ;(layerRef.current.addTo as (m: unknown) => void)(map)
      navRef.current = attachMapNavigation(L as never, map as never)
      enableClickToFly(L, map)
      setReady(true)

      cleanup = () => {
        navRef.current?.destroy()
        ;(map.remove as () => void)()
        mapRef.current = null
      }
    })

    return () => { cancelled = true; cleanup?.() }
  }, [])

  // Redraw journeys when the data or the selection changes.
  useEffect(() => {
    if (!ready || !mapRef.current || !layerRef.current) return
    let cancelled = false

    import('leaflet').then(mod => {
      if (cancelled) return
      const L = (mod.default ?? mod) as unknown as Record<string, (...a: unknown[]) => never>
      const group = layerRef.current as Record<string, unknown>
      ;(group.clearLayers as () => void)()

      const bounds: [number, number][] = []

      for (const t of transits) {
        const from = coords(t.origin_lat, t.origin_lng)
        const to = coords(t.destination_lat, t.destination_lng)
        if (!from && !to) continue

        const focused = selected?.id === t.id
        // Adverse journeys are the reason this map exists — they must read as
        // different at a glance, not merely be findable in a filter.
        const colour = t.adverse_record_found ? '#ef4444' : focused ? '#38bdf8' : '#64748b'

        const label = `<div style="font-size:12px">
          <b>${esc(t.suspect_name ?? 'Unnamed')}</b><br/>
          ${esc(t.origin_district ?? '?')} &rarr; ${esc(t.destination_district ?? '?')}<br/>
          <span style="opacity:.7">${esc(t.mode_of_travel ?? 'travel')}${
            t.vehicle_plate ? ' · ' + esc(t.vehicle_plate) : ''}</span>
          ${t.adverse_record_found
            ? '<br/><b style="color:#ef4444">ADVERSE RECORD</b>' : ''}
        </div>`

        for (const [point, kind] of [[from, 'origin'], [to, 'destination']] as const) {
          if (!point) continue
          bounds.push(point)
          const marker = (L.circleMarker as never as (p: unknown, o: unknown) => Record<string, unknown>)(
            point, {
              radius: focused ? 8 : 6,
              color: colour,
              fillColor: kind === 'destination' ? colour : '#0f172a',
              fillOpacity: 1,
              weight: 2,
            })
          ;(marker.bindPopup as (h: string) => void)(label)
          ;(marker.addTo as (g: unknown) => void)(group)
        }

        if (from && to) {
          const line = (L.polyline as never as (p: unknown, o: unknown) => Record<string, unknown>)(
            [from, to], {
              color: colour,
              weight: focused ? 4 : 2,
              opacity: focused ? 0.95 : 0.6,
              // Dashed: this is the RECORDED intent, not a sensed track. Drawing
              // it solid would imply the system watched them travel it.
              dashArray: '6 6',
            })
          ;(line.bindPopup as (h: string) => void)(label)
          ;(line.addTo as (g: unknown) => void)(group)
        }
      }

      if (bounds.length) {
        const map = mapRef.current as Record<string, unknown>
        const target = selected
          ? bounds.slice(-2)
          : bounds
        ;(map.fitBounds as (b: unknown, o: unknown) => void)(
          target.length ? target : bounds, { padding: [40, 40], maxZoom: 12 })
      }
    })

    return () => { cancelled = true }
  }, [ready, transits, selected])

  return (
    <div className="space-y-2">
      <div ref={containerRef}
        className="h-[420px] w-full rounded-xl border border-slate-800 overflow-hidden" />
      <p className="text-[13px] text-slate-500">
        Journeys are <span className="text-slate-300">recorded</span>, not sensed — dashed
        lines show the route as reported, not a tracked path. Red marks a subject the
        register held something against at the time of recording.
      </p>
    </div>
  )
}

function coords(lat?: number | null, lng?: number | null): [number, number] | null {
  return typeof lat === 'number' && typeof lng === 'number' ? [lat, lng] : null
}
