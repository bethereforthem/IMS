'use client'

/**
 * Map navigation kit — attaches Google-Maps-style tools to an existing
 * Leaflet map used by the Sentinel dashboards:
 *
 *  • location search (Nominatim via /api/v1/geo/search)
 *  • directions with multiple waypoints (OSRM via /api/v1/geo/route)
 *  • travel modes — driving, cycling, walking — each routed on its own profile,
 *    with the other two priced alongside so the time and distance by every
 *    means are visible at once
 *  • highlighted route polyline + total / per-leg distance and ETA
 *  • turn-by-turn directions for the selected mode
 *  • click-to-pick waypoints, draggable A/1/2/B markers
 *  • responsive collapsible panel (desktop + mobile)
 *
 * Framework-agnostic (plain Leaflet DOM controls) so it plugs into every
 * dashboard map without touching their existing layers or alarms.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type L = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = any

interface Waypoint {
  lat: number
  lng: number
  label: string
  marker?: Obj
}

export interface MapNavHandle {
  destroy: () => void
}

const PANEL_CSS_ID = 'ims-mapnav-css'
const PANEL_CSS = `
  .ims-nav-panel { background:rgb(var(--c-slate-900) / 0.93); border:1px solid rgb(var(--c-slate-700)); border-radius:10px; color:rgb(var(--c-slate-200));
    font-family:system-ui,sans-serif; width:270px; max-width:calc(100vw - 90px); box-shadow:0 6px 24px rgba(0,0,0,.55); overflow:hidden; }
  .ims-nav-head { display:flex; align-items:center; gap:8px; padding:9px 12px; background:rgb(var(--c-slate-800)); cursor:pointer; user-select:none; }
  .ims-nav-head b { font-size:12px; letter-spacing:.4px; flex:1; }
  .ims-nav-body { padding:10px 12px; display:flex; flex-direction:column; gap:8px; max-height:46vh; overflow-y:auto; }
  .ims-nav-input { width:100%; box-sizing:border-box; background:rgb(var(--c-slate-800)); border:1px solid rgb(var(--c-slate-700)); border-radius:7px;
    color:rgb(var(--c-slate-200)); font-size:12px; padding:7px 9px; outline:none; }
  .ims-nav-input:focus { border-color:#38bdf8; }
  .ims-nav-results { display:flex; flex-direction:column; gap:2px; }
  .ims-nav-result { display:flex; align-items:center; gap:6px; padding:6px 8px; border-radius:6px; cursor:pointer; font-size:11px; color:rgb(var(--c-slate-300)); }
  .ims-nav-result:hover { background:rgb(var(--c-slate-800)); }
  .ims-nav-result button { background:#0ea5e9; color:#fff; border:none; border-radius:5px; font-size:10px; font-weight:700;
    padding:3px 7px; cursor:pointer; flex-shrink:0; }
  .ims-nav-wprow { display:flex; align-items:center; gap:7px; font-size:11px; background:rgb(var(--c-slate-800)); border-radius:7px; padding:6px 8px; }
  .ims-nav-wpbadge { width:20px; height:20px; border-radius:50%; display:flex; align-items:center; justify-content:center;
    font-size:10px; font-weight:800; color:#fff; flex-shrink:0; }
  .ims-nav-wprow span.lbl { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:rgb(var(--c-slate-300)); }
  .ims-nav-wprow button { background:none; border:none; color:rgb(var(--c-slate-500)); cursor:pointer; font-size:13px; padding:0 2px; }
  .ims-nav-wprow button:hover { color:#ef4444; }
  .ims-nav-btns { display:flex; gap:6px; }
  .ims-nav-btn { flex:1; border:none; border-radius:7px; font-size:11px; font-weight:700; padding:7px 0; cursor:pointer; transition:filter .15s; }
  .ims-nav-btn:hover { filter:brightness(1.15); }
  .ims-nav-btn.pick   { background:#155e75; color:#a5f3fc; }
  .ims-nav-btn.pick.on{ background:#0ea5e9; color:#fff; }
  .ims-nav-btn.clear  { background:#3f1d1d; color:#fca5a5; }
  .ims-nav-stats { background:#062032; border:1px solid #164e63; border-radius:7px; padding:8px 10px; font-size:11px; color:#a5f3fc; }
  .ims-nav-stats b { font-size:14px; color:#fff; }
  .ims-nav-leg { color:#67e8f9; font-size:10px; }
  .ims-nav-hint { font-size:10px; color:rgb(var(--c-slate-500)); line-height:1.4; }
  .ims-nav-spin { color:#38bdf8; font-size:11px; }

  /* travel mode selector */
  .ims-nav-modes { display:flex; gap:4px; background:rgb(var(--c-slate-800)); border-radius:8px; padding:3px; }
  .ims-nav-mode { flex:1; display:flex; flex-direction:column; align-items:center; gap:1px; background:none;
    border:none; border-radius:6px; color:rgb(var(--c-slate-500)); cursor:pointer; padding:5px 2px; font-family:inherit; transition:all .15s; }
  .ims-nav-mode:hover { background:rgb(var(--c-slate-700)); color:rgb(var(--c-slate-300)); }
  .ims-nav-mode.on { background:#0ea5e9; color:#fff; }
  .ims-nav-mode .ico { font-size:14px; line-height:1; }
  .ims-nav-mode .eta { font-size:9px; font-weight:800; letter-spacing:.2px; }
  .ims-nav-mode .dst { font-size:8px; opacity:.75; }
  .ims-nav-mode.none { opacity:.4; cursor:not-allowed; }

  /* turn-by-turn */
  .ims-nav-steps { border:1px solid #164e63; border-radius:7px; overflow:hidden; }
  .ims-nav-steps-head { display:flex; align-items:center; gap:6px; background:#0b2a3a; padding:6px 9px;
    font-size:10px; font-weight:700; color:#7dd3fc; cursor:pointer; user-select:none; letter-spacing:.3px; }
  .ims-nav-steps-head b { flex:1; }
  .ims-nav-steps-list { max-height:180px; overflow-y:auto; background:#041824; }
  .ims-nav-step { display:flex; gap:7px; padding:5px 9px; font-size:10px; color:rgb(var(--c-slate-300)); border-top:1px solid #0b2a3a; line-height:1.35; }
  .ims-nav-step .n { color:#0ea5e9; font-weight:800; min-width:14px; }
  .ims-nav-step .d { color:rgb(var(--c-slate-500)); margin-left:auto; white-space:nowrap; }
  @media (max-width: 640px) { .ims-nav-panel { width:230px; } .ims-nav-body { max-height:38vh; } }
`

/** Travel modes offered, matching the profiles /api/v1/geo/route can route on. */
const MODES = [
  { id: 'car',  icon: '🚗', name: 'Drive' },
  { id: 'bike', icon: '🚲', name: 'Cycle' },
  { id: 'foot', icon: '🚶', name: 'Walk'  },
] as const
type ModeId = typeof MODES[number]['id']

/** Route line colour per mode, so the drawn path reads as the chosen means. */
const MODE_COLOR: Record<ModeId, { line: string; casing: string }> = {
  car:  { line: '#38bdf8', casing: '#082f49' },
  bike: { line: '#34d399', casing: '#022c22' },
  foot: { line: '#fbbf24', casing: '#451a03' },
}

interface ModeSummary { distance_m: number; duration_s: number; label: string }
interface RouteStep { instruction: string; distance_m: number; duration_s: number; leg: number }
interface RouteResponse {
  mode: ModeId
  mode_label: string
  distance_m: number
  duration_s: number
  coordinates: [number, number][]
  legs: Array<{ distance_m: number; duration_s: number }>
  steps: RouteStep[]
  by_mode: Record<string, ModeSummary | null>
}

function authHeaders(): Record<string, string> {
  const token = document.cookie.split('; ').find(r => r.startsWith('ims_access_token='))?.split('=')[1]
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * Escape before interpolating into panel HTML. Place names come from Nominatim
 * and step instructions carry OpenStreetMap road names — both are third-party
 * strings being written straight into innerHTML.
 */
function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function fmtDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`
}
function fmtDuration(s: number): string {
  const h = Math.floor(s / 3600)
  const min = Math.round((s % 3600) / 60)
  return h > 0 ? `${h} h ${min} min` : `${min} min`
}

export function attachMapNavigation(leaflet: L, map: Obj): MapNavHandle {
  const L = leaflet

  if (!document.getElementById(PANEL_CSS_ID)) {
    const style = document.createElement('style')
    style.id = PANEL_CSS_ID
    style.textContent = PANEL_CSS
    document.head.appendChild(style)
  }

  const waypoints: Waypoint[] = []
  let pickMode = false
  let collapsed = false
  let routeLineCasing: Obj = null
  let routeLine: Obj = null
  let searchMarker: Obj = null
  let routeSeq = 0
  let searchSeq = 0
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let mode: ModeId = 'car'
  let stepsOpen = false
  /** Last per-mode summary, so switching modes redraws the selector instantly. */
  let lastByMode: Record<string, ModeSummary | null> | null = null

  // ── panel DOM ───────────────────────────────────────────────────────────────
  const NavControl = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const el = L.DomUtil.create('div', 'ims-nav-panel')
      el.innerHTML = `
        <div class="ims-nav-head"><b>🧭 NAVIGATION</b><span data-nav="chev">▾</span></div>
        <div class="ims-nav-body">
          <input class="ims-nav-input" data-nav="search" type="text" placeholder="Search place, district, landmark…" autocomplete="off" />
          <div class="ims-nav-results" data-nav="results"></div>
          <div data-nav="waypoints" style="display:flex;flex-direction:column;gap:5px"></div>
          <div class="ims-nav-modes" data-nav="modes">
            ${MODES.map(m => `
              <button class="ims-nav-mode${m.id === 'car' ? ' on' : ''}" data-mode="${m.id}" title="${m.name}">
                <span class="ico">${m.icon}</span>
                <span class="eta">${m.name}</span>
                <span class="dst"></span>
              </button>`).join('')}
          </div>
          <div class="ims-nav-btns">
            <button class="ims-nav-btn pick" data-nav="pick">📍 Pick on map</button>
            <button class="ims-nav-btn clear" data-nav="clearbtn">✕ Clear</button>
          </div>
          <div data-nav="stats"></div>
          <div data-nav="steps"></div>
          <div class="ims-nav-hint" data-nav="hint">Search a place or enable “Pick on map”, then click the map to set
            Start → stops → Destination. The route is drawn automatically, with the time and distance by car, bicycle
            and on foot shown side by side.</div>
        </div>`
      L.DomEvent.disableClickPropagation(el)
      L.DomEvent.disableScrollPropagation(el)
      return el
    },
  })
  const control = new NavControl()
  map.addControl(control)
  const panel: HTMLElement = control.getContainer()
  const $ = (name: string) => panel.querySelector(`[data-nav="${name}"]`) as HTMLElement

  const body = panel.querySelector('.ims-nav-body') as HTMLElement
  $('chev').parentElement!.addEventListener('click', () => {
    collapsed = !collapsed
    body.style.display = collapsed ? 'none' : 'flex'
    $('chev').textContent = collapsed ? '▸' : '▾'
  })

  // ── waypoint markers ────────────────────────────────────────────────────────
  function badgeFor(index: number, total: number): { text: string; color: string } {
    if (index === 0) return { text: 'A', color: '#16a34a' }
    if (index === total - 1 && total > 1) return { text: 'B', color: '#dc2626' }
    return { text: String(index), color: '#0ea5e9' }
  }

  function makeMarker(wp: Waypoint, index: number, total: number): Obj {
    const { text, color } = badgeFor(index, total)
    const icon = L.divIcon({
      className: '',
      iconSize: [28, 38],
      iconAnchor: [14, 36],
      html: `<div style="position:relative;width:28px;height:38px;">
        <div style="position:absolute;top:0;left:0;width:28px;height:28px;border-radius:50% 50% 50% 0;
          transform:rotate(-45deg);background:${color};border:2.5px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,.5)"></div>
        <div style="position:absolute;top:4px;left:0;width:28px;text-align:center;color:#fff;font-weight:800;
          font-size:12px;font-family:system-ui">${text}</div>
      </div>`,
    })
    const marker = L.marker([wp.lat, wp.lng], { icon, draggable: true, zIndexOffset: 1000 })
    marker.on('dragend', () => {
      const pos = marker.getLatLng()
      wp.lat = pos.lat
      wp.lng = pos.lng
      wp.label = `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`
      renderWaypoints()
      void updateRoute()
    })
    marker.addTo(map)
    return marker
  }

  function redrawMarkers() {
    waypoints.forEach((wp, i) => {
      if (wp.marker) map.removeLayer(wp.marker)
      wp.marker = makeMarker(wp, i, waypoints.length)
    })
  }

  function renderWaypoints() {
    const box = $('waypoints')
    box.innerHTML = ''
    waypoints.forEach((wp, i) => {
      const { text, color } = badgeFor(i, waypoints.length)
      const row = document.createElement('div')
      row.className = 'ims-nav-wprow'
      row.innerHTML = `
        <div class="ims-nav-wpbadge" style="background:${color}">${text}</div>
        <span class="lbl" title="${escapeHtml(wp.label)}">${escapeHtml(wp.label)}</span>
        <button title="Remove">✕</button>`
      row.querySelector('button')!.addEventListener('click', () => {
        if (wp.marker) map.removeLayer(wp.marker)
        waypoints.splice(i, 1)
        redrawMarkers()
        renderWaypoints()
        void updateRoute()
      })
      box.appendChild(row)
    })
    $('hint').style.display = waypoints.length >= 2 ? 'none' : 'block'
  }

  function addWaypoint(lat: number, lng: number, label?: string) {
    waypoints.push({ lat, lng, label: label ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}` })
    redrawMarkers()
    renderWaypoints()
    void updateRoute()
  }

  // ── travel mode selector ───────────────────────────────────────────────────
  /** Paint each mode button with its own time and distance for this route. */
  function renderModeSummaries(byMode: Record<string, ModeSummary | null> | null) {
    MODES.forEach(m => {
      const btn = panel.querySelector(`[data-mode="${m.id}"]`) as HTMLElement | null
      if (!btn) return
      const eta = btn.querySelector('.eta') as HTMLElement
      const dst = btn.querySelector('.dst') as HTMLElement
      btn.classList.toggle('on', m.id === mode)

      if (!byMode) { eta.textContent = m.name; dst.textContent = ''; btn.classList.remove('none'); return }

      const summary = byMode[m.id]
      if (!summary) {
        // The profile reported no route — say so rather than leaving the button
        // looking like it simply had not been tried.
        eta.textContent = '—'
        dst.textContent = 'no route'
        btn.classList.add('none')
        return
      }
      btn.classList.remove('none')
      eta.textContent = fmtDuration(summary.duration_s).replace(' min', 'm').replace(' h ', 'h')
      dst.textContent = fmtDistance(summary.distance_m)
    })
  }

  panel.querySelectorAll('[data-mode]').forEach(el => {
    el.addEventListener('click', () => {
      const next = (el as HTMLElement).dataset.mode as ModeId
      if (!next || next === mode) return
      mode = next
      renderModeSummaries(lastByMode)
      void updateRoute()
    })
  })

  // ── routing ────────────────────────────────────────────────────────────────
  async function updateRoute() {
    const seq = ++routeSeq
    const stats = $('stats')
    const stepsBox = $('steps')

    if (routeLine) { map.removeLayer(routeLine); routeLine = null }
    if (routeLineCasing) { map.removeLayer(routeLineCasing); routeLineCasing = null }

    if (waypoints.length < 2) {
      stats.innerHTML = ''
      stepsBox.innerHTML = ''
      lastByMode = null
      renderModeSummaries(null)
      return
    }

    const active = MODES.find(m => m.id === mode)!
    stats.innerHTML = `<div class="ims-nav-spin">⏳ Calculating ${active.name.toLowerCase()} route…</div>`
    stepsBox.innerHTML = ''
    try {
      const points = waypoints.map(w => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`).join(';')
      // `compare=true` prices the other two modes in the same round trip, so the
      // selector can show how long the journey takes by each means at once.
      const r = await fetch(
        `/api/v1/geo/route?points=${encodeURIComponent(points)}&mode=${mode}&compare=true`,
        { headers: authHeaders() },
      )
      const data = await r.json()
      if (seq !== routeSeq) return
      if (!r.ok) {
        stats.innerHTML = `<div class="ims-nav-stats" style="color:#fca5a5;border-color:#7f1d1d;background:#2a0e0e">
          ⚠ ${data.error ?? 'Routing failed'}</div>`
        return
      }

      const route = data as RouteResponse
      lastByMode = route.by_mode ?? null
      renderModeSummaries(lastByMode)

      // highlighted polyline: dark casing + bright route line, coloured by mode
      const colors = MODE_COLOR[mode]
      routeLineCasing = L.polyline(route.coordinates, { color: colors.casing, weight: 9, opacity: 0.75 }).addTo(map)
      routeLine = L.polyline(route.coordinates, {
        color: colors.line,
        weight: 5,
        opacity: 0.95,
        // Walking legs often follow paths that are not roads; a dashed line
        // makes that visually distinct from a driveable route.
        dashArray: mode === 'foot' ? '10 7' : undefined,
      }).addTo(map)
      map.fitBounds(routeLine.getBounds(), { padding: [46, 46] })

      const legsHtml = route.legs.length > 1
        ? `<div style="margin-top:5px;display:flex;flex-direction:column;gap:2px">` +
          route.legs.map((leg, i) => {
            const from = badgeFor(i, waypoints.length).text
            const to = badgeFor(i + 1, waypoints.length).text
            return `<div class="ims-nav-leg">${from} → ${to}: ${fmtDistance(leg.distance_m)} · ${fmtDuration(leg.duration_s)}</div>`
          }).join('') + '</div>'
        : ''

      stats.innerHTML = `<div class="ims-nav-stats">
        ${active.icon} <b>${fmtDistance(route.distance_m)}</b> &nbsp;·&nbsp; ⏱ <b>${fmtDuration(route.duration_s)}</b>
        <div style="color:#67e8f9;font-size:10px;margin-top:2px">${escapeHtml(route.mode_label)} · fastest route</div>${legsHtml}</div>`

      renderSteps(route.steps ?? [])
    } catch {
      if (seq === routeSeq) {
        stats.innerHTML = `<div class="ims-nav-stats" style="color:#fca5a5;border-color:#7f1d1d;background:#2a0e0e">
          ⚠ Routing service unreachable</div>`
      }
    }
  }

  /** Collapsible turn-by-turn list for the drawn route. */
  function renderSteps(steps: RouteStep[]) {
    const box = $('steps')
    if (!steps.length) { box.innerHTML = ''; return }

    box.innerHTML = `
      <div class="ims-nav-steps">
        <div class="ims-nav-steps-head" data-nav="stepstoggle">
          <b>🧾 DIRECTIONS (${steps.length})</b><span data-nav="stepchev">${stepsOpen ? '▾' : '▸'}</span>
        </div>
        <div class="ims-nav-steps-list" data-nav="stepslist" style="display:${stepsOpen ? 'block' : 'none'}">
          ${steps.map((s, i) => `
            <div class="ims-nav-step">
              <span class="n">${i + 1}</span>
              <span>${escapeHtml(s.instruction)}</span>
              ${s.distance_m > 0 ? `<span class="d">${fmtDistance(s.distance_m)}</span>` : ''}
            </div>`).join('')}
        </div>
      </div>`

    box.querySelector('[data-nav="stepstoggle"]')!.addEventListener('click', () => {
      stepsOpen = !stepsOpen
      const list = box.querySelector('[data-nav="stepslist"]') as HTMLElement
      const chev = box.querySelector('[data-nav="stepchev"]') as HTMLElement
      list.style.display = stepsOpen ? 'block' : 'none'
      chev.textContent = stepsOpen ? '▾' : '▸'
    })
  }

  // ── pick-on-map mode ───────────────────────────────────────────────────────
  const pickBtn = $('pick') as HTMLButtonElement
  function setPickMode(on: boolean) {
    pickMode = on
    pickBtn.classList.toggle('on', on)
    pickBtn.textContent = on ? '📍 Picking… (click map)' : '📍 Pick on map'
    map.getContainer().style.cursor = on ? 'crosshair' : ''
  }
  pickBtn.addEventListener('click', () => setPickMode(!pickMode))

  const onMapClick = (e: Obj) => {
    if (!pickMode) return
    addWaypoint(e.latlng.lat, e.latlng.lng)
  }
  map.on('click', onMapClick)

  $('clearbtn').addEventListener('click', () => {
    waypoints.forEach(wp => { if (wp.marker) map.removeLayer(wp.marker) })
    waypoints.length = 0
    if (searchMarker) { map.removeLayer(searchMarker); searchMarker = null }
    setPickMode(false)
    renderWaypoints()
    void updateRoute()
  })

  // ── search ─────────────────────────────────────────────────────────────────
  const searchInput = $('search') as HTMLInputElement
  const resultsBox = $('results')

  async function runSearch(q: string) {
    const seq = ++searchSeq
    if (q.trim().length < 2) { resultsBox.innerHTML = ''; return }
    resultsBox.innerHTML = '<div class="ims-nav-spin" style="padding:2px 8px">⏳ Searching…</div>'
    try {
      const r = await fetch(`/api/v1/geo/search?q=${encodeURIComponent(q)}`, { headers: authHeaders() })
      const data = await r.json()
      if (seq !== searchSeq) return
      const results: Array<{ name: string; lat: number; lng: number }> = data.results ?? []
      resultsBox.innerHTML = ''
      if (!results.length) {
        resultsBox.innerHTML = '<div class="ims-nav-hint" style="padding:2px 8px">No places found.</div>'
        return
      }
      results.forEach(res => {
        const item = document.createElement('div')
        item.className = 'ims-nav-result'
        const short = res.name.split(',').slice(0, 3).join(',')
        item.innerHTML = `<span style="flex:1" title="${escapeHtml(res.name)}">📌 ${escapeHtml(short)}</span><button>+ Route</button>`
        // click the row → fly there and drop a reference marker
        item.addEventListener('click', () => {
          map.flyTo([res.lat, res.lng], Math.max(map.getZoom(), 14), { duration: 1.2 })
          if (searchMarker) map.removeLayer(searchMarker)
          searchMarker = L.marker([res.lat, res.lng]).addTo(map)
            .bindPopup(`<b style="font-size:12px">${escapeHtml(short)}</b>`).openPopup()
        })
        // “+ Route” → append as the next waypoint
        item.querySelector('button')!.addEventListener('click', ev => {
          ev.stopPropagation()
          addWaypoint(res.lat, res.lng, short)
          resultsBox.innerHTML = ''
          searchInput.value = ''
        })
        resultsBox.appendChild(item)
      })
    } catch {
      if (seq === searchSeq) resultsBox.innerHTML = '<div class="ims-nav-hint" style="padding:2px 8px">Search unavailable.</div>'
    }
  }

  searchInput.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(() => void runSearch(searchInput.value), 350)
  })
  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { if (searchTimer) clearTimeout(searchTimer); void runSearch(searchInput.value) }
  })

  // ── teardown ───────────────────────────────────────────────────────────────
  return {
    destroy() {
      if (searchTimer) clearTimeout(searchTimer)
      map.off('click', onMapClick)
      waypoints.forEach(wp => { if (wp.marker) map.removeLayer(wp.marker) })
      if (routeLine) map.removeLayer(routeLine)
      if (routeLineCasing) map.removeLayer(routeLineCasing)
      if (searchMarker) map.removeLayer(searchMarker)
      map.removeControl(control)
      map.getContainer().style.cursor = ''
    },
  }
}
