'use client'

import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import { formatDistanceToNow, format } from 'date-fns'
import type { IntelligenceEvent } from '@/types'
import { alarmManager, type MapSoundType } from '@/lib/mapSounds'
import { alertSignalIconHtml, alertSignalPopupHtml, alertEventSoundType, alertEventSeverity } from '@/lib/mapAlertUtils'
import { attachMapNavigation, type MapNavHandle } from '@/lib/mapNav'
import { createBaseLayers } from '@/lib/mapBaseLayers'

type LayerGroup = { clearLayers: () => void; addTo: (m: unknown) => unknown }

interface Props {
  events: IntelligenceEvent[]
  alertEvents?: IntelligenceEvent[]
  showDetections?: boolean
}

export default function BorderMap({ events, alertEvents = [], showDetections = true }: Props) {
  const mapRef          = useRef<unknown>(null)
  const divRef          = useRef<HTMLDivElement>(null)
  const containerRef    = useRef<HTMLDivElement>(null)
  const detectLayerRef  = useRef<LayerGroup | null>(null)
  const alertLayerRef   = useRef<LayerGroup | null>(null)
  const navRef          = useRef<MapNavHandle | null>(null)

  // Alarm tracking
  const registeredRef = useRef<Set<string>>(new Set())
  const evSeenRef     = useRef<Set<string>>(new Set())
  const evFirstRef    = useRef(true)
  const alertSeenRef  = useRef<Set<string>>(new Set())
  const alertFirstRef = useRef(true)

  const [mapReady, setMapReady] = useState(false)
  const [alarm, setAlarm]             = useState<{ active: boolean; type: MapSoundType | null }>({ active: false, type: null })
  const [isFullscreen, setFullscreen] = useState(false)

  // ── Alarm UI listener ──────────────────────────────────────────────────────
  useEffect(() => {
    setAlarm({ active: alarmManager.isBeeping, type: alarmManager.topType })
    const h = (e: Event) => setAlarm((e as CustomEvent<{ active: boolean; type: MapSoundType | null }>).detail)
    window.addEventListener('ims-alarm', h)
    return () => window.removeEventListener('ims-alarm', h)
  }, [])

  // ── Detection event alarms ─────────────────────────────────────────────────
  useEffect(() => {
    if (evFirstRef.current) { evFirstRef.current = false; events.forEach(ev => evSeenRef.current.add(ev.id)); return }
    events.forEach(ev => {
      if (!evSeenRef.current.has(ev.id)) {
        evSeenRef.current.add(ev.id)
        const key = `ev-${ev.id}`
        alarmManager.register(key, ev.criminal_record_found ? 'criminal' : 'suspect')
        registeredRef.current.add(key)
      }
    })
  }, [events])


  // ── Alert event alarms ─────────────────────────────────────────────────────
  useEffect(() => {
    if (alertFirstRef.current) { alertFirstRef.current = false; alertEvents.forEach(ev => alertSeenRef.current.add(ev.id)); return }
    alertEvents.forEach(ev => {
      if (!alertSeenRef.current.has(ev.id)) {
        alertSeenRef.current.add(ev.id)
        const key = `alert-${ev.id}`
        alarmManager.register(key, alertEventSoundType(ev))
        registeredRef.current.add(key)
      }
    })
  }, [alertEvents])

  useEffect(() => { return () => { registeredRef.current.forEach(id => alarmManager.drop(id)) } }, [])

  // ── Fullscreen ─────────────────────────────────────────────────────────────
  const toggleFullscreen = () => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) containerRef.current.requestFullscreen().catch(() => {})
    else document.exitFullscreen()
  }
  useEffect(() => {
    const h = () => {
      setFullscreen(!!document.fullscreenElement)
      setTimeout(() => { (mapRef.current as { invalidateSize?: () => void } | null)?.invalidateSize?.() }, 150)
    }
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])

  // ── Map initialisation — runs ONCE ─────────────────────────────────────────
  useEffect(() => {
    if (!divRef.current || mapRef.current) return

    import('leaflet').then((L) => {
      if (!divRef.current || mapRef.current) return

      if (!document.getElementById('ims-border-map-css')) {
        const s = document.createElement('style')
        s.id = 'ims-border-map-css'
        s.textContent = `
          @keyframes ims-alert-pulse { 0%,100%{transform:scale(1);opacity:1} 50%{transform:scale(1.4);opacity:.75} }
          .leaflet-control-layers { background:rgb(var(--c-slate-800)) !important; border:1px solid rgb(var(--c-slate-700)) !important; border-radius:8px !important; color:rgb(var(--c-slate-200)) !important; font-family:'Courier New',monospace !important; font-size:11px !important; box-shadow:0 4px 20px rgba(0,0,0,.6) !important; }
          .leaflet-control-layers-toggle { background-color:rgb(var(--c-slate-800)) !important; border:1px solid rgb(var(--c-slate-700)) !important; width:36px !important; height:36px !important; }
          .leaflet-control-layers-expanded { padding:10px 14px !important; }
          .leaflet-control-layers label { color:rgb(var(--c-slate-300)) !important; margin-bottom:4px !important; display:flex !important; align-items:center !important; gap:6px !important; }
          .leaflet-control-layers-separator { border-top:1px solid rgb(var(--c-slate-700)) !important; margin:6px 0 !important; }
          .leaflet-control-layers-base label span, .leaflet-control-layers-overlays label span { margin-left:4px; }
          .leaflet-control-zoom a { background:rgb(var(--c-slate-800)) !important; border:1px solid rgb(var(--c-slate-700)) !important; color:rgb(var(--c-slate-400)) !important; }
          .leaflet-control-zoom a:hover { background:rgb(var(--c-slate-700)) !important; color:#fff !important; }
          .leaflet-popup-content-wrapper { border-radius:4px !important; box-shadow:0 4px 20px rgba(0,0,0,.5) !important; }
          .leaflet-popup-tip-container { display:none; }
        `
        document.head.appendChild(s)
      }

      const map = L.map(divRef.current, { center: [-1.9403, 29.8739], zoom: 8, zoomSnap: 0.5, zoomDelta: 0.5, wheelPxPerZoomLevel: 100 })
      mapRef.current = map

      // Shared across every dashboard map — see lib/mapBaseLayers.ts.
      const { layers: baseLayers, initialLayer } = createBaseLayers(L)
      initialLayer.addTo(map)

      const detectLayer = L.layerGroup(); if (showDetections) detectLayer.addTo(map)
      const alertLayer  = L.layerGroup().addTo(map)

      detectLayerRef.current = detectLayer as unknown as LayerGroup
      alertLayerRef.current  = alertLayer  as unknown as LayerGroup

      L.control.layers(baseLayers, {
        '⚠️ CCTV Detections': detectLayer,
        '🔔 Alert Signals':    alertLayer,
      }, { position: 'topright', collapsed: false }).addTo(map)

      L.control.scale({ position: 'bottomleft', metric: true, imperial: false }).addTo(map)

      // Search + driving directions (multi-waypoint routing, distance, ETA)
      navRef.current = attachMapNavigation(L, map)

      setMapReady(true)
    })

    return () => {
      navRef.current?.destroy(); navRef.current = null
      if (mapRef.current) { (mapRef.current as { remove: () => void }).remove(); mapRef.current = null }
      detectLayerRef.current = null; alertLayerRef.current = null
    }
  }, []) // ← empty deps


  // ── Detection layer ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!mapReady) return
    const layer = detectLayerRef.current; if (!layer) return
    import('leaflet').then((L) => {
      layer.clearLayers()
      events.forEach(ev => {
        if (ev.location_lat == null || ev.location_lng == null) return
        const color  = ev.criminal_record_found ? '#ef4444' : '#ea580c'
        const border = ev.criminal_record_found ? '#dc2626' : '#c2410c'
        ;(L.circleMarker([ev.location_lat, ev.location_lng], { radius: 8, fillOpacity: 0.75, fillColor: color, color: border, weight: 2 })
          .bindPopup(`
            <div style="min-width:160px;font-size:12px;padding:2px;font-family:system-ui">
              <div style="font-weight:700;font-size:13px;margin-bottom:4px">${ev.suspect_name ?? 'Unknown Subject'}</div>
              ${ev.camera_node_id ? `<div style="font-family:'Courier New',monospace;color:rgb(var(--c-slate-500));margin-bottom:4px">${ev.camera_node_id}</div>` : ''}
              ${ev.confidence_score != null ? `<div style="color:#f97316;font-weight:600">Confidence: ${(ev.confidence_score * 100).toFixed(1)}%</div>` : ''}
              ${ev.criminal_record_found ? `<div style="color:#ef4444;font-weight:700;margin-top:4px">⚠ Record Found</div>` : ''}
              ${ev.location_description ? `<div style="color:rgb(var(--c-slate-500));margin-top:4px">${ev.location_description}</div>` : ''}
              <div style="color:rgb(var(--c-slate-400));font-size:10px;margin-top:4px">${format(new Date(ev.created_at), 'yyyy-MM-dd HH:mm')}</div>
            </div>
          `, { maxWidth: 260 }) as unknown as { addTo: (g: unknown) => void }).addTo(layer)
      })
    })
  }, [events, mapReady])

  // ── Alert signals layer ────────────────────────────────────────────────────
  useEffect(() => {
    if (!mapReady) return
    const layer = alertLayerRef.current; if (!layer) return
    import('leaflet').then((L) => {
      layer.clearLayers()
      alertEvents.forEach(ev => {
        if (ev.location_lat == null || ev.location_lng == null) return
        const icon = L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: alertSignalIconHtml(alertEventSeverity(ev)) })
        ;(L.marker([ev.location_lat, ev.location_lng], { icon })
          .bindPopup(alertSignalPopupHtml(ev), { maxWidth: 300 }) as unknown as { addTo: (g: unknown) => void }).addTo(layer)
      })
    })
  }, [alertEvents, mapReady])

  const alarmLabel =
    alarm.type === 'criminal' ? '⚠ CRIMINAL RECORD'  :
    alarm.type === 'suspect'  ? '◉ SUSPECT ALERT'    : '⚡ NODE OFFLINE'
  const alarmColor =
    alarm.type === 'criminal' ? '#fb923c' :
    alarm.type === 'suspect'  ? '#fbbf24' : '#94a3b8'

  return (
    <div ref={containerRef} style={{ position: 'relative', height: '520px', width: '100%' }}
      className="rounded-xl overflow-hidden border border-slate-800">
      <div ref={divRef} style={{ height: '100%', width: '100%', background: '#e8e8e8' }} />

      {alarm.active && (
        <div style={{ position: 'absolute', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 1001, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
          <button onClick={() => alarmManager.silence()} className="animate-pulse"
            style={{ background: '#dc2626', border: '2px solid #fca5a5', borderRadius: 4, color: '#fff', cursor: 'pointer', padding: '6px 16px', fontSize: 14, fontFamily: "'Courier New',monospace", fontWeight: 'bold', letterSpacing: '0.5px', whiteSpace: 'nowrap' }}>
            ⬛ STOP ALARM
          </button>
          <div style={{ background: 'rgb(var(--c-slate-800))', border: '1px solid rgb(var(--c-slate-700))', borderRadius: 3, padding: '2px 10px', fontSize: 11, fontFamily: "'Courier New',monospace", letterSpacing: '0.5px', color: alarmColor }}>
            {alarmLabel}
          </div>
        </div>
      )}

      <button onClick={toggleFullscreen} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        style={{ position: 'absolute', bottom: 30, right: 10, zIndex: 1001, background: 'rgb(var(--c-slate-800))', border: '1px solid rgb(var(--c-slate-700))', borderRadius: 4, color: 'rgb(var(--c-slate-200))', cursor: 'pointer', padding: '5px 9px', fontSize: 13, fontFamily: "'Courier New',monospace", letterSpacing: '0.5px', lineHeight: '1', userSelect: 'none' }}>
        {isFullscreen ? '⊡ EXIT FULL' : '⛶ FULLSCREEN'}
      </button>
    </div>
  )
}
