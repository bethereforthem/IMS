// ---------------------------------------------------------------------------
// Tactical symbols — a simplified APP-6 / MIL-STD-2525 palette for police and
// joint security operations.
//
// Two rules hold everywhere a symbol or graphic is drawn (map, palette, legend,
// export), so every institution reads the map the same way:
//
//   COLOUR = AFFILIATION   blue own forces · red hostile/suspect ·
//                          green neutral/civilian · yellow unknown/unverified
//   LINE   = STATUS        solid = confirmed / in place · dashed = planned / suspected
//
// Frame shapes follow APP-6: friendly rectangle, hostile diamond, neutral square,
// unknown circle (APP-6 uses a quatrefoil; a circle reads the same at map size).
//
// Units are drawn by `milsymbol` with real 2525C codes, so echelon marks and
// frames are the standard ones. Control points (CP, RVP, checkpoint…) are drawn
// here as the matching frame with a short code inside: APP-6 has no single
// standard police set for these, and a two-to-four letter code is what officers
// already write on paper maps.
// ---------------------------------------------------------------------------
import ms from 'milsymbol'
import type { Affiliation, Echelon, ObjStatus, OpsInstitution } from './types'
import type { TranslationKey } from '@/lib/i18n'

export const AFFILIATIONS: Affiliation[] = ['FRIEND', 'HOSTILE', 'NEUTRAL', 'UNKNOWN']

/** Saturated colour for lines, outlines and text; APP-6 pale fill for frames. */
export const AFFILIATION_COLORS: Record<Affiliation, { line: string; fill: string; label: TranslationKey }> = {
  FRIEND:  { line: '#2563eb', fill: '#80e0ff', label: 'ops.aff.FRIEND' },
  HOSTILE: { line: '#dc2626', fill: '#ff8080', label: 'ops.aff.HOSTILE' },
  NEUTRAL: { line: '#16a34a', fill: '#aaffaa', label: 'ops.aff.NEUTRAL' },
  UNKNOWN: { line: '#ca8a04', fill: '#ffff80', label: 'ops.aff.UNKNOWN' },
}

/** Dash pattern for planned / suspected. Solid when null. */
export function dashFor(status: ObjStatus): string | null {
  return status === 'PLANNED' ? '8 6' : null
}

export type SymbolCategory = 'command' | 'control' | 'units' | 'support' | 'threat' | 'sensor' | 'custom'

export interface SymbolDef {
  code: string
  label: TranslationKey
  category: SymbolCategory
  /** Short code drawn inside the frame. Ignored for UNIT and CUSTOM. */
  glyph: string
  affiliation: Affiliation
  status: ObjStatus
}

