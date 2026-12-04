import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/en'
import { rw } from '@/lib/i18n/rw'
import { fr } from '@/lib/i18n/fr'
import { evaluateChecklist, isPost, ruleMet, TEMPLATE_ORDER, TEMPLATES } from '../templates'
import {
  AFFILIATION_COLORS, CLASSIFICATION_COLORS, dashFor, GRAPHICS, renderSymbolSvg, SYMBOL_BY_CODE, SYMBOL_CATEGORIES,
  SYMBOLS, unitSidc,
} from '../symbols'
import type { OpType } from '../types'
import { obj, square } from './fixtures'

const has = (k: string) => Object.prototype.hasOwnProperty.call(en, k)

describe('templates', () => {
  it('offers every operation type, CUSTOM last', () => {
    expect(new Set(TEMPLATE_ORDER)).toEqual(new Set(Object.keys(TEMPLATES)))
    expect(TEMPLATE_ORDER.at(-1)).toBe('CUSTOM')
  })

  it.each(Object.keys(TEMPLATES) as OpType[])('%s has translated phases, checklist, type name and palette', t => {
    const tpl = TEMPLATES[t]
    expect(tpl.phases.length).toBeGreaterThan(0)
    for (const k of tpl.phases) expect(has(k), k).toBe(true)
    for (const c of tpl.checklist) expect(has(`ops.check.${c.key}`), c.key).toBe(true)
    for (const s of tpl.palette) expect(SYMBOL_BY_CODE[s], s).toBeDefined()
    expect(has(`ops.type.${t}`)).toBe(true)
    expect(has(`ops.typedesc.${t}`)).toBe(true)
  })
})

describe('checklist', () => {
  /**
   * The Phase 1 acceptance plan: CP, RVP, objective, inner and outer cordon,
   * approach and withdrawal routes, every post with a unit assigned.
   */
  const units = { assigned_units: 'RNP Kicukiro Sec 2' }
  const acceptancePlan = [
    obj({ kind: 'symbol', symbol_code: 'CP', properties: units }),
    obj({ kind: 'symbol', symbol_code: 'RVP', properties: units }),
    obj({ kind: 'symbol', symbol_code: 'OBJECTIVE', affiliation: 'HOSTILE' }),
    obj({ kind: 'circle', graphic_type: 'INNER_CORDON', radius_m: 100, properties: units }),
    obj({ kind: 'circle', graphic_type: 'OUTER_CORDON', radius_m: 300, properties: units }),
    obj({ kind: 'route', graphic_type: 'ROUTE', properties: { purpose: 'APPROACH', primary: true },
      geometry: { type: 'LineString', coordinates: [[30.06, -1.95], [30.07, -1.94]] } }),
    obj({ kind: 'route', graphic_type: 'ROUTE', properties: { purpose: 'WITHDRAWAL', primary: true },
      geometry: { type: 'LineString', coordinates: [[30.07, -1.94], [30.08, -1.95]] } }),
  ]

  it('ticks every automatic Cordon & search item for the acceptance plan', () => {
    const rows = evaluateChecklist('CORDON_SEARCH', acceptancePlan, [])
    const auto = rows.filter(r => r.auto)
    const notDone = auto.filter(r => !r.done).map(r => r.key)
    // The AOI and search-area items are optional extras for this test plan.
    expect(notDone.filter(k => !['AOI', 'SEARCH_AREA', 'SEARCH_GRID', 'ENTRY_POINT', 'HOLDING', 'CCP'].includes(k))).toEqual([])
    expect(rows.find(r => r.key === 'UNITS_ASSIGNED')?.done).toBe(true)
  })

  it('un-ticks "units assigned" when any post lacks a unit', () => {
    const plan = [...acceptancePlan, obj({ kind: 'symbol', symbol_code: 'CHECKPOINT' })]
    expect(ruleMet({ assigned: true }, plan)).toBe(false)
    expect(ruleMet({ assigned: true }, [])).toBe(false)
  })

  it('tells primary and alternate convoy routes apart', () => {
    const primary = obj({ kind: 'route', graphic_type: 'ROUTE', properties: { purpose: 'CONVOY', primary: true } })
    const alternate = obj({ kind: 'route', graphic_type: 'ROUTE', properties: { purpose: 'CONVOY', primary: false } })
    expect(ruleMet({ route: 'CONVOY', primary: true }, [primary])).toBe(true)
    expect(ruleMet({ route: 'CONVOY', primary: false }, [primary])).toBe(false)
    expect(ruleMet({ route: 'CONVOY', primary: false }, [alternate])).toBe(true)
  })

  it('takes manual items from what was saved, and keeps ticks the template no longer lists', () => {
    const rows = evaluateChecklist('ARREST_RAID', [], [{ key: 'WARRANT', done: true }, { key: 'LEGACY', done: true }])
    expect(rows.find(r => r.key === 'WARRANT')).toMatchObject({ done: true, auto: false })
    expect(rows.find(r => r.key === 'LEGACY')).toMatchObject({ done: true, auto: false })
  })

  it('counts posts but not hazards or routes', () => {
    expect(isPost({ symbol_code: 'CHECKPOINT', graphic_type: null })).toBe(true)
    expect(isPost({ symbol_code: null, graphic_type: 'INNER_CORDON' })).toBe(true)
    expect(isPost({ symbol_code: 'HAZARD_IED', graphic_type: null })).toBe(false)
    expect(isPost({ symbol_code: null, graphic_type: 'ROUTE' })).toBe(false)
  })

  it('needs a search area polygon, not a symbol, for the search-area item', () => {
    const area = obj({ kind: 'polygon', graphic_type: 'SEARCH_AREA', geometry: square(500) })
    expect(ruleMet({ graphic: ['SEARCH_AREA'] }, [area])).toBe(true)
  })
})

