'use client'

/**
 * mapFocus.ts — shared camera behaviour for every Sentinel dashboard map.
 *
 * Two jobs:
 *
 * 1. `prepareMapContainer` — makes Leaflet initialisation safe under React
 *    StrictMode and Fast Refresh. The maps load Leaflet with a dynamic import,
 *    so an effect's cleanup can run before the import resolves; without a guard
 *    two pending imports both call `L.map()` on the same div and Leaflet throws
 *    "Map container is already initialized".
 *
 * 2. `enableClickToFly` — Google-Earth-style focus: clicking any marker (any
 *    layer that opens a popup) flies the camera out, across and down onto it,
 *    instead of leaving the operator to zoom in by hand. A home button flies
 *    back to the overview.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type L = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LeafletMap = any

/** Street-level zoom the camera dives to when an alert is clicked. */
export const FOCUS_ZOOM = 17

/**
 * Return true if it is safe to call `L.map(container)` now.
 *
 * Call it inside the `import('leaflet').then(...)` callback, passing the
 * effect's `cancelled` flag. A container Leaflet still holds (a Fast Refresh
 * that swapped the module without running cleanup) is reset so it can be
 * adopted rather than throwing.
 */
export function prepareMapContainer(container: HTMLElement | null, cancelled = false): container is HTMLElement {
  if (cancelled || !container || !container.isConnected) return false
  const stamped = container as HTMLElement & { _leaflet_id?: number }
  if (stamped._leaflet_id != null) {
    delete stamped._leaflet_id
    container.innerHTML = ''
  }
  return true
}

export interface FlyOptions {
  /** Zoom to dive to. Never zooms the operator back out. Defaults to FOCUS_ZOOM. */
  zoom?: number
  /**
   * Fraction of the map height to shift the target below centre, leaving room
   * for the popup that opens above the marker. Defaults to 0.2.
   */
  popupOffset?: number
}

/**
 * Fly the camera to a point. Leaflet's `flyTo` follows the same zoom-out,
 * travel, zoom-in arc Google Earth uses; the duration grows with how far the
 * camera has to travel so short hops stay quick and long ones stay readable.
 */
export function flyToFocus(map: LeafletMap, latlng: { lat: number; lng: number }, options: FlyOptions = {}) {
  const maxZoom = map.getMaxZoom?.() ?? 19
  const zoom = Math.min(Math.max(map.getZoom(), options.zoom ?? FOCUS_ZOOM), Number.isFinite(maxZoom) ? maxZoom : 19)
  const size = map.getSize()

  // Shift the camera so the marker sits in the lower part of the view and the
  // popup above it stays on screen.
  const target = map.project(latlng, zoom)
  target.y -= size.y * (options.popupOffset ?? 0.2)
  const center = map.unproject(target, zoom)

  // Already there: a gentle pan reads better than a full fly.
  const here = map.latLngToContainerPoint(center)
  const mid  = size.divideBy(2)
  if (Math.abs(map.getZoom() - zoom) < 0.25 && here.distanceTo(mid) < 60) {
    map.panTo(center, { animate: true, duration: 0.4 })
    return
  }

  const zoomDelta = Math.abs(zoom - map.getZoom())
  const pixelDistance = here.distanceTo(mid)
  const duration = Math.min(2.8, 1 + zoomDelta * 0.12 + pixelDistance / 2500)
  map.flyTo(center, zoom, { duration, easeLinearity: 0.2 })
}

export interface ClickToFlyOptions extends FlyOptions {
  /** Where the home button returns to. Defaults to the map's view when attached. */
  home?: { center: [number, number]; zoom: number }
  /** Add the home (back to overview) button. Defaults to true. */
  homeButton?: boolean
}

/**
 * Fly to whatever the operator clicks. Hooks the map's `popupopen` event, so
 * every marker on every layer gets the behaviour without each map wiring it up.
 * Returns a function that removes the behaviour.
 */
export function enableClickToFly(leaflet: L, map: LeafletMap, options: ClickToFlyOptions = {}): () => void {
  const L = leaflet
  const home = options.home ?? {
    center: [map.getCenter().lat, map.getCenter().lng] as [number, number],
    zoom: map.getZoom(),
  }

  const onPopupOpen = (e: { popup: { getLatLng: () => { lat: number; lng: number } | null; _source?: LeafletMap } }) => {
    const source = e.popup._source
    // Lines and areas: frame the whole shape rather than the click point.
    if (source && typeof source.getBounds === 'function' && typeof source.getLatLng !== 'function') {
      const bounds = source.getBounds()
      if (bounds?.isValid?.()) {
        map.flyToBounds(bounds, { padding: [60, 60], maxZoom: options.zoom ?? FOCUS_ZOOM, duration: 1.6 })
        return
      }
    }
    const latlng = e.popup.getLatLng()
    if (latlng) flyToFocus(map, latlng, options)
  }
  map.on('popupopen', onPopupOpen)

  let homeControl: LeafletMap = null
  if (options.homeButton !== false) {
    const HomeControl = L.Control.extend({
      options: { position: 'topleft' },
      onAdd() {
        const bar = L.DomUtil.create('div', 'leaflet-bar leaflet-control')
        const btn = L.DomUtil.create('a', '', bar) as HTMLAnchorElement
        btn.href = '#'
        btn.setAttribute('role', 'button')
        btn.title = 'Back to overview'
        btn.setAttribute('aria-label', 'Back to overview')
        btn.innerHTML = '⌂'
        btn.style.cssText = 'font-size:18px;line-height:30px;width:30px;height:30px;text-align:center;font-weight:700;'
        L.DomEvent.disableClickPropagation(bar)
        L.DomEvent.on(btn, 'click', (ev: Event) => {
          L.DomEvent.stop(ev)
          map.closePopup()
          map.flyTo(home.center, home.zoom, { duration: 1.8, easeLinearity: 0.2 })
        })
        return bar
      },
    })
    homeControl = new HomeControl().addTo(map)
  }

  return () => {
    map.off('popupopen', onPopupOpen)
    homeControl?.remove()
  }
}