export const SYMBOLS: SymbolDef[] = [
  { code: 'CP',            label: 'ops.sym.CP',            category: 'command', glyph: 'CP',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'TAC_CP',        label: 'ops.sym.TAC_CP',        category: 'command', glyph: 'TAC',  affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'RVP',           label: 'ops.sym.RVP',           category: 'command', glyph: 'RVP',  affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'ASSEMBLY',      label: 'ops.sym.ASSEMBLY',      category: 'command', glyph: 'AA',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'OBJECTIVE',     label: 'ops.sym.OBJECTIVE',     category: 'command', glyph: 'OBJ',  affiliation: 'HOSTILE', status: 'PLANNED' },
  { code: 'CHECKPOINT',    label: 'ops.sym.CHECKPOINT',    category: 'control', glyph: 'CKP',  affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'ROADBLOCK',     label: 'ops.sym.ROADBLOCK',     category: 'control', glyph: 'RB',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'OP',            label: 'ops.sym.OP',            category: 'control', glyph: 'OP',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'PATROL_START',  label: 'ops.sym.PATROL_START',  category: 'control', glyph: 'SP',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'PATROL_END',    label: 'ops.sym.PATROL_END',    category: 'control', glyph: 'EP',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'ENTRY_POINT',   label: 'ops.sym.ENTRY_POINT',   category: 'control', glyph: 'BR',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'HOLDING_AREA',  label: 'ops.sym.HOLDING_AREA',  category: 'control', glyph: 'HLD',  affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'UNIT',          label: 'ops.sym.UNIT',          category: 'units',   glyph: '',     affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'CCP',           label: 'ops.sym.CCP',           category: 'support', glyph: '✚',    affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'LZ',            label: 'ops.sym.LZ',            category: 'support', glyph: 'LZ',   affiliation: 'FRIEND',  status: 'PLANNED' },
  { code: 'HAZARD_IED',    label: 'ops.sym.HAZARD_IED',    category: 'threat',  glyph: 'IED',  affiliation: 'HOSTILE', status: 'PLANNED' },
  { code: 'HAZARD_FIRE',   label: 'ops.sym.HAZARD_FIRE',   category: 'threat',  glyph: 'FIRE', affiliation: 'UNKNOWN', status: 'PRESENT' },
  { code: 'HAZARD_FLOOD',  label: 'ops.sym.HAZARD_FLOOD',  category: 'threat',  glyph: 'FLD',  affiliation: 'UNKNOWN', status: 'PRESENT' },
  { code: 'SUSPECT_LKP',   label: 'ops.sym.SUSPECT_LKP',   category: 'threat',  glyph: 'LKP',  affiliation: 'HOSTILE', status: 'PLANNED' },
  { code: 'VEHICLE_OI',    label: 'ops.sym.VEHICLE_OI',    category: 'threat',  glyph: 'VOI',  affiliation: 'HOSTILE', status: 'PLANNED' },
  { code: 'EVIDENCE',      label: 'ops.sym.EVIDENCE',      category: 'support', glyph: 'EVD',  affiliation: 'NEUTRAL', status: 'PRESENT' },
  { code: 'CAMERA',        label: 'ops.sym.CAMERA',        category: 'sensor',  glyph: 'CAM',  affiliation: 'FRIEND',  status: 'PRESENT' },
  { code: 'CUSTOM',        label: 'ops.sym.CUSTOM',        category: 'custom',  glyph: '',     affiliation: 'UNKNOWN', status: 'PLANNED' },
]

export const SYMBOL_BY_CODE: Record<string, SymbolDef> = Object.fromEntries(SYMBOLS.map(s => [s.code, s]))

export const SYMBOL_CATEGORIES: { key: SymbolCategory; label: TranslationKey }[] = [
  { key: 'command', label: 'ops.symcat.command' },
  { key: 'control', label: 'ops.symcat.control' },
  { key: 'units',   label: 'ops.symcat.units' },
  { key: 'support', label: 'ops.symcat.support' },
  { key: 'threat',  label: 'ops.symcat.threat' },
  { key: 'sensor',  label: 'ops.symcat.sensor' },
  { key: 'custom',  label: 'ops.symcat.custom' },
]

// ── Units (milsymbol, MIL-STD-2525C letter codes) ─────────────────────────────

export const UNIT_INSTITUTIONS: (OpsInstitution | 'COMMUNITY')[] = ['RNP', 'RIB', 'RDF', 'NISS', 'RCS', 'COMMUNITY']
export const ECHELONS: Echelon[] = ['TEAM', 'SQUAD', 'SECTION', 'PLATOON', 'COMPANY', 'BATTALION']

/** 2525C function id (positions 5–10) per institution. */
const UNIT_FUNCTION: Record<string, string> = {
  RNP: 'UULC--',        // law enforcement
  RIB: 'UULC--',        // law enforcement (investigation)
  RCS: 'UULC--',        // law enforcement (corrections)
  RDF: 'UCI---',        // infantry
  NISS: 'UUM---',       // military intelligence
  COMMUNITY: 'U-----',  // generic unit; badge text says who
}

/** 2525C echelon letter (position 12). */
const ECHELON_CODE: Record<Echelon, string> = {
  TEAM: 'A', SQUAD: 'B', SECTION: 'C', PLATOON: 'D', COMPANY: 'E', BATTALION: 'F',
}

const AFF_CODE: Record<Affiliation, string> = { FRIEND: 'F', HOSTILE: 'H', NEUTRAL: 'N', UNKNOWN: 'U' }

