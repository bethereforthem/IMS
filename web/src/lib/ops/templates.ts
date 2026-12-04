// ---------------------------------------------------------------------------
// Operation templates: the phases, checklist and quick symbols each kind of
// operation starts with. Templates are a starting point only: everything they
// create can be renamed, removed or added to.
//
// Checklist items that can be checked from the map tick themselves (e.g. "Command
// post placed" is done as soon as a CP is on the plan). The rest (briefing held,
// warrant checked) are ticked by hand and stored on the operation.
// ---------------------------------------------------------------------------
import type { TranslationKey } from '@/lib/i18n'
import type { MapObject, OpType, RoutePurpose, ChecklistEntry } from './types'

export type CheckRule =
  | { symbol: string[] }
  | { graphic: string[] }
  | { route: RoutePurpose; primary?: boolean }
  | { assigned: true }
  | null

export interface CheckItemDef { key: string; rule: CheckRule }

export interface Template {
  type: OpType
  phases: TranslationKey[]
  checklist: CheckItemDef[]
  /** Symbols on the quick strip: one click to pick, one click to place. */
  palette: string[]
  cordon?: { inner: number; outer: number }
}

const C = {
  AOI:            { key: 'AOI',            rule: { graphic: ['AOI'] } },
  CP:             { key: 'CP',             rule: { symbol: ['CP', 'TAC_CP'] } },
  RVP:            { key: 'RVP',            rule: { symbol: ['RVP'] } },
  OBJECTIVE:      { key: 'OBJECTIVE',      rule: { symbol: ['OBJECTIVE'] } },
  INNER_CORDON:   { key: 'INNER_CORDON',   rule: { graphic: ['INNER_CORDON'] } },
  OUTER_CORDON:   { key: 'OUTER_CORDON',   rule: { graphic: ['OUTER_CORDON'] } },
  ENTRY_POINT:    { key: 'ENTRY_POINT',    rule: { symbol: ['ENTRY_POINT'] } },
  HOLDING:        { key: 'HOLDING',        rule: { symbol: ['HOLDING_AREA'] } },
  CHECKPOINTS:    { key: 'CHECKPOINTS',    rule: { symbol: ['CHECKPOINT', 'ROADBLOCK'] } },
  OP:             { key: 'OP',             rule: { symbol: ['OP'] } },
  CCP:            { key: 'CCP',            rule: { symbol: ['CCP'] } },
  SECTORS:        { key: 'SECTORS',        rule: { graphic: ['SECTOR'] } },
  SEARCH_AREA:    { key: 'SEARCH_AREA',    rule: { graphic: ['SEARCH_AREA'] } },
  SEARCH_GRID:    { key: 'SEARCH_GRID',    rule: { graphic: ['SEARCH_CELL'] } },
  LKP:            { key: 'LKP',            rule: { symbol: ['SUSPECT_LKP'] } },
  PATROL_POINTS:  { key: 'PATROL_POINTS',  rule: { symbol: ['PATROL_START'] } },
  APPROACH_ROUTE: { key: 'APPROACH_ROUTE', rule: { route: 'APPROACH' } },
  WITHDRAWAL_ROUTE: { key: 'WITHDRAWAL_ROUTE', rule: { route: 'WITHDRAWAL' } },
  PATROL_ROUTE:   { key: 'PATROL_ROUTE',   rule: { route: 'PATROL' } },
  CASEVAC_ROUTE:  { key: 'CASEVAC_ROUTE',  rule: { route: 'CASEVAC' } },
  PRIMARY_ROUTE:  { key: 'PRIMARY_ROUTE',  rule: { route: 'CONVOY', primary: true } },
  ALTERNATE_ROUTE:{ key: 'ALTERNATE_ROUTE', rule: { route: 'CONVOY', primary: false } },
  UNITS_ASSIGNED: { key: 'UNITS_ASSIGNED', rule: { assigned: true } },
  WARRANT:        { key: 'WARRANT',        rule: null },
  BRIEFED:        { key: 'BRIEFED',        rule: null },
} satisfies Record<string, CheckItemDef>

