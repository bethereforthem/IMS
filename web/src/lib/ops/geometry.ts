// ---------------------------------------------------------------------------
// Geometry for the operations map — measuring, cordons, range rings, search
// grids, axis arrows. Thin wrappers over Turf so the maths is tested once here
// and the map component only draws.
//
// Coordinates are GeoJSON order everywhere in this file: [lng, lat].
// Distances are metres, areas square metres, bearings degrees from true north.
// ---------------------------------------------------------------------------
import * as turf from '@turf/turf'
import type { Feature, Polygon, MultiPolygon } from 'geojson'
import type { Geometry } from './types'

export type LngLat = [number, number]

export function distanceM(a: LngLat, b: LngLat): number {
  return turf.distance(turf.point(a), turf.point(b), { units: 'meters' })
}

export function pathLengthM(coords: LngLat[]): number {
  if (coords.length < 2) return 0
  return turf.length(turf.lineString(coords), { units: 'meters' })
}

export function areaM2(geometry: Geometry): number {
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return 0
  return turf.area(turf.feature(geometry))
}

/** Initial bearing a → b, 0–360° clockwise from true north. */
export function bearingDeg(a: LngLat, b: LngLat): number {
  return (turf.bearing(turf.point(a), turf.point(b)) + 360) % 360
}

export function formatDistance(m: number): string {
  if (!Number.isFinite(m)) return '—'
  if (m < 1000) return `${Math.round(m)} m`
  return `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`
}

export function formatArea(m2: number): string {
  if (!Number.isFinite(m2)) return '—'
  if (m2 < 10_000) return `${Math.round(m2)} m²`
  if (m2 < 1_000_000) return `${(m2 / 10_000).toFixed(2)} ha`
  return `${(m2 / 1_000_000).toFixed(2)} km²`
}

/** Bearing as a zero-padded mil-style string, e.g. "047°". */
export function formatBearing(deg: number): string {
  return `${String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0')}°`
}

/** A circle as a polygon, for area maths and for exports that have no circle type. */
export function circlePolygon(center: LngLat, radiusM: number, steps = 64): Geometry {
  return turf.circle(center, radiusM, { units: 'meters', steps }).geometry as Geometry
}

/** Distances (m) for default range rings, chosen to suit urban and rural ops. */
export const DEFAULT_RING_DISTANCES = [250, 500, 1000, 2000]

export function rangeRings(center: LngLat, distances = DEFAULT_RING_DISTANCES): { radiusM: number; polygon: Geometry }[] {
  return [...distances].filter(d => d > 0).sort((a, b) => a - b)
    .map(d => ({ radiusM: d, polygon: circlePolygon(center, d) }))
}

/**
 * Inner and outer cordon radii, validated: the outer ring must enclose the inner
 * one with room for a team to stand between them.
 */
export function cordonRadii(innerM: number, outerM: number): { inner: number; outer: number } | null {
  if (!Number.isFinite(innerM) || !Number.isFinite(outerM)) return null
  if (innerM < 10 || outerM > 50_000 || outerM < innerM + 20) return null
  return { inner: Math.round(innerM), outer: Math.round(outerM) }
}

/** Translate a geometry by metres east/north — used to place a duplicate beside its original. */
export function offsetGeometry(geometry: Geometry, eastM: number, northM: number): Geometry {
  const dist = Math.hypot(eastM, northM)
  if (dist === 0) return geometry
  const direction = (Math.atan2(eastM, northM) * 180) / Math.PI
  return turf.transformTranslate(turf.feature(geometry), dist, direction, { units: 'meters' }).geometry as Geometry
}

/**
 * Split a search area into numbered square cells so teams can be assigned a cell
 * and mark it cleared. Cells are clipped to the area; numbering runs left to
 * right, top to bottom, like reading a page.
 *
 * Every part of the area falls in exactly one cell: the grid starts at the
 * north-west corner and the last row and column stretch (by at most a few
 * percent) or shrink to meet the far edges, so no strip is left unassigned.
 *
 * @returns null when the cell size would produce more than `maxCells`
 */
