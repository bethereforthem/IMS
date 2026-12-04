import type { SupabaseClient } from '@supabase/supabase-js'
import type { GraphNode, GraphEdge, EntityType, Provenance } from './types'

/** Shown where an NID exists but only as a hash — which is always. */
const NID_ON_FILE = '•••••••••••••••• (on file)'

// ---------------------------------------------------------------------------
// Extended person profile (spec §11, §12, §16, §17, §21).
//
// `suspects` holds identity only — name, DOB, sex, nationality, NID hash. The
// civil profile the Investigation Report Form collects (parents, the three
// administrative address chains, contact, profession, education…) lives in
// `person_profiles`, populated by scripts/enrich-persons.js.
//
// Two rules govern everything below:
//
//   • A field that has no value is reported as explicitly unavailable, never
//     omitted. An investigator must be able to tell "we don't hold this" from
//     "the panel forgot to render it".
//   • A field filled with generated test data is ALWAYS marked as such. This
//     system is in testing and carries fabricated values; letting one of them
//     read as an institutional record is the worst failure mode this file has.
// ---------------------------------------------------------------------------

export type FieldSource = 'SOURCE' | 'TEST_DATA' | 'REGISTRY'

export interface ProfileField {
  key: string
  label: string
  value: string | null
  /** Where the value came from. Null when there is no value. */
  source: FieldSource | null
  available: boolean
}

export interface ProfileGroup {
  name: string
  fields: ProfileField[]
  complete: boolean
  filled: number
  total: number
}

export interface ProfileCounts {
  cases: number
  crimes: number
  persons: number
  locations: number
  vehicles: number
  organizations: number
  documents: number
  events: number
  suspect_records: number
  victim_records: number
  witness_records: number
}

export interface PersonProfile {
  groups: ProfileGroup[]
  completeness: { percent: number; filled: number; total: number }
  counts: ProfileCounts
  summary: string
  /** 'SOURCE' | 'MIXED' | 'TEST_DATA' — null when no profile row exists. */
  data_source: string | null
  test_data_fields: number
  source_references: string[]
  /** Set when person_profiles has not been created yet. */
  store_unavailable: boolean
  provenance: Provenance | null
}

// ── Structure, mirroring the Investigation Report Form ──────────────────────

const GROUP_SPEC: { name: string; fields: { key: string; label: string }[] }[] = [
  {
    name: 'Identity',
    fields: [
      { key: 'full_name', label: 'Full Name' },
      { key: 'party_status', label: 'Party Status / Role' },
      { key: 'date_of_birth', label: 'Date of Birth' },
      { key: 'gender', label: 'Sex' },
      { key: 'nationality', label: 'Nationality' },
      { key: 'national_id', label: 'National ID' },
      { key: 'passport_number', label: 'Passport Number' },
    ],
  },
  {
    name: 'Family',
    fields: [
      { key: 'father_name', label: "Father's Name" },
      { key: 'mother_name', label: "Mother's Name" },
      { key: 'spouse_name', label: 'Spouse' },
      { key: 'number_of_children', label: 'Number of Children' },
    ],
  },
  {
    name: 'Birthplace',
    fields: [
      { key: 'birth_country', label: 'Country' },
      { key: 'birth_province', label: 'Province' },
      { key: 'birth_district', label: 'District' },
      { key: 'birth_sector', label: 'Sector' },
      { key: 'birth_cell', label: 'Cell' },
      { key: 'birth_village', label: 'Village' },
    ],
  },
  {
    name: 'Residence',
    fields: [
      { key: 'residence_country', label: 'Country' },
      { key: 'residence_province', label: 'Province' },
      { key: 'residence_district', label: 'District' },
      { key: 'residence_sector', label: 'Sector' },
      { key: 'residence_cell', label: 'Cell' },
      { key: 'residence_village', label: 'Village' },
    ],
  },
  {
    name: 'Domicile',
    fields: [
      { key: 'domicile_country', label: 'Country' },
      { key: 'domicile_province', label: 'Province' },
      { key: 'domicile_district', label: 'District' },
      { key: 'domicile_sector', label: 'Sector' },
      { key: 'domicile_cell', label: 'Cell' },
      { key: 'domicile_village', label: 'Village' },
    ],
  },
  {
    name: 'Contact',
    fields: [
      { key: 'telephone', label: 'Telephone' },
      { key: 'email', label: 'Email' },
      { key: 'alternative_contact', label: 'Alternative Contact' },
    ],
  },
  {
    name: 'Personal',
    fields: [
      { key: 'profession', label: 'Profession' },
      { key: 'education_level', label: 'Education Level' },
      { key: 'marital_status', label: 'Marital Status' },
      { key: 'properties', label: 'Properties' },
      { key: 'health_status', label: 'Health Status' },
    ],
  },
]