export const TEMPLATES: Record<OpType, Template> = {
  CORDON_SEARCH: {
    type: 'CORDON_SEARCH',
    phases: ['ops.tplphase.moveToRv', 'ops.tplphase.cordon', 'ops.tplphase.search', 'ops.tplphase.withdrawal'],
    checklist: [C.AOI, C.CP, C.RVP, C.OBJECTIVE, C.INNER_CORDON, C.OUTER_CORDON, C.APPROACH_ROUTE,
      C.WITHDRAWAL_ROUTE, C.HOLDING, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['CP', 'RVP', 'OBJECTIVE', 'CHECKPOINT', 'OP', 'ENTRY_POINT', 'HOLDING_AREA', 'UNIT'],
    cordon: { inner: 100, outer: 300 },
  },
  CHECKPOINT: {
    type: 'CHECKPOINT',
    phases: ['ops.tplphase.deploy', 'ops.tplphase.operateCheckpoints', 'ops.tplphase.standDown'],
    checklist: [C.AOI, C.CP, C.CHECKPOINTS, C.OP, C.CCP, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['CHECKPOINT', 'ROADBLOCK', 'CP', 'OP', 'CCP', 'VEHICLE_OI', 'UNIT'],
  },
  ARREST_RAID: {
    type: 'ARREST_RAID',
    phases: ['ops.tplphase.moveToRv', 'ops.tplphase.approach', 'ops.tplphase.entryArrest',
      'ops.tplphase.searchEvidence', 'ops.tplphase.withdrawal'],
    checklist: [C.WARRANT, C.CP, C.RVP, C.OBJECTIVE, C.ENTRY_POINT, C.INNER_CORDON, C.APPROACH_ROUTE,
      C.WITHDRAWAL_ROUTE, C.HOLDING, C.CCP, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['OBJECTIVE', 'ENTRY_POINT', 'RVP', 'CP', 'HOLDING_AREA', 'CCP', 'EVIDENCE', 'UNIT'],
    cordon: { inner: 50, outer: 200 },
  },
  VIP_ESCORT: {
    type: 'VIP_ESCORT',
    phases: ['ops.tplphase.assemble', 'ops.tplphase.movement', 'ops.tplphase.arrival'],
    checklist: [C.PRIMARY_ROUTE, C.ALTERNATE_ROUTE, C.CP, C.OP, C.CCP, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['CP', 'OP', 'CHECKPOINT', 'ROADBLOCK', 'CCP', 'LZ', 'UNIT'],
  },
  EVENT_SECURITY: {
    type: 'EVENT_SECURITY',
    phases: ['ops.tplphase.setUp', 'ops.tplphase.event', 'ops.tplphase.dispersal'],
    checklist: [C.AOI, C.CP, C.SECTORS, C.CHECKPOINTS, C.CCP, C.CASEVAC_ROUTE, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['CP', 'CHECKPOINT', 'OP', 'CCP', 'ASSEMBLY', 'CAMERA', 'UNIT'],
  },
  BORDER_PATROL: {
    type: 'BORDER_PATROL',
    phases: ['ops.tplphase.deploy', 'ops.tplphase.patrol', 'ops.tplphase.return'],
    checklist: [C.AOI, C.PATROL_ROUTE, C.PATROL_POINTS, C.OP, C.CP, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['PATROL_START', 'PATROL_END', 'OP', 'CHECKPOINT', 'CAMERA', 'SUSPECT_LKP', 'UNIT'],
  },
  MISSING_PERSON: {
    type: 'MISSING_PERSON',
    phases: ['ops.tplphase.initialResponse', 'ops.tplphase.areaSearch', 'ops.tplphase.extendedSearch'],
    checklist: [C.LKP, C.CP, C.SEARCH_AREA, C.SEARCH_GRID, C.CHECKPOINTS, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['SUSPECT_LKP', 'CP', 'CHECKPOINT', 'OP', 'VEHICLE_OI', 'UNIT'],
  },
  PRISONER_TRANSFER: {
    type: 'PRISONER_TRANSFER',
    phases: ['ops.tplphase.prepare', 'ops.tplphase.transfer', 'ops.tplphase.handOver'],
    checklist: [C.PRIMARY_ROUTE, C.ALTERNATE_ROUTE, C.HOLDING, C.CP, C.CCP, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['HOLDING_AREA', 'CP', 'CHECKPOINT', 'CCP', 'RVP', 'UNIT'],
  },
  CUSTOM: {
    type: 'CUSTOM',
    phases: ['ops.tplphase.phase1'],
    checklist: [C.AOI, C.CP, C.UNITS_ASSIGNED, C.BRIEFED],
    palette: ['CP', 'RVP', 'OBJECTIVE', 'CHECKPOINT', 'OP', 'UNIT'],
  },
}

/** The order templates are offered on the "new operation" screen. */
export const TEMPLATE_ORDER: OpType[] = [
  'CORDON_SEARCH', 'CHECKPOINT', 'ARREST_RAID', 'VIP_ESCORT', 'EVENT_SECURITY',
  'BORDER_PATROL', 'MISSING_PERSON', 'PRISONER_TRANSFER', 'CUSTOM',
]

/** Symbols that are posts someone must man, so "units assigned" can check them. */
const POST_SYMBOLS = new Set(['CP', 'TAC_CP', 'RVP', 'ASSEMBLY', 'CHECKPOINT', 'ROADBLOCK', 'OP',
  'ENTRY_POINT', 'HOLDING_AREA', 'CCP', 'LZ', 'PATROL_START'])
const POST_GRAPHICS = new Set(['INNER_CORDON', 'OUTER_CORDON', 'SECTOR', 'SEARCH_CELL'])

export function isPost(o: Pick<MapObject, 'symbol_code' | 'graphic_type'>): boolean {
  return (!!o.symbol_code && POST_SYMBOLS.has(o.symbol_code)) || (!!o.graphic_type && POST_GRAPHICS.has(o.graphic_type))
}

function hasUnits(o: MapObject): boolean {
  return !!(o.properties?.assigned_units && String(o.properties.assigned_units).trim())
}

export function ruleMet(rule: CheckRule, objects: MapObject[]): boolean {
  if (!rule) return false
  if ('symbol' in rule) return objects.some(o => o.kind === 'symbol' && !!o.symbol_code && rule.symbol.includes(o.symbol_code))
  if ('graphic' in rule) return objects.some(o => !!o.graphic_type && rule.graphic.includes(o.graphic_type))
  if ('route' in rule) {
    return objects.some(o => o.graphic_type === 'ROUTE' && o.properties?.purpose === rule.route
      && (rule.primary === undefined || (o.properties?.primary !== false) === rule.primary))
  }
  if ('assigned' in rule) {
    const posts = objects.filter(isPost)
    return posts.length > 0 && posts.every(hasUnits)
  }
  return false
}

export interface ChecklistRow {
  key: string
  label: TranslationKey
  done: boolean
  /** True when the map decides; false when an officer ticks it. */
  auto: boolean
}

/**
 * The checklist as the planner sees it: template items in template order, auto
 * items computed from the plan, manual items from what was ticked and saved.
 * Keys saved on the operation but unknown to the template are kept, so a
 * template change never loses a tick.
 */
export function evaluateChecklist(type: OpType, objects: MapObject[], saved: ChecklistEntry[]): ChecklistRow[] {
  const tpl = TEMPLATES[type] ?? TEMPLATES.CUSTOM
  const ticked = new Map(saved.map(e => [e.key, e.done]))
  const keys = new Set<string>()
  const rows: ChecklistRow[] = []
  for (const item of tpl.checklist) {
    keys.add(item.key)
    rows.push({
      key: item.key,
      label: `ops.check.${item.key}` as TranslationKey,
      done: item.rule ? ruleMet(item.rule, objects) : !!ticked.get(item.key),
      auto: !!item.rule,
    })
  }
  for (const e of saved) {
    if (!keys.has(e.key)) {
      rows.push({ key: e.key, label: `ops.check.${e.key}` as TranslationKey, done: e.done, auto: false })
    }
  }
  return rows
}