describe('symbols', () => {
  it('has a translated label and a known category for every symbol', () => {
    const cats = new Set(SYMBOL_CATEGORIES.map(c => c.key))
    for (const s of SYMBOLS) {
      expect(has(s.label), s.code).toBe(true)
      expect(cats.has(s.category), s.code).toBe(true)
    }
    for (const g of GRAPHICS) expect(has(g.label), g.type).toBe(true)
    for (const a of Object.values(AFFILIATION_COLORS)) expect(has(a.label)).toBe(true)
    for (const c of Object.values(CLASSIFICATION_COLORS)) expect(has(c.label)).toBe(true)
  })

  it('builds 15-character 2525C unit codes; planned units get the anticipated status', () => {
    const present = unitSidc('FRIEND', 'PRESENT', 'RNP', 'PLATOON')
    const planned = unitSidc('HOSTILE', 'PLANNED', 'RDF', 'SECTION')
    expect(present).toHaveLength(15)
    expect(planned).toHaveLength(15)
    expect(present.slice(0, 4)).toBe('SFGP')
    expect(planned.slice(0, 4)).toBe('SHGA')
    expect(present[11]).toBe('D')
  })

  it('dashes planned and draws confirmed solid', () => {
    expect(dashFor('PRESENT')).toBeNull()
    expect(dashFor('PLANNED')).toBeTruthy()
    expect(renderSymbolSvg({ code: 'CP', affiliation: 'FRIEND', status: 'PLANNED' })).toContain('stroke-dasharray')
    expect(renderSymbolSvg({ code: 'CP', affiliation: 'FRIEND', status: 'PRESENT' })).not.toContain('stroke-dasharray')
  })

  it('escapes custom text and colour so a symbol cannot inject markup', () => {
    const svg = renderSymbolSvg({
      code: 'CUSTOM', affiliation: 'UNKNOWN', status: 'PRESENT',
      customText: '<img', customColor: '"/><script>alert(1)</script>',
    })
    expect(svg).not.toContain('<script')
    expect(svg).not.toContain('<img')
    expect(svg).toContain('&lt;img')
  })

  it('renders unit symbols through milsymbol', () => {
    const svg = renderSymbolSvg({ code: 'UNIT', affiliation: 'FRIEND', status: 'PRESENT', institution: 'RNP', echelon: 'SECTION' })
    expect(svg.startsWith('<svg')).toBe(true)
  })
})

describe('translations', () => {
  it('has every ops key in all three languages', () => {
    const keys = Object.keys(en).filter(k => k.startsWith('ops.'))
    expect(keys.length).toBeGreaterThan(300)
    for (const k of keys) {
      expect((rw as Record<string, string>)[k], `rw ${k}`).toBeTruthy()
      expect((fr as Record<string, string>)[k], `fr ${k}`).toBeTruthy()
    }
  })
})
