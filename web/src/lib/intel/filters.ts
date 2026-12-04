import type { SearchFilters, EntityType } from './types'
import { ENTITY_TYPES } from './types'

// ---------------------------------------------------------------------------
// Query-string → SearchFilters (spec §14).
//
// One parser shared by every intel route so a filter means the same thing on
// the search, the graph and the map. Unknown or malformed values are dropped
// rather than passed through — a filter the backend does not understand must
// not silently widen a result set.
// ---------------------------------------------------------------------------

function clean(v: string | null): string | null {
  if (v === null) return null
  const t = v.trim()
  return t.length ? t : null
}

/** Accept YYYY-MM-DD or a full ISO timestamp; reject anything else. */
function cleanDate(v: string | null): string | null {
  const t = clean(v)
  if (!t) return null
  if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(t)) return null
  const d = new Date(t)
  return isNaN(d.getTime()) ? null : t.slice(0, 10)
}

export function parseFilters(params: URLSearchParams): SearchFilters {
  const types = clean(params.get('entity_types'))
  const parsedTypes = types
    ? types.split(',').map(s => s.trim()).filter((s): s is EntityType => ENTITY_TYPES.includes(s as EntityType))
    : null

  const filters: SearchFilters = {
    institution: clean(params.get('institution')),
    case_status: clean(params.get('case_status')),
    crime_type: clean(params.get('crime_type')),
    person_role: clean(params.get('person_role')),
    date_from: cleanDate(params.get('date_from')),
    date_to: cleanDate(params.get('date_to')),
    province: clean(params.get('province')),
    district: clean(params.get('district')),
    sector: clean(params.get('sector')),
    cell: clean(params.get('cell')),
    village: clean(params.get('village')),
    entity_types: parsedTypes?.length ? parsedTypes : null,
    record_type: clean(params.get('record_type')),
  }

  // Strip the nulls so the value that reaches the activity log and the client
  // reflects only what the investigator actually chose.
  return Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== null && v !== undefined)
  ) as SearchFilters
}

/** Bounded integer query param. */
export function intParam(params: URLSearchParams, name: string, fallback: number, min: number, max: number): number {
  const raw = params.get(name)
  if (raw === null || raw.trim() === '') return fallback
  const n = parseInt(raw, 10)
  if (isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}
