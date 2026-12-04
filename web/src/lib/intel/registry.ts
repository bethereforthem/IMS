import type { SupabaseClient } from '@supabase/supabase-js'
import {
  nameKey, nameSimilarity, extractPlates, extractPhones,
  normalizePhone, normalizeEmail, FUZZY_MIN,
} from './identity'
import type { Confidence } from './types'

// ---------------------------------------------------------------------------
// Suspect registry roster
//
// `suspects` is the closest thing the system has to a national person registry:
// every institution's records hang off it, and the patrol/report flow already
// resolves community reports against it. The intelligence layer reuses that
// same registry as its identity spine so a person discovered inside a report
// JSON blob lands on the *same* node as the registry record for that person.
//
// Only the identity columns are cached — never notes, never classified fields —
// so the roster itself carries nothing that needs clearance to hold in memory.
// Content still goes through the per-record access checks in access.ts.
// ---------------------------------------------------------------------------

const TTL_MS = 60_000
const ROSTER_LIMIT = 5000

export interface RosterEntry {
  id: string
  full_name: string
  name_key: string | null
  national_id_hash: string | null
  passport_number: string | null
  ims_reference: string | null
  owning_institution: string | null
  clearance_level: string | null
  status: string | null
  aliases: string[]
  /**
   * Vehicle plates and phone numbers mentioned in `suspects.notes`.
   *
   * There is no vehicle or telephone column on `suspects`, so registry-held
   * vehicles exist only as prose. Extracting them at roster-build time means a
   * plate search hits the registry without a table scan per query. Only the
   * extracted identifiers are kept — the note text itself is not cached, and
   * any node built from them still passes the suspect's own access check.
   */
  plates: string[]
  phones: string[]
  /**
   * The extended civil profile from `person_profiles`, when one exists.
   *
   * Cached with the roster because it is what makes a registry person
   * searchable by telephone, email or address — before it existed those
   * identifiers were only ever reachable through report JSON, so a person the
   * registry knew by name could not be found by their own phone number.
   */
  profile: PersonProfileRow | null
}

export interface PersonProfileRow {
  telephone: string | null
  email: string | null
  alternative_contact: string | null
  residence_province: string | null
  residence_district: string | null
  residence_sector: string | null
  residence_cell: string | null
  residence_village: string | null
  birth_district: string | null
  domicile_district: string | null
  profession: string | null
  education_level: string | null
  marital_status: string | null
  father_name: string | null
  mother_name: string | null
  data_source: string | null
  field_sources: Record<string, string>
}

export interface Roster {
  byId: Map<string, RosterEntry>
  byNameKey: Map<string, RosterEntry[]>
  byNidHash: Map<string, RosterEntry[]>
  byPassport: Map<string, RosterEntry[]>
  byPlate: Map<string, RosterEntry[]>
  byPhone: Map<string, RosterEntry[]>
  byEmail: Map<string, RosterEntry[]>
  all: RosterEntry[]
  /** False when person_profiles has not been created yet. */
  profilesAvailable: boolean
  built_at: number
}

let cache: Roster | null = null
let building: Promise<Roster> | null = null