export function splitIntoGrid(area: Geometry, cellM: number, maxCells = 400): Geometry[] | null {
  if (area.type !== 'Polygon' && area.type !== 'MultiPolygon') return []
  if (!(cellM >= 10)) return null
  const areaFeature = turf.feature(area) as Feature<Polygon | MultiPolygon>
  const [west, south, east, north] = turf.bbox(areaFeature)
  const widthM = distanceM([west, south], [east, south])
  const heightM = distanceM([west, south], [west, north])
  // A remainder under 5% of a cell is absorbed by the last row/column rather
  // than becoming a strip of slivers.
  const cols = Math.max(1, Math.ceil(widthM / cellM - 0.05))
  const rows = Math.max(1, Math.ceil(heightM / cellM - 0.05))
  if (cols * rows > maxCells * 4) return null

  // Cell edges in degrees. Linear in lat/lng is exact enough at search-area scale.
  const lngAt = (i: number) => (i >= cols ? east : west + ((east - west) * i * cellM) / widthM)
  const latAt = (j: number) => (j >= rows ? south : north - ((north - south) * j * cellM) / heightM)

  const cells: Geometry[] = []
  // Row by row from the north, west to east within a row: reading order.
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const w = lngAt(i), e = lngAt(i + 1), n = latAt(j), s = latAt(j + 1)
      const cell = turf.polygon([[[w, n], [e, n], [e, s], [w, s], [w, n]]])
      const clipped = turf.intersect(turf.featureCollection([cell, areaFeature]))
      // Under a square metre is a clipping artefact, not ground to search.
      if (!clipped || turf.area(clipped) < 1) continue
      cells.push(clipped.geometry as Geometry)
      if (cells.length > maxCells) return null
    }
  }
  return cells
}

/**
 * Arrowhead polygon for the end of an axis of advance: a triangle at the last
 * vertex, pointing along the last segment.
 */
export function arrowHead(line: LngLat[], sizeM = 60): Geometry | null {
  if (line.length < 2) return null
  const tip = line[line.length - 1]
  const prev = line[line.length - 2]
  const brg = turf.bearing(turf.point(prev), turf.point(tip))
  const back = turf.destination(turf.point(tip), sizeM, brg + 180, { units: 'meters' })
  const left = turf.destination(back, sizeM * 0.6, brg - 90, { units: 'meters' }).geometry.coordinates as LngLat
  const right = turf.destination(back, sizeM * 0.6, brg + 90, { units: 'meters' }).geometry.coordinates as LngLat
  return { type: 'Polygon', coordinates: [[tip, left, right, tip]] }
}

/** Reduce a freehand stroke to the points that matter (tolerance in metres). */
export function simplifyLine(coords: LngLat[], toleranceM = 3): LngLat[] {
  if (coords.length < 3) return coords
  const tolDeg = toleranceM / 111_320
  const out = turf.simplify(turf.lineString(coords), { tolerance: tolDeg, highQuality: true })
  return out.geometry.coordinates as LngLat[]
}

/** A point that sits on or inside the shape, for labels. */
export function labelPoint(geometry: Geometry): LngLat {
  if (geometry.type === 'Point') return geometry.coordinates
  if (geometry.type === 'LineString') {
    const len = pathLengthM(geometry.coordinates)
    return turf.along(turf.lineString(geometry.coordinates), len / 2, { units: 'meters' }).geometry.coordinates as LngLat
  }
  return turf.pointOnFeature(turf.feature(geometry)).geometry.coordinates as LngLat
}

/** Length / area / radius summary for the properties panel. */
export function measureObject(o: { kind: string; geometry: Geometry; radius_m: number | null }):
  { lengthM?: number; areaM2?: number; radiusM?: number } {
  if (o.kind === 'circle' && o.radius_m) {
    return { radiusM: o.radius_m, areaM2: Math.PI * o.radius_m * o.radius_m }
  }
  if (o.geometry.type === 'LineString') return { lengthM: pathLengthM(o.geometry.coordinates) }
  if (o.geometry.type === 'Polygon' || o.geometry.type === 'MultiPolygon') return { areaM2: areaM2(o.geometry) }
  return {}
}
