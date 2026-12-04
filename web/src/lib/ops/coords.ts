// ---------------------------------------------------------------------------
// Coordinate systems for the operations map: decimal lat/long, UTM and MGRS.
//
// Rwanda spans two UTM zones: 35 (west of 30°E) and 36 (east of it), both in
// latitude band M. Grid references are always computed in the zone the point
// is actually in, never forced into one zone, so they match a GPS or paper map.
// ---------------------------------------------------------------------------
import proj4 from 'proj4'
import * as mgrs from 'mgrs'

export interface UtmRef {
  zone: number
  band: string
  hemisphere: 'N' | 'S'
  easting: number
  northing: number
}

const BANDS = 'CDEFGHJKLMNPQRSTUVWX'

export function utmZone(lng: number): number {
  return Math.min(60, Math.max(1, Math.floor((lng + 180) / 6) + 1))
}

export function latBand(lat: number): string {
  if (lat < -80 || lat > 84) return 'Z'
  return BANDS[Math.min(19, Math.floor((lat + 80) / 8))]
}

function utmProj(zone: number, south: boolean): string {
  return `+proj=utm +zone=${zone}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`
}

export function toUtm(lat: number, lng: number): UtmRef {
  const zone = utmZone(lng)
  const south = lat < 0
  const [easting, northing] = proj4('WGS84', utmProj(zone, south), [lng, lat])
  return { zone, band: latBand(lat), hemisphere: south ? 'S' : 'N', easting, northing }
}

export function fromUtm(zone: number, south: boolean, easting: number, northing: number): { lat: number; lng: number } {
  const [lng, lat] = proj4(utmProj(zone, south), 'WGS84', [easting, northing])
  return { lat, lng }
}

export function formatUtm(u: UtmRef): string {
  return `${u.zone}${u.band} ${Math.round(u.easting)}E ${Math.round(u.northing)}N`
}

/** MGRS reference, grouped for reading aloud on the radio: "35M RU 12345 67890". */
export function toMgrs(lat: number, lng: number, digits: 1 | 2 | 3 | 4 | 5 = 5): string {
  const raw = mgrs.forward([lng, lat], digits)
  const m = raw.match(/^(\d{1,2}[A-Z])([A-Z]{2})(\d*)$/)
  if (!m) return raw
  const nums = m[3]
  const half = nums.length / 2
  return `${m[1]} ${m[2]} ${nums.slice(0, half)} ${nums.slice(half)}`.trim()
}

export function formatLatLng(lat: number, lng: number, decimals = 5): string {
  return `${lat.toFixed(decimals)}, ${lng.toFixed(decimals)}`
}

export interface ParsedCoordinate { lat: number; lng: number; kind: 'latlng' | 'mgrs' | 'utm' }

/**
 * Read a coordinate typed by an officer. Accepts:
 *   "-1.9441, 30.0619"  "-1.9441 30.0619"   decimal lat, long
 *   "35M RU 12345 67890" / "35MRU1234567890"  MGRS, any precision
 *   "35M 798765 9784321" / "36S 172345E 9787654N"  UTM (band letter or S/N hemisphere)
 * Returns null for anything else (the caller then tries a place-name search).
 */
export function parseCoordinate(input: string): ParsedCoordinate | null {
  const text = input.trim()
  if (!text) return null

  const dec = text.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/)
  if (dec) {
    const lat = Number(dec[1])
    const lng = Number(dec[2])
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng, kind: 'latlng' }
    return null
  }

  const utm = text.toUpperCase().match(/^(\d{1,2})\s*([C-HJ-NP-X])\s+(\d{5,7})\s*E?\s+(\d{6,8})\s*N?$/)
  if (utm) {
    const zone = Number(utm[1])
    const letter = utm[2]
    // The letter is either a latitude band (Rwanda is band M) or, as many GPS
    // units and officers write it, a hemisphere: "36S" meaning south. S and N are
    // read as hemispheres: band S lies at 32–40°N, far outside any area this
    // system operates in, so the hemisphere reading is the one people mean.
    // Every other letter is a band: C–M southern, P–X northern.
    const south = letter === 'S' ? true : letter === 'N' ? false : letter < 'N'
    if (zone >= 1 && zone <= 60) {
      const p = fromUtm(zone, south, Number(utm[3]), Number(utm[4]))
      if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) return { ...p, kind: 'utm' }
    }
    return null
  }

  const compact = text.toUpperCase().replace(/\s+/g, '')
  if (/^\d{1,2}[C-HJ-NP-X][A-HJ-NP-Z]{2}(\d{2}|\d{4}|\d{6}|\d{8}|\d{10})?$/.test(compact)) {
    try {
      const [lng, lat] = mgrs.toPoint(compact)
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng, kind: 'mgrs' }
    } catch {
      return null
    }
  }
  return null
}

export interface GridLine {
  /** [lat, lng] pairs, ready for Leaflet. */
  points: [number, number][]
  /** Kilometre label, e.g. "98" for easting 798000 at 1 km spacing. */
  label: string
  axis: 'E' | 'N'
}

/**
 * UTM grid lines covering a lat/lng box, in the zone of the box centre.
 * Lines are densified so they stay straight in UTM, as on a printed military map.
 *
 * @param spacingM 100, 1000 or 10000
 */
export function utmGridLines(
  south: number, west: number, north: number, east: number, spacingM: number, maxLines = 120,
): GridLine[] {
  const cLat = (south + north) / 2
  const cLng = (west + east) / 2
  const zone = utmZone(cLng)
  const isSouth = cLat < 0
  const proj = utmProj(zone, isSouth)
  const corners = [[west, south], [west, north], [east, south], [east, north]]
    .map(c => proj4('WGS84', proj, c))
  const minE = Math.floor(Math.min(...corners.map(c => c[0])) / spacingM) * spacingM
  const maxE = Math.ceil(Math.max(...corners.map(c => c[0])) / spacingM) * spacingM
  const minN = Math.floor(Math.min(...corners.map(c => c[1])) / spacingM) * spacingM
  const maxN = Math.ceil(Math.max(...corners.map(c => c[1])) / spacingM) * spacingM
  if ((maxE - minE) / spacingM + (maxN - minN) / spacingM > maxLines) return []

  const back = (e: number, n: number): [number, number] => {
    const [lng, lat] = proj4(proj, 'WGS84', [e, n])
    return [lat, lng]
  }
  const steps = 8
  const label = (v: number) => {
    const km = Math.floor(v / 1000)
    return spacingM >= 1000 ? String(km % 100).padStart(2, '0') : `${String(km % 100).padStart(2, '0')}.${Math.floor((v % 1000) / 100)}`
  }
  const lines: GridLine[] = []
  for (let e = minE; e <= maxE; e += spacingM) {
    const pts: [number, number][] = []
    for (let i = 0; i <= steps; i++) pts.push(back(e, minN + ((maxN - minN) * i) / steps))
    lines.push({ points: pts, label: label(e), axis: 'E' })
  }
  for (let n = minN; n <= maxN; n += spacingM) {
    const pts: [number, number][] = []
    for (let i = 0; i <= steps; i++) pts.push(back(minE + ((maxE - minE) * i) / steps, n))
    lines.push({ points: pts, label: label(n), axis: 'N' })
  }
  return lines
}

/** Grid spacing that keeps the overlay readable at a zoom level. */
export function gridSpacingForZoom(zoom: number): number | null {
  if (zoom < 9) return null
  if (zoom < 12) return 10_000
  if (zoom < 16) return 1_000
  return 100
}
