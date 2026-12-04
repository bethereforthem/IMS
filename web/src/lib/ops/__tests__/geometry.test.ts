import { describe, expect, it } from 'vitest'
import {
  areaM2, arrowHead, bearingDeg, cordonRadii, distanceM, formatArea, formatBearing, formatDistance,
  labelPoint, measureObject, offsetGeometry, pathLengthM, rangeRings, simplifyLine, splitIntoGrid,
  type LngLat,
} from '../geometry'
import type { Geometry } from '../types'
import { KIGALI, square } from './fixtures'

function triangle(sideM: number): Geometry {
  const sq = square(sideM).coordinates as LngLat[][]
  const [a, b, , d] = sq[0]
  return { type: 'Polygon', coordinates: [[a, b, d, a]] }
}

const K: LngLat = [KIGALI.lng, KIGALI.lat]

describe('distance, area and bearing', () => {
  it('measures one degree of latitude as about 111.2 km', () => {
    expect(distanceM([30, -2], [30, -1])).toBeGreaterThan(111_000)
    expect(distanceM([30, -2], [30, -1])).toBeLessThan(111_400)
  })

  it('sums path segments', () => {
    const a: LngLat = [30, -2], b: LngLat = [30, -1.99], c: LngLat = [30, -1.98]
    expect(pathLengthM([a, b, c])).toBeCloseTo(distanceM(a, b) + distanceM(b, c), 6)
    expect(pathLengthM([a])).toBe(0)
  })

  it('computes the area of a 1 km square within 1%', () => {
    expect(areaM2(square(1000))).toBeGreaterThan(990_000)
    expect(areaM2(square(1000))).toBeLessThan(1_010_000)
  })

  it('gives bearings clockwise from north in 0–360', () => {
    expect(bearingDeg([30, -2], [30, -1])).toBeCloseTo(0, 3)
    expect(bearingDeg([30, -2], [30.01, -2])).toBeCloseTo(90, 1)
    expect(bearingDeg([30, -2], [29.99, -2])).toBeCloseTo(270, 1)
  })

  it('formats for the radio', () => {
    expect(formatDistance(742.4)).toBe('742 m')
    expect(formatDistance(2345)).toBe('2.35 km')
    expect(formatDistance(23_450)).toBe('23.4 km')
    expect(formatArea(5000)).toBe('5000 m²')
    expect(formatArea(25_000)).toBe('2.50 ha')
    expect(formatArea(3_000_000)).toBe('3.00 km²')
    expect(formatBearing(47.2)).toBe('047°')
    expect(formatBearing(360)).toBe('000°')
    expect(formatBearing(-90)).toBe('270°')
  })
})

describe('cordons and range rings', () => {
  it('accepts a sensible inner/outer pair', () => {
    expect(cordonRadii(100, 300)).toEqual({ inner: 100, outer: 300 })
    expect(cordonRadii(99.6, 300.2)).toEqual({ inner: 100, outer: 300 })
  })

  it('rejects an outer cordon that does not leave room outside the inner one', () => {
    expect(cordonRadii(100, 110)).toBeNull()
    expect(cordonRadii(300, 100)).toBeNull()
  })

  it('rejects absurd radii', () => {
    expect(cordonRadii(5, 100)).toBeNull()
    expect(cordonRadii(100, 60_000)).toBeNull()
    expect(cordonRadii(Number.NaN, 300)).toBeNull()
  })

  it('draws rings smallest first and ignores zero or negative distances', () => {
    const rings = rangeRings(K, [1000, 0, 250, -5, 500])
    expect(rings.map(r => r.radiusM)).toEqual([250, 500, 1000])
    // A 1000 m ring encloses about π km².
    expect(areaM2(rings[2].polygon) / 1e6).toBeCloseTo(Math.PI, 1)
  })
})

describe('search grid', () => {
  it('splits a 1 km square into 16 cells of 250 m covering the area', () => {
    const area = square(1000)
    const cells = splitIntoGrid(area, 250)!
    expect(cells).not.toBeNull()
    expect(cells).toHaveLength(16)
    const total = cells.reduce((s, c) => s + areaM2(c), 0)
    expect(total / areaM2(area)).toBeCloseTo(1, 3)
  })

  it('leaves no ground unassigned when the area is not a whole number of cells', () => {
    // 1030 m × 1030 m with 250 m cells, and a triangle: odd remainders on every edge.
    for (const area of [square(1030), triangle(1030)]) {
      const cells = splitIntoGrid(area, 250)!
      const total = cells.reduce((s, c) => s + areaM2(c), 0)
      expect(total / areaM2(area)).toBeCloseTo(1, 3)
    }
  })

  it('numbers cells top row first, west to east', () => {
    const cells = splitIntoGrid(square(1000), 250)!
    const centre = (g: (typeof cells)[number]) => labelPoint(g)
    const [first, second] = [centre(cells[0]), centre(cells[1])]
    const last = centre(cells[cells.length - 1])
    expect(first[1]).toBeGreaterThan(last[1])     // first is further north than last
    expect(second[0]).toBeGreaterThan(first[0])   // second is east of first
  })

  it('refuses a cell size that would make too many cells', () => {
    expect(splitIntoGrid(square(5000), 10, 400)).toBeNull()
    expect(splitIntoGrid(square(1000), 5)).toBeNull()
  })

  it('returns nothing for a line or a point', () => {
    expect(splitIntoGrid({ type: 'Point', coordinates: K }, 100)).toEqual([])
  })
})

describe('editing helpers', () => {
  it('offsets a duplicate by the requested metres', () => {
    const moved = offsetGeometry({ type: 'Point', coordinates: K }, 40, 0)
    expect(moved.type).toBe('Point')
    const p = moved.coordinates as LngLat
    expect(distanceM(K, p)).toBeCloseTo(40, 0)
    expect(bearingDeg(K, p)).toBeCloseTo(90, 0)
  })

  it('leaves a geometry alone for a zero offset', () => {
    const g = square(100)
    expect(offsetGeometry(g, 0, 0)).toBe(g)
  })

  it('puts the arrowhead tip on the last vertex', () => {
    const line: LngLat[] = [K, [K[0] + 0.01, K[1]]]
    const head = arrowHead(line)!
    expect(head.type).toBe('Polygon')
    expect((head.coordinates as LngLat[][])[0][0]).toEqual(line[1])
    expect(arrowHead([K])).toBeNull()
  })

  it('thins a freehand stroke without moving its ends', () => {
    const stroke: LngLat[] = Array.from({ length: 50 }, (_, i) => [K[0] + i * 0.0001, K[1] + (i % 2) * 1e-7])
    const out = simplifyLine(stroke)
    expect(out.length).toBeLessThan(stroke.length)
    expect(out[0]).toEqual(stroke[0])
    expect(out.at(-1)).toEqual(stroke.at(-1))
  })

  it('summarises circles, lines and areas', () => {
    expect(measureObject({ kind: 'circle', geometry: { type: 'Point', coordinates: K }, radius_m: 100 }))
      .toEqual({ radiusM: 100, areaM2: Math.PI * 10_000 })
    const line: Geometry = { type: 'LineString', coordinates: [K, [K[0], K[1] + 0.01]] }
    expect(measureObject({ kind: 'line', geometry: line, radius_m: null }).lengthM).toBeGreaterThan(1100)
    expect(measureObject({ kind: 'polygon', geometry: square(100), radius_m: null }).areaM2).toBeGreaterThan(9_900)
  })
})
