'use client'
// ---------------------------------------------------------------------------
// The live tracker map: every officer and patrol vehicle carrying a SENTINEL
// tracker, SOS locations, and the selected tracker's recent track.
//
// Markers are updated in place on each poll rather than rebuilt, so an open
// popup, the camera and the operator's zoom survive the 5-second refresh.
// ---------------------------------------------------------------------------
import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import { createBaseLayers } from '@/lib/mapBaseLayers'
import { enableClickToFly, flyToFocus, prepareMapContainer } from '@/lib/mapFocus'
import {
  STATE_COLOR, trackerName, trackerState, type SosAlert, type TrackPoint, type TrackerDevice,
} from '@/lib/tracking/api'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type L = any

interface Props {
  devices: TrackerDevice[]
  sos: SosAlert[]
  selectedId: string | null
  track: TrackPoint[] | null
  /** Bump to fly to the selected tracker (e.g. after picking it in the list). */
  focusNonce: number
  onSelect(id: string): void
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

function deviceIcon(Lf: L, d: TrackerDevice, color: string, selected: boolean) {
  const glyph = d.kind === 'VEHICLE' ? '🚓' : '👮'
  const ring = selected ? 'box-shadow:0 0 0 3px #f59e0b,0 0 10px #f59e0b;' : `box-shadow:0 0 8px ${color}aa;`
  const pulse = color === STATE_COLOR.sos ? 'animation:trk-sos 0.9s ease-in-out infinite;' : ''
  const arrow = d.last_heading != null && (d.last_speed_kmh ?? 0) > 2
    ? `<div style="position:absolute;left:50%;top:-9px;transform:translateX(-50%) rotate(${d.last_heading}deg);transform-origin:50% 23px;
         width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid ${color}"></div>`
    : ''
  return Lf.divIcon({
    className: '',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div style="position:relative;width:30px;height:30px">${arrow}<div style="width:30px;height:30px;border-radius:50%;
      background:${color};border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-size:14px;
      ${ring}${pulse}">${glyph}</div></div>`,
  })
}

function popupHtml(d: TrackerDevice): string {
  const lines = [
    `<div style="font-weight:700;font-size:13px">${esc(trackerName(d))}</div>`,
    `<div style="font-size:11px;color:#64748b">${esc(d.device_code)} · ${esc(d.institution)}${d.vehicle_plate ? ' · ' + esc(d.vehicle_plate) : ''}</div>`,
    d.last_fix_at ? `<div style="font-size:11px;margin-top:4px">Fix ${esc(new Date(d.last_fix_at).toLocaleTimeString())}${d.last_speed_kmh != null ? ' · ' + Math.round(d.last_speed_kmh) + ' km/h' : ''}</div>` : '',
    d.last_battery_pct != null ? `<div style="font-size:11px">Battery ${d.last_battery_pct}%</div>` : '',
    d.active_operations.length ? `<div style="font-size:11px;color:#2563eb">Operation: ${esc(d.active_operations.join(', '))}</div>` : '',
  ]
  return `<div style="font-family:system-ui;min-width:180px;color:#0f172a">${lines.join('')}</div>`
}

export default function TrackingMap({ devices, sos, selectedId, track, focusNonce, onSelect }: Props) {
  const divRef = useRef<HTMLDivElement>(null)
  const LRef = useRef<L>(null)
  const mapRef = useRef<L>(null)
  const markers = useRef<Map<string, { marker: L; sig: string }>>(new Map())
  const sosLayer = useRef<L>(null)
  const trackLayer = useRef<L>(null)
  const fitted = useRef(false)
  const [ready, setReady] = useState(false)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  // Init once. The cancelled flag and container reset stop a StrictMode remount
  // from initialising Leaflet twice on the same node.
  useEffect(() => {
    const container = divRef.current
    let cancelled = false
    import('leaflet').then(Lf => {
      if (mapRef.current || !prepareMapContainer(container, cancelled)) return
      if (!document.getElementById('trk-map-css')) {
        const s = document.createElement('style')
        s.id = 'trk-map-css'
        s.textContent = `@keyframes trk-sos{0%,100%{transform:scale(1)}50%{transform:scale(1.25)}}
          .trk-label{background:rgba(15,23,42,.85);color:#f1f5f9;border:none;box-shadow:none;font:600 10px/1.2 system-ui;padding:1px 5px;border-radius:3px}
          .trk-label::before{display:none}`
        document.head.appendChild(s)
      }
      const map = Lf.map(container!, { center: [-1.9403, 29.8739], zoom: 9, zoomSnap: 0.5 })
      const { layers, initialLayer } = createBaseLayers(Lf)
      initialLayer.addTo(map)
      sosLayer.current = Lf.layerGroup().addTo(map)
      trackLayer.current = Lf.layerGroup().addTo(map)
      Lf.control.layers(layers, {}, { position: 'topright', collapsed: true }).addTo(map)
      Lf.control.scale({ position: 'bottomleft', metric: true, imperial: false }).addTo(map)
      enableClickToFly(Lf, map)
      LRef.current = Lf
      mapRef.current = map
      setReady(true)
    })
    const current = markers.current
    return () => {
      cancelled = true
      mapRef.current?.remove()
      mapRef.current = null
      current.clear()
    }
  }, [])

  // Devices: add, move or restyle in place; remove the ones that went away.
  useEffect(() => {
    const Lf = LRef.current, map = mapRef.current
    if (!Lf || !map) return
    const openSos = new Set(sos.filter(s => s.status !== 'RESOLVED').map(s => s.device_id))
    const seen = new Set<string>()
    for (const d of devices) {
      if (d.last_lat == null || d.last_lng == null) continue
      seen.add(d.id)
      const color = STATE_COLOR[trackerState(d, openSos)]
      const sig = [d.last_lat, d.last_lng, color, d.last_heading, d.kind, selectedId === d.id, d.last_fix_at].join('|')
      const existing = markers.current.get(d.id)
      if (existing) {
        if (existing.sig !== sig) {
          existing.marker.setLatLng([d.last_lat, d.last_lng])
          existing.marker.setIcon(deviceIcon(Lf, d, color, selectedId === d.id))
          existing.marker.setPopupContent(popupHtml(d))
          existing.sig = sig
        }
        continue
      }
      const marker = Lf.marker([d.last_lat, d.last_lng], { icon: deviceIcon(Lf, d, color, selectedId === d.id) })
        .bindPopup(popupHtml(d))
        .bindTooltip(trackerName(d), { permanent: true, direction: 'right', offset: [16, 0], className: 'trk-label' })
        .on('click', () => onSelectRef.current(d.id))
        .addTo(map)
      markers.current.set(d.id, { marker, sig })
    }
    for (const [id, m] of markers.current) {
      if (!seen.has(id)) { m.marker.remove(); markers.current.delete(id) }
    }
    if (!fitted.current && seen.size > 0) {
      fitted.current = true
      const pts = devices.filter(d => d.last_lat != null).map(d => [d.last_lat, d.last_lng])
      if (pts.length === 1) map.setView(pts[0], 15)
      else map.fitBounds(Lf.latLngBounds(pts).pad(0.2), { maxZoom: 15 })
    }
  }, [devices, sos, selectedId, ready])

  // SOS: a pulsing ring where the button was pressed.
  useEffect(() => {
    const Lf = LRef.current, layer = sosLayer.current
    if (!Lf || !layer) return
    layer.clearLayers()
    for (const s of sos) {
      if (s.status === 'RESOLVED' || s.lat == null || s.lng == null) continue
      Lf.circle([s.lat, s.lng], { radius: 60, color: '#ef4444', weight: 3, fillOpacity: 0.15, className: 'trk-sos-ring' })
        .bindPopup(`<div style="font-family:system-ui;color:#0f172a"><b style="color:#dc2626">SOS</b> — ${esc(s.officer_name ?? s.vehicle_plate ?? s.device_code)}<br/>
          <span style="font-size:11px">${esc(new Date(s.triggered_at).toLocaleTimeString())} · ${esc(s.status)}</span></div>`)
        .addTo(layer)
    }
  }, [sos, ready])

  // The selected tracker's track.
  useEffect(() => {
    const Lf = LRef.current, layer = trackLayer.current, map = mapRef.current
    if (!Lf || !layer || !map) return
    layer.clearLayers()
    if (!track || track.length === 0) return
    const pts = track.map(p => [p.lat, p.lng])
    Lf.polyline(pts, { color: '#38bdf8', weight: 4, opacity: 0.85 }).addTo(layer)
    track.filter(p => p.buffered).forEach(p =>
      Lf.circleMarker([p.lat, p.lng], { radius: 3, color: '#f59e0b', weight: 1, fillOpacity: 1 }).addTo(layer))
    Lf.circleMarker(pts[0], { radius: 6, color: '#fff', weight: 2, fillColor: '#38bdf8', fillOpacity: 1 })
      .bindTooltip('Start ' + new Date(track[0].recorded_at).toLocaleTimeString()).addTo(layer)
    if (pts.length > 1) map.flyToBounds(Lf.latLngBounds(pts).pad(0.2), { maxZoom: 17, duration: 1.4 })
  }, [track, ready])

  // Fly to the selected tracker when it is picked from the list.
  useEffect(() => {
    const map = mapRef.current
    const d = devices.find(x => x.id === selectedId)
    if (!map || !d || d.last_lat == null || d.last_lng == null || focusNonce === 0) return
    flyToFocus(map, { lat: d.last_lat, lng: d.last_lng })
    markers.current.get(d.id)?.marker.openPopup()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce])

  return <div ref={divRef} className="h-full w-full" style={{ background: 'rgb(var(--c-slate-900))' }} />
}