/** Registry-held fields, which live on `suspects` rather than the profile. */
const REGISTRY_KEYS = new Set([
  'full_name', 'date_of_birth', 'gender', 'nationality', 'national_id', 'passport_number',
])

let missingTableWarned = false

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const t = String(v).trim()
  return t.length ? t : null
}

/** Load the stored profile row, tolerating the table not existing yet. */
export async function loadProfileRow(
  supabase: SupabaseClient, suspectId: string,
): Promise<{ row: Record<string, unknown> | null; storeUnavailable: boolean }> {
  const { data, error } = await supabase
    .from('person_profiles')
    .select('*')
    .eq('suspect_id', suspectId)
    .maybeSingle()

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      if (!missingTableWarned) {
        missingTableWarned = true
        console.warn(
          '[intel/person-profile] person_profiles is missing — extended civil profiles are ' +
          'unavailable. Apply database/person_profile_migration.sql, then run ' +
          'node scripts/enrich-persons.js'
        )
      }
      return { row: null, storeUnavailable: true }
    }
    console.error('[intel/person-profile]', error)
    return { row: null, storeUnavailable: false }
  }
  return { row: (data as Record<string, unknown>) ?? null, storeUnavailable: false }
}

/**
 * Assemble the full profile for the detail panel.
 *
 * `registry` is the `suspects` row; `profileRow` the `person_profiles` row (or
 * null). `nodes`/`edges` are the person's one-hop neighbourhood, used for the
 * investigation counts and the generated summary — those are derived from real
 * relationships, never invented.
 */
export function buildPersonProfile(opts: {
  registry: Record<string, unknown>
  profileRow: Record<string, unknown> | null
  storeUnavailable: boolean
  nodeId: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  institutions: string[]
}): PersonProfile {
  const { registry, profileRow, storeUnavailable, nodeId, nodes, edges, institutions } = opts
  const fieldSources = (profileRow?.field_sources ?? {}) as Record<string, string>

  const readValue = (key: string): string | null => {
    if (key === 'national_id') {
      // Only the SHA-256 hash is ever stored, system-wide. Report that an NID
      // is on file without reconstructing anything — the plaintext does not
      // exist anywhere to show, by design.
      return registry.national_id_hash ? NID_ON_FILE : null
    }
    if (REGISTRY_KEYS.has(key)) {
      const v = str(registry[key])
      if (key === 'gender' && v) return v === 'M' ? 'Male' : v === 'F' ? 'Female' : v
      if (key === 'nationality' && v) return v === 'RWA' ? 'Rwandan' : v
      return v
    }
    return profileRow ? str(profileRow[key]) : null
  }

  const sourceOf = (key: string, value: string | null): FieldSource | null => {
    if (value === null) return null
    const recorded = fieldSources[key]
    if (recorded === 'TEST_DATA') return 'TEST_DATA'
    if (recorded === 'SOURCE') return 'SOURCE'
    // Anything on the registry that the enrichment did not generate came in
    // through a real operational route (registration, patrol report, import).
    return REGISTRY_KEYS.has(key) ? 'REGISTRY' : 'SOURCE'
  }

  const groups: ProfileGroup[] = GROUP_SPEC.map(spec => {
    const fields: ProfileField[] = spec.fields.map(f => {
      const value = readValue(f.key)
      return {
        key: f.key,
        label: f.label,
        value,
        source: sourceOf(f.key, value),
        available: value !== null,
      }
    })
    const filled = fields.filter(f => f.available).length
    return {
      name: spec.name,
      fields,
      filled,
      total: fields.length,
      complete: filled === fields.length,
    }
  })

  const allFields = groups.flatMap(g => g.fields)
  // Passport and spouse are legitimately absent for most people, so counting
  // them against completeness would cap every profile below 100% forever.
  const scored = allFields.filter(f => f.key !== 'passport_number' && f.key !== 'spouse_name')
  const filled = scored.filter(f => f.available).length

  const counts = countRelations(nodeId, nodes, edges)
  const testDataFields = allFields.filter(f => f.source === 'TEST_DATA').length

  return {
    groups,
    completeness: {
      percent: scored.length === 0 ? 0 : Math.round((filled / scored.length) * 100),
      filled,
      total: scored.length,
    },
    counts,
    summary: buildSummary({ registry, groups, counts, institutions }),
    data_source: str(profileRow?.data_source),
    test_data_fields: testDataFields,
    source_references: Array.isArray(profileRow?.source_references)
      ? (profileRow!.source_references as unknown[]).map(String)
      : [],
    store_unavailable: storeUnavailable,
    provenance: profileRow
      ? {
          source_table: 'person_profiles',
          source_id: String(profileRow.suspect_id ?? ''),
          record_type: 'Civil Profile',
          source_institution: str(registry.owning_institution),
          reference: null,
          recorded_at: str(profileRow.created_at),
          occurred_at: null,
          updated_at: str(profileRow.updated_at),
          classification: str(registry.clearance_level),
        }
      : null,
  }
}