function pushInto<T>(map: Map<string, T[]>, key: string | null, value: T): void {
  if (!key) return
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function emptyRoster(): Roster {
  return {
    byId: new Map(), byNameKey: new Map(), byNidHash: new Map(),
    byPassport: new Map(), byPlate: new Map(), byPhone: new Map(),
    byEmail: new Map(),
    all: [], profilesAvailable: false, built_at: Date.now(),
  }
}

const PROFILE_COLUMNS =
  'suspect_id, telephone, email, alternative_contact, residence_province, residence_district, ' +
  'residence_sector, residence_cell, residence_village, birth_district, domicile_district, ' +
  'profession, education_level, marital_status, father_name, mother_name, data_source, field_sources'

let profilesMissingWarned = false

/** Load every civil profile, tolerating the table not existing yet. */
async function loadProfiles(
  supabase: SupabaseClient,
): Promise<{ byId: Map<string, PersonProfileRow>; available: boolean }> {
  const byId = new Map<string, PersonProfileRow>()
  const { data, error } = await supabase
    .from('person_profiles')
    .select(PROFILE_COLUMNS)
    .limit(ROSTER_LIMIT)

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      if (!profilesMissingWarned) {
        profilesMissingWarned = true
        console.warn(
          '[intel/registry] person_profiles is missing — telephone, email and address search ' +
          'will not reach registry persons. Apply database/person_profile_migration.sql, then ' +
          'run node scripts/enrich-persons.js'
        )
      }
      return { byId, available: false }
    }
    console.error('[intel/registry] person_profiles', error)
    return { byId, available: false }
  }

  for (const row of data ?? []) {
    // The generated Supabase types cannot narrow a runtime-built select list,
    // so this widens through `unknown` rather than asserting a shape it has
    // not verified.
    const r = row as unknown as Record<string, unknown>
    const s = (k: string) => (r[k] === null || r[k] === undefined ? null : String(r[k]))
    byId.set(String(r.suspect_id), {
      telephone: s('telephone'),
      email: s('email'),
      alternative_contact: s('alternative_contact'),
      residence_province: s('residence_province'),
      residence_district: s('residence_district'),
      residence_sector: s('residence_sector'),
      residence_cell: s('residence_cell'),
      residence_village: s('residence_village'),
      birth_district: s('birth_district'),
      domicile_district: s('domicile_district'),
      profession: s('profession'),
      education_level: s('education_level'),
      marital_status: s('marital_status'),
      father_name: s('father_name'),
      mother_name: s('mother_name'),
      data_source: s('data_source'),
      field_sources: (r.field_sources ?? {}) as Record<string, string>,
    })
  }
  return { byId, available: true }
}

async function build(supabase: SupabaseClient): Promise<Roster> {
  const roster = emptyRoster()

  const { data, error } = await supabase
    .from('suspects')
    .select('id, full_name, national_id_hash, passport_number, ims_reference, owning_institution, clearance_level, status, aliases, notes')
    .limit(ROSTER_LIMIT)

  if (error) {
    console.error('[intel/registry] roster build failed', error)
    return roster
  }

  const { byId: profilesById, available } = await loadProfiles(supabase)
  roster.profilesAvailable = available

  for (const row of data ?? []) {
    const r = row as Record<string, unknown>
    const entry: RosterEntry = {
      id: String(r.id),
      full_name: String(r.full_name ?? '').trim(),
      name_key: nameKey(String(r.full_name ?? '')),
      national_id_hash: r.national_id_hash ? String(r.national_id_hash) : null,
      passport_number: r.passport_number ? String(r.passport_number).toUpperCase() : null,
      ims_reference: r.ims_reference ? String(r.ims_reference) : null,
      owning_institution: r.owning_institution ? String(r.owning_institution) : null,
      clearance_level: r.clearance_level ? String(r.clearance_level) : null,
      status: r.status ? String(r.status) : null,
      aliases: Array.isArray(r.aliases) ? (r.aliases as unknown[]).map(String) : [],
      plates: extractPlates(r.notes ? String(r.notes) : ''),
      phones: extractPhones(r.notes ? String(r.notes) : ''),
      profile: profilesById.get(String(r.id)) ?? null,
    }
    roster.all.push(entry)
    roster.byId.set(entry.id, entry)
    pushInto(roster.byNameKey, entry.name_key, entry)
    pushInto(roster.byNidHash, entry.national_id_hash, entry)
    pushInto(roster.byPassport, entry.passport_number, entry)
    for (const plate of entry.plates) pushInto(roster.byPlate, plate, entry)
    for (const phone of entry.phones) pushInto(roster.byPhone, phone, entry)

    // Contact details from the civil profile, normalised the same way the
    // search engine normalises a typed query so the two always agree.
    if (entry.profile) {
      for (const raw of [entry.profile.telephone, entry.profile.alternative_contact]) {
        const phone = normalizePhone(raw)
        if (phone && !entry.phones.includes(phone)) {
          entry.phones.push(phone)
          pushInto(roster.byPhone, phone, entry)
        }
      }
      const email = normalizeEmail(entry.profile.email)
      if (email) pushInto(roster.byEmail, email, entry)
    }
    // Aliases are a first-class identity signal in this registry — index them
    // as additional name keys so "known as" spellings resolve to the same node.
    for (const alias of entry.aliases) {
      const ak = nameKey(alias)
      if (ak && ak !== entry.name_key) pushInto(roster.byNameKey, ak, entry)
    }
  }

  roster.built_at = Date.now()
  return roster
}

