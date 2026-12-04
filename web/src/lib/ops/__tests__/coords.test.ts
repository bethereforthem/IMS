import { describe, expect, it } from 'vitest'
import {
  formatLatLng, formatUtm, fromUtm, gridSpacingForZoom, latBand, parseCoordinate, toMgrs, toUtm,
  utmGridLines, utmZone,
} from '../coords'
import { distanceM } from '../geometry'
import { KIGALI } from './fixtures'

const near = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  distanceM([a.lng, a.lat], [b.lng, b.lat])

describe('UTM', () => {
  it('puts Rwanda in zones 35 and 36, band M', () => {
    expect(utmZone(29.3)).toBe(35)     // Rusizi, west of 30°E
    expect(utmZone(30.06)).toBe(36)    // Kigali
    expect(latBand(KIGALI.lat)).toBe('M')
    expect(latBand(1)).toBe('N')
  })

  it('converts to UTM and back within a metre', () => {
    const u = toUtm(KIGALI.lat, KIGALI.lng)
    expect(u.zone).toBe(36)
    expect(u.hemisphere).toBe('S')
    const back = fromUtm(u.zone, true, u.easting, u.northing)
    expect(near(back, KIGALI)).toBeLessThan(1)
  })

  it('formats as zone+band, easting, northing', () => {
    expect(formatUtm(toUtm(KIGALI.lat, KIGALI.lng))).toMatch(/^36M \d{6}E \d{7}N$/)
  })
})

describe('MGRS', () => {
  it('groups the reference for reading aloud', () => {
    expect(toMgrs(KIGALI.lat, KIGALI.lng)).toMatch(/^36M [A-Z]{2} \d{5} \d{5}$/)
    expect(toMgrs(KIGALI.lat, KIGALI.lng, 3)).toMatch(/^36M [A-Z]{2} \d{3} \d{3}$/)
  })
})

describe('parseCoordinate', () => {
  it('reads decimal lat, long with comma or space', () => {
    expect(parseCoordinate('-1.9441, 30.0619')).toEqual({ lat: -1.9441, lng: 30.0619, kind: 'latlng' })
    expect(parseCoordinate('  -1.9441 30.0619 ')).toEqual({ lat: -1.9441, lng: 30.0619, kind: 'latlng' })
  })

  it('rejects out-of-range decimals', () => {
    expect(parseCoordinate('95, 30')).toBeNull()
  })

  it('reads its own MGRS output back to the same place, spaced or compact', () => {
    const ref = toMgrs(KIGALI.lat, KIGALI.lng)
    const spaced = parseCoordinate(ref)!
    expect(spaced.kind).toBe('mgrs')
    expect(near(spaced, KIGALI)).toBeLessThan(2)
    const compact = parseCoordinate(ref.replace(/ /g, '').toLowerCase())!
    expect(near(compact, KIGALI)).toBeLessThan(2)
  })

  it('reads UTM with a band letter, and with S meaning southern hemisphere', () => {
    const u = toUtm(KIGALI.lat, KIGALI.lng)
    const e = Math.round(u.easting), n = Math.round(u.northing)
    const withBand = parseCoordinate(`36M ${e} ${n}`)!
    const withHemi = parseCoordinate(`36S ${e}E ${n}N`)!
    expect(withBand.kind).toBe('utm')
    expect(near(withBand, KIGALI)).toBeLessThan(2)
    expect(near(withHemi, KIGALI)).toBeLessThan(2)
  })

  it('returns null for place names, so the caller can search instead', () => {
    expect(parseCoordinate('Nyabugogo')).toBeNull()
    expect(parseCoordinate('')).toBeNull()
  })

  it('formats lat, long to five places', () => {
    expect(formatLatLng(-1.944123456, 30.0619)).toBe('-1.94412, 30.06190')
  })
})

describe('grid overlay', () => {
  it('chooses spacing by zoom and hides the grid when zoomed out', () => {
    expect(gridSpacingForZoom(7)).toBeNull()
    expect(gridSpacingForZoom(10)).toBe(10_000)
    expect(gridSpacingForZoom(14)).toBe(1_000)
    expect(gridSpacingForZoom(17)).toBe(100)
  })

  it('draws kilometre lines over central Kigali with two-digit labels', () => {
    const lines = utmGridLines(-1.97, 30.03, -1.92, 30.09, 1000)
    expect(lines.some(l => l.axis === 'E')).toBe(true)
    expect(lines.some(l => l.axis === 'N')).toBe(true)
    for (const l of lines) {
      expect(l.label).toMatch(/^\d{2}$/)
      expect(l.points.length).toBe(9)
    }
  })

  it('draws nothing rather than thousands of lines', () => {
    expect(utmGridLines(-2.8, 28.8, -1.0, 30.9, 100)).toEqual([])
  })
})
