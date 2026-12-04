import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  ReportData, PersonEntry, CrimeInfo, ExhibitEntry, InvestigatorEntry, DocEntry,
} from '@/lib/report-pdf'
import {
  normalizePhone, normalizeEmail, normalizeNid, hashNid, nameKey,
  extractPlates, extractPhones, normalizePlate, locationKey,
} from './identity'

// ---------------------------------------------------------------------------
// Source index — an inverted index over the records that keep their richest
// intelligence inside JSON blobs rather than in columns.
//
// Two tables hold almost every telephone number, email address, home address
// and vehicle in the system, and neither exposes them as queryable columns:
//
//   investigation_reports.report_data  — victims / suspects / witnesses with
//                                        full civil profiles, crime scene GPS,
//                                        exhibits, investigators, documents
//   intelligence_events.notes          — village-leader `person_profile` blocks
//
// PostgreSQL cannot index into those usefully without either duplicating the
// data into a second store (which spec §19/§21 forbids) or running a full JSONB
// scan on every keystroke. So the index is built in-process, cached with a
// short TTL, and rebuilt on demand. The corpus is small and bounded by the
// LIMITs below; nothing is written back to the database.
// ---------------------------------------------------------------------------

const REPORT_LIMIT = 1000
const EVENT_LIMIT = 4000
const TTL_MS = 60_000

export type PersonRole = 'VICTIM' | 'SUSPECT' | 'WITNESS'

/** One person as recorded inside an investigation report. */
export interface ReportPerson {
  report_id: string
  case_id: string
  case_reference: string | null
  case_title: string | null
  institution: string | null
  classification: string | null
  role: PersonRole
  entry: PersonEntry
  /** Index of the entry inside its array — makes the synthetic key stable. */
  position: number
  recorded_at: string | null
  updated_at: string | null
  report_status: string | null
}

export interface IndexedReport {
  report_id: string
  case_id: string
  case_reference: string | null
  case_title: string | null
  institution: string | null
  classification: string | null
  status: string | null
  recorded_at: string | null
  updated_at: string | null
  crime_info: CrimeInfo | null
  exhibits: ExhibitEntry[]
  investigators: InvestigatorEntry[]
  documents: Record<string, DocEntry>
  crime_summary: string
  charge_summary: string
  investigation_findings: string
  persons: ReportPerson[]
}

/** One village-leader civil profile as recorded on an intelligence event. */
export interface IndexedProfile {
  event_id: string
  suspect_id: string | null
  officer_id: string | null
  institution: string | null
  classification: string | null
  person_name: string
  insecurity_type: string | null
  description: string | null
  profile: Record<string, string>
  lat: number | null
  lng: number | null
  location_description: string | null
  recorded_at: string | null
  source_tag: string | null
}

/** A pointer from an identifier back to the record that mentioned it. */
export interface Posting {
  kind: 'report_person' | 'report' | 'profile' | 'exhibit' | 'investigator'
  /** Report or event id. */
  ref_id: string
  /** Set for report-sourced postings. */
  report?: IndexedReport
  person?: ReportPerson
  profile?: IndexedProfile
  /** Free-text context that produced the match, for the `basis` string. */
  context?: string
}

export interface SourceIndex {
  reports: IndexedReport[]
  profiles: IndexedProfile[]
  byPhone: Map<string, Posting[]>
  byEmail: Map<string, Posting[]>
  byNidHash: Map<string, Posting[]>
  byNameKey: Map<string, Posting[]>
  byPlate: Map<string, Posting[]>
  byLocationKey: Map<string, Posting[]>
  byCaseId: Map<string, IndexedReport>
  bySuspectId: Map<string, IndexedProfile[]>
  built_at: number
}

let cache: SourceIndex | null = null
let building: Promise<SourceIndex> | null = null

function push<K>(map: Map<K, Posting[]>, key: K | null, posting: Posting): void {
  if (key === null || key === undefined) return
  const list = map.get(key)
  if (list) list.push(posting)
  else map.set(key, [posting])
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v)
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : []
}

/**
 * Index every identifier carried by one civil-profile-shaped object.
 * `PersonEntry` (report) and the village-leader `person_profile` differ in a
 * couple of field names, so both spellings are read.
 */