export async function getRoster(supabase: SupabaseClient): Promise<Roster> {
  if (cache && Date.now() - cache.built_at < TTL_MS) return cache
  if (building) return building

  building = build(supabase)
    .then(r => { cache = r; return r })
    .catch(err => {
      console.error('[intel/registry]', err)
      return cache ?? emptyRoster()
    })
    .finally(() => { building = null })

  return building
}

export function invalidateRoster(): void {
  cache = null
}

export interface Resolution {
  entry: RosterEntry
  confidence: Confidence
  basis: string
  score: number
}

/**
 * Resolve a loose identity (a name inside a report, a profile block) onto a
 * registry record.
 *
 * The order is strictly strongest-evidence-first, and it deliberately stops at
 * the first tier that produces a hit:
 *
 *   1. National ID hash  — an exact identifier match. DIRECT.
 *   2. Passport number   — likewise. DIRECT.
 *   3. Exact name key    — same tokens, any order. INFERRED: names repeat.
 *   4. Fuzzy name        — transliteration variants. INFERRED, and only when
 *                          nothing better matched and the score clears
 *                          FUZZY_MIN.
 *
 * A name-only match is never promoted to DIRECT, no matter how distinctive the
 * name looks. That distinction is what keeps the graph honest — spec §3.
 */
export function resolvePerson(
  roster: Roster,
  identity: {
    name?: string | null
    nidHash?: string | null
    passport?: string | null
  },
): Resolution | null {
  if (identity.nidHash) {
    const hits = roster.byNidHash.get(identity.nidHash)
    if (hits?.length) {
      return { entry: hits[0], confidence: 'DIRECT', basis: 'Matching National ID', score: 1 }
    }
  }

  if (identity.passport) {
    const hits = roster.byPassport.get(identity.passport.toUpperCase())
    if (hits?.length) {
      return { entry: hits[0], confidence: 'DIRECT', basis: 'Matching passport number', score: 1 }
    }
  }

  const nk = nameKey(identity.name ?? '')
  if (!nk) return null

  const exact = roster.byNameKey.get(nk)
  if (exact?.length) {
    // A registry record carrying a *different* verified NID is a different
    // person who happens to share a name — the same guard patrol/report uses.
    const compatible = identity.nidHash
      ? exact.filter(e => !e.national_id_hash || e.national_id_hash === identity.nidHash)
      : exact
    if (compatible.length) {
      return {
        entry: compatible[0],
        confidence: 'INFERRED',
        basis: compatible.length > 1
          ? `Name matches ${compatible.length} registry records — same name, identity not confirmed`
          : 'Matching full name (identity not confirmed by ID)',
        score: 0.8,
      }
    }
  }

  let best: Resolution | null = null
  for (const entry of roster.all) {
    if (!entry.name_key) continue
    if (identity.nidHash && entry.national_id_hash && entry.national_id_hash !== identity.nidHash) continue
    const score = nameSimilarity(nk, entry.name_key)
    if (score >= FUZZY_MIN && (!best || score > best.score)) {
      best = {
        entry,
        confidence: 'INFERRED',
        basis: `Similar name spelling (${Math.round(score * 100)}% match) — identity not confirmed`,
        score,
      }
    }
  }
  return best
}
