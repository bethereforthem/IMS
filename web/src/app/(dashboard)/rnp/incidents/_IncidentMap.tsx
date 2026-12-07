'use client'

import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import { attachBaseLayers } from '@/lib/mapBaseLayers'
import { attachMapNavigation, type MapNavHandle } from '@/lib/mapNav'
import { prepareMapContainer, enableClickToFly } from '@/lib/mapFocus'
import { formatDistanceToNow } from 'date-fns'
import type { WebFieldReport } from '@/lib/api'

/**
 * The live officer marker layer was removed in P08 — it plotted OFFICERS from
 * their tracking sessions. The incident and patrol-zone layers stay.
 */
export interface RNPIncidentMapProps {
  reports: WebFieldReport[]
  patrolZones: PatrolZone[]
  onSelectReport: (r: WebFieldReport) => void
}

export interface PatrolZone {
  name: string
  district: string
  code: string
  lat: number
  lng: number
}

const PRIORITY_COLOR: Record<string, string> = {
  CRITICAL: '#ef4444',
  HIGH:     '#f97316',
  MEDIUM:   '#f59e0b',
  LOW:      '#22c55e',
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LeafletMap = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LayerGroup = any

// The emergency-pin keyframes injected here went with the SOS pin in P08, and
// with them the only reason this map injected any CSS of its own.

export default function RNPIncidentMap({ reports, patrolZones, onSelectReport }: RNPIncidentMapProps) {
  const divRef       = useRef<HTMLDivElement>(null)
  const mapRef       = useRef<LeafletMap>(null)
  const navRef       = useRef<MapNavHandle | null>(null)
  const reportLayer  = useRef<LayerGroup>(null)
  const zoneLayer    = useRef<LayerGroup>(null)
  const [mapReady, setMapReady] = useState(false)

  // Init Leaflet map once
  useEffect(() => {
    const container = divRef.current
    if (!container || mapRef.current) return

    // StrictMode mounts, unmounts and remounts this effect. The cleanup runs
    // before the dynamic import resolves, so without this flag both pending
    // imports called L.map() on the same div: "Map container is already
    // initialized".
    let cancelled = false

    import('leaflet').then(L => {
      if (mapRef.current || !prepareMapContainer(container, cancelled)) return
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (L.Icon.Default.prototype as any)._getIconUrl
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      })

      const map = L.map(container, {
        center: [-1.9403, 29.8739],
        zoom: 8,
        zoomControl: true,
        attributionControl: false,
      })

      // Dark basemap
      // This map had one hard-coded basemap and no way to change it. The shared
      // set gives it satellite, streets and terrain like every other map.
      attachBaseLayers(L, map, { initial: '🌑 Dark (Tactical)' })

      reportLayer.current = L.layerGroup().addTo(map)
      zoneLayer.current   = L.layerGroup().addTo(map)

      // Search + multi-modal directions: draw a path to an incident and see how
      // long it takes to reach by car, bicycle or on foot.
      navRef.current = attachMapNavigation(L, map)

      // Clicking an incident flies the camera down onto it, Google Earth style.
      enableClickToFly(L, map)

      mapRef.current = map
      setMapReady(true)
    })

    return () => {
      cancelled = true
      navRef.current?.destroy(); navRef.current = null
      mapRef.current?.remove(); mapRef.current = null
      setMapReady(false)
    }
  }, [])

  // Draw patrol zone / police station markers (static)
  useEffect(() => {
    if (!mapReady) return
    import('leaflet').then(L => {
      zoneLayer.current?.clearLayers()
      patrolZones.forEach(zone => {
        const icon = L.divIcon({
          className: '',
          html: `
            <div style="
              background:rgb(var(--c-slate-800));border:1.5px solid #3b82f6;
              border-radius:4px;padding:3px 7px;
              font-size:9px;font-weight:800;color:#93c5fd;
              white-space:nowrap;box-shadow:0 0 6px #3b82f655;
            ">${zone.code}</div>`,
          iconAnchor: [20, 10],
        })
        L.marker([zone.lat, zone.lng], { icon })
          .bindPopup(`
            <div style="font-family:system-ui;color:rgb(var(--c-slate-800));min-width:160px">
              <div style="font-weight:700;font-size:12px">${zone.name}</div>
              <div style="font-size:11px;color:rgb(var(--c-slate-500))">District: ${zone.district}</div>
              <div style="font-size:10px;color:rgb(var(--c-slate-400));margin-top:2px">Zone: ${zone.code}</div>
            </div>
          `, { maxWidth: 210 })
          .addTo(zoneLayer.current)
      })
    })
  }, [mapReady, patrolZones])

  // Draw incident report pins
  useEffect(() => {
    if (!mapReady) return
    import('leaflet').then(L => {
      reportLayer.current?.clearLayers()
      reports.forEach(r => {
        if (r.location_lat == null || r.location_lng == null) return
        // The 🆘 pin variant keyed off a report title an SOS generated. Nothing
        // generates those any more (P08); a historical one now draws as the
        // CRITICAL-priority incident it always also was.
        const color = PRIORITY_COLOR[r.priority] ?? '#94a3b8'

        const icon = L.divIcon({
          className: '',
          html: `
            <div style="
              width:32px;height:32px;border-radius:50%;
              background:${color};border:2.5px solid #fff;
              display:flex;align-items:center;justify-content:center;
              box-shadow:0 0 12px ${color}99;font-size:14px;
            ">🚔</div>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        })

        const age = formatDistanceToNow(new Date(r.created_at), { addSuffix: true })
        L.marker([r.location_lat, r.location_lng], { icon })
          .bindPopup(`
            <div style="font-family:system-ui;min-width:230px;color:rgb(var(--c-slate-800))">
              <div style="
                font-size:9px;font-weight:800;letter-spacing:0.5px;color:#2563eb;
                text-transform:uppercase;margin-bottom:4px
              ">RNP Field Report · ${r.priority}</div>
              <div style="font-weight:700;font-size:13px;margin-bottom:3px">${r.title}</div>
              <div style="font-size:11px;color:rgb(var(--c-slate-500));margin-bottom:5px">
                ${r.category} · ${age}
              </div>
              <div style="font-size:11px;color:rgb(var(--c-slate-600));margin-bottom:6px">
                ${r.agent_name ?? '?'} · ${r.agent_badge ?? ''}
              </div>
              <button
                onclick="window.__rnpSelectReport('${r.id}')"
                style="
                  background:#1d4ed8;color:#fff;border:none;
                  border-radius:4px;padding:5px 10px;
                  font-size:11px;cursor:pointer;width:100%;
                "
              >View Full Report</button>
            </div>
          `, { maxWidth: 270 })
          .addTo(reportLayer.current)
      })

      window.__rnpSelectReport = (id: string) => {
        const r = reports.find(x => x.id === id)
        if (r) onSelectReport(r)
      }
    })
  }, [mapReady, reports, onSelectReport])

  return (
    <div
      ref={divRef}
      style={{ width: '100%', height: '100%', borderRadius: '12px', minHeight: '500px' }}
    />
  )
}

declare global {
  interface Window {
    __rnpSelectReport: (id: string) => void
  }
}