function indexPersonFields(
  idx: SourceIndex,
  fields: Record<string, unknown>,
  posting: Posting,
): void {
  const phone = normalizePhone(str(fields.telephone) || str(fields.phone))
  if (phone) push(idx.byPhone, phone, posting)

  const alt = normalizePhone(str(fields.alt_contact) || str(fields.alternative_contact))
  if (alt && alt !== phone) push(idx.byPhone, alt, posting)

  const email = normalizeEmail(str(fields.email))
  if (email) push(idx.byEmail, email, posting)

  // NIDs inside reports are plaintext; the registry stores only the hash, so
  // index by hash to make the two directly comparable.
  const nid = normalizeNid(str(fields.national_id) || str(fields.national_id_or_passport))
  if (nid) push(idx.byNidHash, hashNid(nid), posting)

  const nk = nameKey(str(fields.full_name))
  if (nk) push(idx.byNameKey, nk, posting)

  // Vehicles only ever appear in prose — sweep the fields that carry it.
  const prose = [fields.properties, fields.profession, fields.residential_address, fields.domicile_address]
    .map(str).filter(Boolean).join(' ; ')
  for (const plate of extractPlates(prose)) push(idx.byPlate, plate, posting)
  for (const p of extractPhones(prose)) if (p !== phone && p !== alt) push(idx.byPhone, p, posting)

  const lk = locationKey({
    province: str(fields.province) || null,
    district: str(fields.district) || null,
    sector: str(fields.sector) || null,
    cell: str(fields.cell) || null,
    village: str(fields.village) || null,
  })
  if (lk) push(idx.byLocationKey, lk, posting)
}

function emptyIndex(): SourceIndex {
  return {
    reports: [], profiles: [],
    byPhone: new Map(), byEmail: new Map(), byNidHash: new Map(),
    byNameKey: new Map(), byPlate: new Map(), byLocationKey: new Map(),
    byCaseId: new Map(), bySuspectId: new Map(),
    built_at: Date.now(),
  }
}