/** Investigation counts, straight from the person's real relationships. */
function countRelations(nodeId: string, nodes: GraphNode[], edges: GraphEdge[]): ProfileCounts {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const seen = new Map<EntityType, Set<string>>()
  let suspectRecords = 0, victimRecords = 0, witnessRecords = 0

  for (const e of edges) {
    if (e.source !== nodeId && e.target !== nodeId) continue
    const otherId = e.source === nodeId ? e.target : e.source
    const other = byId.get(otherId)
    if (!other) continue

    const set = seen.get(other.type) ?? new Set<string>()
    set.add(otherId)
    seen.set(other.type, set)

    if (/SUSPECT/.test(e.type)) suspectRecords++
    else if (/VICTIM/.test(e.type)) victimRecords++
    else if (/WITNESS/.test(e.type)) witnessRecords++
  }

  const n = (t: EntityType) => seen.get(t)?.size ?? 0
  return {
    cases: n('case'),
    crimes: n('crime'),
    persons: n('person'),
    locations: n('location'),
    vehicles: n('vehicle'),
    organizations: n('organization'),
    documents: n('document'),
    events: n('event'),
    suspect_records: suspectRecords,
    victim_records: victimRecords,
    witness_records: witnessRecords,
  }
}

/**
 * One-sentence orientation for the top of the profile (spec §17).
 *
 * Built only from what the records actually say, and worded to stay on the
 * right side of the evidence line: it reports how the person is *recorded*,
 * never what they did. "recorded as a suspect in 3 cases" is a fact about the
 * filing system; "involved in 3 crimes" would be an allegation this system has
 * no business making.
 */
function buildSummary(opts: {
  registry: Record<string, unknown>
  groups: ProfileGroup[]
  counts: ProfileCounts
  institutions: string[]
}): string {
  const { registry, groups, counts, institutions } = opts
  const name = str(registry.full_name) ?? 'This person'
  const find = (key: string) => groups.flatMap(g => g.fields).find(f => f.key === key)

  const nationality = find('nationality')?.value
  const sex = find('gender')?.value
  const residence = find('residence_district')?.value
  const profession = find('profession')?.value

  const parts: string[] = []

  const descriptor = [
    nationality ? `${nationality} national` : null,
    sex ? sex.toLowerCase() : null,
  ].filter(Boolean).join(', ')
  parts.push(descriptor ? `${name} is a ${descriptor} recorded in the system.` : `${name} is recorded in the system.`)

  if (counts.cases > 0) {
    const roles: string[] = []
    if (counts.suspect_records) roles.push('suspect')
    if (counts.victim_records) roles.push('victim')
    if (counts.witness_records) roles.push('witness')
    parts.push(roles.length
      ? `They appear in ${counts.cases} case file${counts.cases === 1 ? '' : 's'} as ${roles.join(', ')}.`
      : `They appear in ${counts.cases} case file${counts.cases === 1 ? '' : 's'}.`)
  } else {
    parts.push('No case file currently links to them.')
  }

  const links: string[] = []
  if (counts.persons) links.push(`${counts.persons} other ${counts.persons === 1 ? 'person' : 'people'}`)
  if (counts.locations) links.push(`${counts.locations} location${counts.locations === 1 ? '' : 's'}`)
  if (counts.vehicles) links.push(`${counts.vehicles} vehicle${counts.vehicles === 1 ? '' : 's'}`)
  if (links.length) parts.push(`Records connect them to ${links.join(', ')}.`)

  if (residence) parts.push(`Recorded residence is in ${residence}.`)
  if (profession) parts.push(`Recorded occupation: ${profession}.`)

  if (institutions.length > 1) {
    parts.push(`Their records originate from ${institutions.length} institutions (${institutions.join(', ')}).`)
  } else if (institutions.length === 1) {
    parts.push(`Their records originate from ${institutions[0]}.`)
  }

  return parts.join(' ')
}

export const NOT_AVAILABLE = 'Not Available'
