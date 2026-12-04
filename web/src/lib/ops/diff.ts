// ---------------------------------------------------------------------------
// Compare two versions of a plan: what was added, removed and changed.
// ---------------------------------------------------------------------------
import type { MapObject, Phase } from './types'

export type DiffField =
  | 'label' | 'geometry' | 'radius' | 'affiliation' | 'status' | 'phase' | 'symbol'
  | 'properties' | 'classification' | 'sharing'

export interface PlanDiff {
  added: MapObject[]
  removed: MapObject[]
  changed: { before: MapObject; after: MapObject; fields: DiffField[] }[]
  phasesChanged: boolean
}

/** Key-order-independent equality for the JSON values objects carry. */
export function sameJson(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b)
}

function stable(v: unknown): string {
  if (v === undefined) return 'null'
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  const keys = Object.keys(v as Record<string, unknown>)
    .filter(k => (v as Record<string, unknown>)[k] !== undefined && (v as Record<string, unknown>)[k] !== '')
    .sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
}

export function changedFields(a: MapObject, b: MapObject): DiffField[] {
  const f: DiffField[] = []
  if ((a.label ?? '') !== (b.label ?? '')) f.push('label')
  if (!sameJson(a.geometry, b.geometry)) f.push('geometry')
  if ((a.radius_m ?? null) !== (b.radius_m ?? null)) f.push('radius')
  if (a.affiliation !== b.affiliation) f.push('affiliation')
  if (a.status !== b.status) f.push('status')
  if ((a.phase_id ?? null) !== (b.phase_id ?? null)) f.push('phase')
  if ((a.symbol_code ?? null) !== (b.symbol_code ?? null)) f.push('symbol')
  if (!sameJson(a.properties, b.properties)) f.push('properties')
  if (a.classification !== b.classification) f.push('classification')
  if (!sameJson(a.releasable_to ?? null, b.releasable_to ?? null)) f.push('sharing')
  return f
}

/** Differences going from `from` to `to`. */
export function diffPlans(
  from: { objects: MapObject[]; phases: Phase[] },
  to: { objects: MapObject[]; phases: Phase[] },
): PlanDiff {
  const a = new Map(from.objects.map(o => [o.id, o]))
  const b = new Map(to.objects.map(o => [o.id, o]))
  const added = to.objects.filter(o => !a.has(o.id))
  const removed = from.objects.filter(o => !b.has(o.id))
  const changed: PlanDiff['changed'] = []
  for (const [id, after] of b) {
    const before = a.get(id)
    if (!before) continue
    const fields = changedFields(before, after)
    if (fields.length) changed.push({ before, after, fields })
  }
  const phaseKey = (p: Phase[]) => p.map(x => `${x.ord}:${x.name}`).join('|')
  return { added, removed, changed, phasesChanged: phaseKey(from.phases) !== phaseKey(to.phases) }
}