/** A 15-character 2525C SIDC for a ground unit. Planned status gives the dashed frame. */
export function unitSidc(affiliation: Affiliation, status: ObjStatus,
                         institution: string = 'RNP', echelon: Echelon = 'SECTION'): string {
  const fn = UNIT_FUNCTION[institution] ?? UNIT_FUNCTION.COMMUNITY
  const st = status === 'PLANNED' ? 'A' : 'P'
  return `S${AFF_CODE[affiliation]}G${st}${fn}-${ECHELON_CODE[echelon] ?? 'C'}---`
}

// ── SVG rendering ─────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The APP-6 frame outline for an affiliation, in a 40×40 box. */
function framePath(aff: Affiliation): string {
  switch (aff) {
    case 'FRIEND':  return 'M4 9 H36 V31 H4 Z'
    case 'HOSTILE': return 'M20 2 L38 20 L20 38 L2 20 Z'
    case 'NEUTRAL': return 'M6 6 H34 V34 H6 Z'
    case 'UNKNOWN': return 'M20 3 A17 17 0 1 1 19.99 3 Z'
  }
}

export interface RenderOptions {
  code: string
  affiliation: Affiliation
  status: ObjStatus
  institution?: string
  echelon?: Echelon
  customText?: string
  customColor?: string
  label?: string | null
  size?: number
}

/**
 * Render a point symbol to an SVG string. Pure, so the same picture appears on
 * the map, in the palette, in the legend and (Phase 6) in printed exports.
 */