async function build(supabase: SupabaseClient): Promise<SourceIndex> {
  const idx = emptyIndex()

  // ── Investigation reports ────────────────────────────────────────────────
  const { data: reports, error: rErr } = await supabase
    .from('investigation_reports')
    .select('id, case_id, report_data, status, created_at, updated_at, submitted_at, cases(case_reference, title, lead_institution, clearance_level)')
    .order('updated_at', { ascending: false })
    .limit(REPORT_LIMIT)

  if (rErr) console.error('[intel/source-index] reports', rErr)

  for (const row of reports ?? []) {
    const r = row as Record<string, unknown>
    const rd = (r.report_data ?? {}) as Partial<ReportData>
    // Supabase returns an embedded to-one relation as an object, but the
    // generated types widen it to an array — accept both shapes.
    const rawCase = r.cases as Record<string, unknown> | Record<string, unknown>[] | null
    const c = (Array.isArray(rawCase) ? rawCase[0] : rawCase) ?? null

    const report: IndexedReport = {
      report_id: String(r.id),
      case_id: String(r.case_id),
      case_reference: c ? str(c.case_reference) || null : null,
      case_title: c ? str(c.title) || null : null,
      institution: c ? str(c.lead_institution) || null : null,
      classification: c ? str(c.clearance_level) || null : null,
      status: str(r.status) || null,
      recorded_at: str(r.submitted_at) || str(r.created_at) || null,
      updated_at: str(r.updated_at) || null,
      crime_info: (rd.crime_info as CrimeInfo) ?? null,
      exhibits: asArray<ExhibitEntry>(rd.exhibits),
      investigators: asArray<InvestigatorEntry>(rd.investigators),
      documents: (rd.documents as Record<string, DocEntry>) ?? {},
      crime_summary: str(rd.crime_summary),
      charge_summary: str(rd.charge_summary),
      investigation_findings: str(rd.investigation_findings),
      persons: [],
    }

    const roles: [PersonRole, PersonEntry[]][] = [
      ['VICTIM', asArray<PersonEntry>(rd.victims)],
      ['SUSPECT', asArray<PersonEntry>(rd.suspects)],
      ['WITNESS', asArray<PersonEntry>(rd.witnesses)],
    ]
    for (const [role, list] of roles) {
      list.forEach((entry, position) => {
        if (!entry || !str(entry.full_name).trim()) return
        const person: ReportPerson = {
          report_id: report.report_id,
          case_id: report.case_id,
          case_reference: report.case_reference,
          case_title: report.case_title,
          institution: report.institution,
          classification: report.classification,
          role, entry, position,
          recorded_at: report.recorded_at,
          updated_at: report.updated_at,
          report_status: report.status,
        }
        report.persons.push(person)
        indexPersonFields(idx, entry as unknown as Record<string, unknown>, {
          kind: 'report_person', ref_id: report.report_id, report, person,
        })
      })
    }

    // Crime scene location
    if (report.crime_info) {
      const ci = report.crime_info
      const lk = locationKey({
        province: ci.province, district: ci.district,
        sector: ci.sector, cell: ci.cell, village: ci.village,
      })
      if (lk) push(idx.byLocationKey, lk, { kind: 'report', ref_id: report.report_id, report })
    }

    // Exhibits and free-text summaries are the other place vehicles surface.
    const prose = [
      report.crime_summary, report.charge_summary, report.investigation_findings,
      ...report.exhibits.map(e => `${str(e.name)} ${str(e.description)} ${str(e.storage_location)}`),
    ].filter(Boolean).join(' ; ')
    for (const plate of extractPlates(prose)) {
      push(idx.byPlate, plate, { kind: 'report', ref_id: report.report_id, report, context: 'report narrative / exhibits' })
    }

    for (const inv of report.investigators) {
      indexPersonFields(idx, inv as unknown as Record<string, unknown>, {
        kind: 'investigator', ref_id: report.report_id, report,
      })
    }

    idx.reports.push(report)
    idx.byCaseId.set(report.case_id, report)
  }

  // ── Village-leader civil profiles on intelligence events ─────────────────
  const { data: events, error: eErr } = await supabase
    .from('intelligence_events')
    .select('id, suspect_id, officer_id, institution, classification, source_tag, notes, location_lat, location_lng, location_description, event_timestamp')
    .not('notes', 'is', null)
    .order('event_timestamp', { ascending: false })
    .limit(EVENT_LIMIT)

  if (eErr) console.error('[intel/source-index] events', eErr)

  for (const row of events ?? []) {
    const e = row as Record<string, unknown>
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(str(e.notes)) as Record<string, unknown>
    } catch {
      // Most events carry prose notes, not JSON. Those still deserve a vehicle
      // sweep, but they have no structured profile to index.
      const plates = extractPlates(str(e.notes))
      if (plates.length) {
        const stub: IndexedProfile = {
          event_id: String(e.id), suspect_id: e.suspect_id ? String(e.suspect_id) : null,
          officer_id: e.officer_id ? String(e.officer_id) : null,
          institution: str(e.institution) || null,
          classification: str(e.classification) || null,
          person_name: '', insecurity_type: null, description: str(e.notes),
          profile: {},
          lat: e.location_lat === null || e.location_lat === undefined ? null : Number(e.location_lat),
          lng: e.location_lng === null || e.location_lng === undefined ? null : Number(e.location_lng),
          location_description: str(e.location_description) || null,
          recorded_at: str(e.event_timestamp) || null,
          source_tag: str(e.source_tag) || null,
        }
        idx.profiles.push(stub)
        for (const plate of plates) {
          push(idx.byPlate, plate, { kind: 'profile', ref_id: stub.event_id, profile: stub, context: 'event notes' })
        }
      }
      continue
    }

    const pp = (parsed.person_profile ?? {}) as Record<string, unknown>
    const profile: IndexedProfile = {
      event_id: String(e.id),
      suspect_id: e.suspect_id ? String(e.suspect_id) : null,
      officer_id: e.officer_id ? String(e.officer_id) : null,
      institution: str(e.institution) || null,
      classification: str(e.classification) || null,
      person_name: str(parsed.person_name) || str(pp.full_name),
      insecurity_type: str(parsed.insecurity_type) || null,
      description: str(parsed.description) || null,
      profile: Object.fromEntries(Object.entries(pp).map(([k, v]) => [k, str(v)])),
      lat: e.location_lat === null || e.location_lat === undefined ? null : Number(e.location_lat),
      lng: e.location_lng === null || e.location_lng === undefined ? null : Number(e.location_lng),
      location_description: str(e.location_description) || null,
      recorded_at: str(e.event_timestamp) || null,
      source_tag: str(e.source_tag) || null,
    }

    const posting: Posting = { kind: 'profile', ref_id: profile.event_id, profile }
    // The stored NID is masked (••••1234) by design, so it cannot be hashed —
    // indexPersonFields simply finds nothing for it, which is correct.
    indexPersonFields(idx, { ...pp, full_name: profile.person_name }, posting)
    for (const plate of extractPlates(profile.description ?? '')) {
      push(idx.byPlate, plate, { ...posting, context: 'report description' })
    }

    idx.profiles.push(profile)
    if (profile.suspect_id) {
      const list = idx.bySuspectId.get(profile.suspect_id)
      if (list) list.push(profile)
      else idx.bySuspectId.set(profile.suspect_id, [profile])
    }
  }

  idx.built_at = Date.now()
  return idx
}

/**
 * Get the index, rebuilding it when stale.
 *
 * Concurrent callers share one in-flight build rather than each starting their
 * own — without that, a burst of graph requests would each run the full scan.
 */
export async function getSourceIndex(supabase: SupabaseClient): Promise<SourceIndex> {
  if (cache && Date.now() - cache.built_at < TTL_MS) return cache
  if (building) return building

  building = build(supabase)
    .then(idx => { cache = idx; return idx })
    .catch(err => {
      console.error('[intel/source-index] build failed', err)
      // Serve a stale index rather than failing the whole search — a slightly
      // old relationship set beats a 500 in the middle of an investigation.
      if (cache) return cache
      return emptyIndex()
    })
    .finally(() => { building = null })

  return building
}

/** Drop the cache — called after a write that should be visible immediately. */
export function invalidateSourceIndex(): void {
  cache = null
}

/** Look up a plate across the index (normalizing the caller's spelling). */
export function postingsForPlate(idx: SourceIndex, raw: string): Posting[] {
  const plate = normalizePlate(raw)
  return plate ? (idx.byPlate.get(plate) ?? []) : []
}