export function renderSymbolSvg(o: RenderOptions): string {
  const size = o.size ?? 36
  if (o.code === 'UNIT') {
    const sym = new ms.Symbol(unitSidc(o.affiliation, o.status, o.institution, o.echelon), {
      size: Math.round(size * 0.62),
      // Institution badge in the frame's text field so RNP/RDF/RCS read apart at a glance.
      uniqueDesignation: o.institution && o.institution !== 'COMMUNITY' ? o.institution : o.institution ? 'COMM' : '',
      outlineWidth: 2,
      outlineColor: '#ffffff',
    })
    return sym.asSVG()
  }

  const colors = AFFILIATION_COLORS[o.affiliation]
  const isCustom = o.code === 'CUSTOM'
  const def = SYMBOL_BY_CODE[o.code]
  const glyph = isCustom ? (o.customText || '?').slice(0, 4) : (def?.glyph ?? '?')
  const fill = isCustom && o.customColor ? o.customColor : colors.fill
  const dash = dashFor(o.status)
  const fontSize = glyph.length <= 2 ? 13 : glyph.length === 3 ? 11 : 9
  const roadblockBar = o.code === 'ROADBLOCK'
    ? '<path d="M7 20 H33" stroke="#111" stroke-width="2.5"/>' : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40">`
    // White halo keeps the frame legible on satellite and dark base maps.
    + `<path d="${framePath(o.affiliation)}" fill="none" stroke="#ffffff" stroke-width="5" stroke-linejoin="round"/>`
    + `<path d="${framePath(o.affiliation)}" fill="${esc(fill)}" stroke="#111" stroke-width="2" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
    + roadblockBar
    + `<text x="20" y="${20 + fontSize * 0.36}" text-anchor="middle" font-family="arial,helvetica,sans-serif" font-weight="700" font-size="${fontSize}" fill="#111">${esc(glyph)}</text>`
    + `</svg>`
}

/** Leaflet / CSS style for a line or area, from the same affiliation + status rules. */
export interface ShapeStyle {
  color: string
  weight: number
  dashArray: string | null
  fillColor: string
  fillOpacity: number
  opacity: number
}

export function shapeStyle(o: {
  affiliation: Affiliation
  status: ObjStatus
  graphic_type: string | null
  kind: string
  properties?: { primary?: boolean; cleared?: boolean }
}): ShapeStyle {
  const c = AFFILIATION_COLORS[o.affiliation].line
  const base: ShapeStyle = {
    color: c, weight: 3, dashArray: dashFor(o.status), fillColor: c, fillOpacity: 0.06, opacity: 1,
  }
  switch (o.graphic_type) {
    case 'AOI':          return { ...base, weight: 4, fillOpacity: 0 }
    case 'INNER_CORDON': return { ...base, weight: 3, fillOpacity: 0.08 }
    case 'OUTER_CORDON': return { ...base, weight: 2, fillOpacity: 0.03 }
    case 'SECTOR':       return { ...base, weight: 2, fillOpacity: 0.05 }
    case 'NO_GO':        return { ...base, color: AFFILIATION_COLORS.HOSTILE.line, fillColor: AFFILIATION_COLORS.HOSTILE.line, weight: 2, fillOpacity: 0.18 }
    case 'SEARCH_AREA':  return { ...base, weight: 2, fillOpacity: 0.04 }
    case 'SEARCH_CELL':  return o.properties?.cleared
      ? { ...base, color: AFFILIATION_COLORS.NEUTRAL.line, fillColor: AFFILIATION_COLORS.NEUTRAL.line, weight: 1, fillOpacity: 0.25 }
      : { ...base, weight: 1, fillOpacity: 0.05 }
    case 'PHASE_LINE':   return { ...base, weight: 3, fillOpacity: 0 }
    case 'AXIS':         return { ...base, weight: 4, fillOpacity: 0 }
    case 'ROUTE':        return o.properties?.primary === false
      ? { ...base, weight: 3, opacity: 0.85, fillOpacity: 0 }
      : { ...base, weight: 5, fillOpacity: 0 }
  }
  return o.kind === 'line' || o.kind === 'freehand' || o.kind === 'route'
    ? { ...base, fillOpacity: 0 }
    : base
}

/** Graphics offered by the "Tactical graphics" tool, with the drawing kind each uses. */
export const GRAPHICS: { type: string; kind: 'polygon' | 'line' | 'circle'; label: TranslationKey; affiliation: Affiliation }[] = [
  { type: 'AOI',          kind: 'polygon', label: 'ops.graphic.AOI',          affiliation: 'FRIEND' },
  { type: 'SECTOR',       kind: 'polygon', label: 'ops.graphic.SECTOR',       affiliation: 'FRIEND' },
  { type: 'NO_GO',        kind: 'polygon', label: 'ops.graphic.NO_GO',        affiliation: 'HOSTILE' },
  { type: 'SEARCH_AREA',  kind: 'polygon', label: 'ops.graphic.SEARCH_AREA',  affiliation: 'FRIEND' },
  { type: 'INNER_CORDON', kind: 'circle',  label: 'ops.graphic.INNER_CORDON', affiliation: 'FRIEND' },
  { type: 'OUTER_CORDON', kind: 'circle',  label: 'ops.graphic.OUTER_CORDON', affiliation: 'FRIEND' },
  { type: 'ROUTE',        kind: 'line',    label: 'ops.graphic.ROUTE',        affiliation: 'FRIEND' },
  { type: 'PHASE_LINE',   kind: 'line',    label: 'ops.graphic.PHASE_LINE',   affiliation: 'FRIEND' },
  { type: 'AXIS',         kind: 'line',    label: 'ops.graphic.AXIS',         affiliation: 'FRIEND' },
]

export const ROUTE_PURPOSES = ['APPROACH', 'WITHDRAWAL', 'CONVOY', 'CASEVAC', 'PATROL'] as const

/** Classification banner colours (US/NATO convention). */
export const CLASSIFICATION_COLORS: Record<string, { bg: string; fg: string; label: TranslationKey }> = {
  UNCLASSIFIED: { bg: '#15803d', fg: '#ffffff', label: 'clearance.unclassified' },
  CONFIDENTIAL: { bg: '#1d4ed8', fg: '#ffffff', label: 'clearance.confidential' },
  SECRET:       { bg: '#b91c1c', fg: '#ffffff', label: 'clearance.secret' },
  TOP_SECRET:   { bg: '#c2410c', fg: '#ffffff', label: 'clearance.topSecret' },
}
