import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  GraphNode, GraphEdge, GeoPoint, GeoKind, TimelineEvent, TimelineKind,
  EntityType, Confidence, Provenance, IntelGraph, SearchFilters,
} from './types'
import { nodeId, edgeId, parseNodeId } from './types'
import {
  normalizePhone, normalizeEmail, normalizeNid, hashNid, maskNid, formatPhone,
  normalizePassport, normalizePlate, extractPlates, extractPhones,
  nameKey, locationKey, placeKey, geoKey,
} from './identity'
import { getSourceIndex, type SourceIndex, type IndexedReport, type ReportPerson, type IndexedProfile } from './source-index'
import { getRoster, resolvePerson, type Roster, type RosterEntry } from './registry'
import { buildAccess, canRead, redactNode, type IntelAccess } from './access'
import type { AuthPayload } from '@/lib/rbac'

// ---------------------------------------------------------------------------
// The intelligence graph builder.
//
// Nothing here is precomputed or stored. A graph is expanded outward from one
// subject node by breadth-first traversal: each hop reads the operational rows
// that touch the current node, turns them into nodes/edges/geo/timeline entries,
// and queues whatever new entities it discovered for the next hop. Traversal is
// bounded by depth and by hard node/edge caps so a hub entity (a busy police
// station, a shared phone) can never pull the whole database into one response.
//
// Two rules run through every expander:
//   • every node and edge carries a Provenance back to the exact source row
//   • a link the data merely *implies* is emitted as INFERRED, never DIRECT
// ---------------------------------------------------------------------------

export interface BuildOptions {
  /** Hops from the subject. 1 = direct links only. */
  depth?: number
  maxNodes?: number
  maxEdges?: number
  filters?: SearchFilters
  /** Skip correlation detection (used by the lightweight map/timeline routes). */
  skipCorrelations?: boolean
}

const DEFAULT_DEPTH = 2
const MAX_DEPTH = 4
const DEFAULT_MAX_NODES = 400
const DEFAULT_MAX_EDGES = 1200
/** Per-expander row cap — keeps one hub entity from dominating the budget. */
const FANOUT = 60

export interface IntelContext {
  supabase: SupabaseClient
  access: IntelAccess
  index: SourceIndex
  roster: Roster
  filters: SearchFilters
}

export async function createContext(
  supabase: SupabaseClient,
  user: AuthPayload,
  filters: SearchFilters = {},
): Promise<IntelContext> {
  const [index, roster] = await Promise.all([
    getSourceIndex(supabase),
    getRoster(supabase),
  ])
  return { supabase, access: buildAccess(user), index, roster, filters }
}

// ---------------------------------------------------------------------------
// Accumulator
// ---------------------------------------------------------------------------

export class GraphAccumulator {
  nodes = new Map<string, GraphNode>()
  edges = new Map<string, GraphEdge>()
  geo = new Map<string, GeoPoint>()
  timeline = new Map<string, TimelineEvent>()
  /** Nodes whose content was withheld, by node id. */
  restricted = new Set<string>()
  truncated = false

  constructor(
    private maxNodes = DEFAULT_MAX_NODES,
    private maxEdges = DEFAULT_MAX_EDGES,
  ) {}

  get full(): boolean {
    return this.nodes.size >= this.maxNodes || this.edges.size >= this.maxEdges
  }

  /**
   * Insert or merge a node.
   *
   * Merging matters: the same person is reached from a case, a phone and a
   * custody record, and each pass knows different things. Properties fill in
   * blanks without overwriting, provenance accumulates, and the seen-window
   * widens.
   */
  upsert(node: GraphNode): GraphNode {
    const existing = this.nodes.get(node.id)
    if (!existing) {
      if (this.nodes.size >= this.maxNodes) { this.truncated = true; return node }
      this.nodes.set(node.id, node)
      return node
    }

    // A restricted stub never overwrites content the caller is allowed to see,
    // and content never overwrites a stub — whichever arrived restricted wins,
    // because the restriction came from a real access decision.
    if (node.restricted && !existing.restricted) {
      existing.restricted = true
      existing.restricted_reason = node.restricted_reason
      existing.properties = {}
      existing.label = node.label
      existing.sublabel = node.sublabel
    }

    if (!existing.restricted) {
      if ((!existing.sublabel || existing.sublabel === '') && node.sublabel) existing.sublabel = node.sublabel
      for (const [k, v] of Object.entries(node.properties)) {
        if (v !== null && v !== '' && (existing.properties[k] === undefined || existing.properties[k] === null || existing.properties[k] === '')) {
          existing.properties[k] = v
        }
      }
    }

    for (const inst of node.institutions) {
      if (!existing.institutions.includes(inst)) existing.institutions.push(inst)
    }
    for (const p of node.provenance) {
      const dup = existing.provenance.some(
        q => q.source_table === p.source_table && q.source_id === p.source_id && q.record_type === p.record_type
      )
      if (!dup) existing.provenance.push(p)
    }
    existing.first_seen = minDate(existing.first_seen, node.first_seen)
    existing.last_seen = maxDate(existing.last_seen, node.last_seen)
    if (node.degree !== undefined) {
      existing.degree = existing.degree === undefined ? node.degree : Math.min(existing.degree, node.degree)
    }
    if (node.classification && rankOf(node.classification) > rankOf(existing.classification)) {
      existing.classification = node.classification
    }
    return existing
  }

  link(edge: GraphEdge): void {
    if (edge.source === edge.target) return
    // Both endpoints must exist — an edge to a node that was dropped by the cap
    // would render as a dangling line.
    if (!this.nodes.has(edge.source) || !this.nodes.has(edge.target)) return
    if (this.edges.has(edge.id)) {
      // Keep the strongest claim if the same pair is reached twice.
      const prev = this.edges.get(edge.id)!
      if (prev.confidence === 'INFERRED' && edge.confidence === 'DIRECT') this.edges.set(edge.id, edge)
      return
    }
    if (this.edges.size >= this.maxEdges) { this.truncated = true; return }
    this.edges.set(edge.id, edge)
  }

  addGeo(point: GeoPoint): void {
    if (!this.geo.has(point.id)) this.geo.set(point.id, point)
  }

  addTimeline(event: TimelineEvent): void {
    if (!this.timeline.has(event.id)) this.timeline.set(event.id, event)
  }

  markRestricted(id: string): void {
    this.restricted.add(id)
  }
}

const CLEARANCE_ORDER = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']
function rankOf(c?: string | null): number {
  return c ? CLEARANCE_ORDER.indexOf(c) : -1
}

function minDate(a?: string | null, b?: string | null): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return a < b ? a : b
}
function maxDate(a?: string | null, b?: string | null): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return a > b ? a : b
}

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v)
}

/** ISO-ify a loose date string; returns null when it cannot be trusted. */
function isoDate(v: unknown): string | null {
  const s = str(v).trim()
  if (!s) return null
  const d = new Date(s)
  if (isNaN(d.getTime())) return null
  // Guard against obviously bogus parses from free-text fields.
  const year = d.getUTCFullYear()
  if (year < 1900 || year > 2200) return null
  return d.toISOString()
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return isNaN(n) ? null : n
}

// ---------------------------------------------------------------------------
// Node factories
// ---------------------------------------------------------------------------

function mkNode(
  type: EntityType,
  key: string,
  label: string,
  opts: Partial<Omit<GraphNode, 'id' | 'type' | 'label'>> = {},
): GraphNode {
  return {
    id: nodeId(type, key),
    type,
    label,
    sublabel: opts.sublabel ?? null,
    institutions: opts.institutions ?? [],
    classification: opts.classification ?? null,
    properties: opts.properties ?? {},
    provenance: opts.provenance ?? [],
    restricted: opts.restricted,
    restricted_reason: opts.restricted_reason ?? null,
    first_seen: opts.first_seen ?? null,
    last_seen: opts.last_seen ?? null,
    degree: opts.degree,
  }
}

function mkEdge(
  source: string,
  target: string,
  type: string,
  label: string,
  confidence: Confidence,
  basis: string,
  provenance: Provenance,
  occurred_at?: string | null,
): GraphEdge {
  return {
    id: edgeId(source, target, type),
    source, target, type, label, confidence, basis, provenance,
    occurred_at: occurred_at ?? null,
  }
}

function prov(
  source_table: string,
  source_id: string,
  record_type: string,
  extra: Partial<Provenance> = {},
): Provenance {
  return {
    source_table,
    source_id,
    record_type,
    source_institution: extra.source_institution ?? null,
    reference: extra.reference ?? null,
    recorded_at: extra.recorded_at ?? null,
    occurred_at: extra.occurred_at ?? null,
    updated_at: extra.updated_at ?? null,
    classification: extra.classification ?? null,
  }
}

// ── Identifier nodes ───────────────────────────────────────────────────────

function phoneNode(normalized: string, p: Provenance, degree: number): GraphNode {
  return mkNode('phone', normalized, formatPhone(normalized), {
    sublabel: 'Telephone number',
    properties: { number: formatPhone(normalized), normalized },
    provenance: [p],
    institutions: p.source_institution ? [p.source_institution] : [],
    degree,
  })
}

function emailNode(email: string, p: Provenance, degree: number): GraphNode {
  return mkNode('email', email, email, {
    sublabel: 'Email address',
    properties: { address: email },
    provenance: [p],
    institutions: p.source_institution ? [p.source_institution] : [],
    degree,
  })
}

function nidNode(hash: string, masked: string | null, p: Provenance, degree: number): GraphNode {
  return mkNode('nid', hash, masked ?? 'National ID (on file)', {
    sublabel: 'National identity number',
    // The plaintext NID is never emitted — only the mask and the hash the
    // registry already stores, matching the system-wide convention.
    properties: { masked: masked ?? 'Not disclosed', hash_prefix: hash.slice(0, 12) },
    provenance: [p],
    institutions: p.source_institution ? [p.source_institution] : [],
    degree,
  })
}

function vehicleNode(plate: string, p: Provenance, degree: number, owner?: string | null): GraphNode {
  return mkNode('vehicle', plate, plate, {
    sublabel: 'Vehicle registration',
    properties: { registration: plate, owner: owner ?? null },
    provenance: [p],
    institutions: p.source_institution ? [p.source_institution] : [],
    degree,
  })
}

function orgNode(key: string, label: string, kind: string, p: Provenance, degree: number): GraphNode {
  return mkNode('organization', key, label, {
    sublabel: kind,
    properties: { name: label, kind },
    provenance: [p],
    institutions: p.source_institution ? [p.source_institution] : [],
    degree,
  })
}

interface LocationParts {
  province?: string | null
  district?: string | null
  sector?: string | null
  cell?: string | null
  village?: string | null
  lat?: number | null
  lng?: number | null
  freeText?: string | null
}

/**
 * Build a location node from whatever geography a record carries.
 *
 * Preference order is administrative chain → GPS → free text, because the
 * administrative chain is the only form that is comparable across institutions.
 * Returns null when the record has no usable geography at all.
 */
function locationNode(parts: LocationParts, p: Provenance, degree: number): GraphNode | null {
  const adminKey = locationKey(parts)
  const gKey = parts.lat !== null && parts.lat !== undefined && parts.lng !== null && parts.lng !== undefined
    ? geoKey(parts.lat, parts.lng)
    : null
  const textKey = placeKey(parts.freeText)

  const key = adminKey ?? (gKey ? `geo:${gKey}` : textKey ? `place:${textKey}` : null)
  if (!key) return null

  const label = adminKey
    ? [parts.village, parts.cell, parts.sector, parts.district, parts.province].filter(Boolean).join(', ')
    : (parts.freeText?.trim() || (gKey ? `${parts.lat?.toFixed(4)}, ${parts.lng?.toFixed(4)}` : key))

  return mkNode('location', key, label || key, {
    sublabel: adminKey ? 'Administrative location' : gKey ? 'GPS coordinate' : 'Recorded place',
    properties: {
      province: parts.province ?? null,
      district: parts.district ?? null,
      sector: parts.sector ?? null,
      cell: parts.cell ?? null,
      village: parts.village ?? null,
      latitude: parts.lat ?? null,
      longitude: parts.lng ?? null,
      description: parts.freeText ?? null,
    },
    provenance: [p],
    institutions: p.source_institution ? [p.source_institution] : [],
    degree,
  })
}

function geoPoint(
  node: GraphNode,
  parts: LocationParts,
  kind: GeoKind,
  label: string,
  p: Provenance,
  subjectNodeId?: string | null,
  occurred_at?: string | null,
): GeoPoint | null {
  const lat = parts.lat, lng = parts.lng
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null
  if (!isFinite(lat) || !isFinite(lng)) return null
  // Rwanda sits well inside these bounds; anything outside is a data-entry
  // artefact (0,0 placeholders, swapped lat/lng) and would drag the map away.
  if (lat < -35 || lat > 40 || lng < -20 || lng > 55) return null
  return {
    id: `${node.id}@${geoKey(lat, lng)}:${kind}`,
    node_id: node.id,
    subject_node_id: subjectNodeId ?? null,
    lat, lng, label, kind,
    province: parts.province ?? null,
    district: parts.district ?? null,
    sector: parts.sector ?? null,
    cell: parts.cell ?? null,
    village: parts.village ?? null,
    occurred_at: occurred_at ?? null,
    institution: p.source_institution ?? null,
    provenance: p,
  }
}

function timelineEvent(
  id: string,
  node: GraphNode,
  at: string,
  title: string,
  kind: TimelineKind,
  p: Provenance,
  confidence: Confidence = 'DIRECT',
  extra: { detail?: string | null; location?: string | null; geo_id?: string | null } = {},
): TimelineEvent {
  return {
    id,
    node_id: node.id,
    at,
    title,
    detail: extra.detail ?? null,
    kind,
    institution: p.source_institution ?? null,
    location: extra.location ?? null,
    geo_id: extra.geo_id ?? null,
    provenance: p,
    confidence,
  }
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** Does a record pass the caller's active filters? Absent data never fails. */
function passesFilters(
  f: SearchFilters,
  rec: {
    institution?: string | null
    date?: string | null
    crime_type?: string | null
    case_status?: string | null
    province?: string | null
    district?: string | null
    sector?: string | null
    cell?: string | null
    village?: string | null
  },
): boolean {
  if (f.institution && rec.institution && rec.institution !== f.institution) return false
  if (f.case_status && rec.case_status && rec.case_status !== f.case_status) return false
  if (f.crime_type && rec.crime_type && rec.crime_type !== f.crime_type) return false
  if (f.date_from && rec.date && rec.date < f.date_from) return false
  if (f.date_to && rec.date && rec.date > f.date_to) return false
  const geoPairs: [string | null | undefined, string | null | undefined][] = [
    [f.province, rec.province], [f.district, rec.district], [f.sector, rec.sector],
    [f.cell, rec.cell], [f.village, rec.village],
  ]
  for (const [want, got] of geoPairs) {
    if (want && got && got.toUpperCase() !== want.toUpperCase()) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Expanders — each returns the node ids it discovered, for the next BFS hop
// ---------------------------------------------------------------------------

type Expander = (
  ctx: IntelContext,
  acc: GraphAccumulator,
  key: string,
  degree: number,
) => Promise<string[]>

const PERSON_PROFILE_LABELS: [string, string][] = [
  ['father_name', 'Father'], ['mother_name', 'Mother'], ['date_of_birth', 'Date of Birth'],
  ['sex', 'Sex'], ['place_of_birth', 'Place of Birth'], ['nationality', 'Nationality'],
  ['marital_status', 'Marital Status'], ['profession', 'Profession'],
  ['education_level', 'Education'], ['health_status', 'Health'],
  ['number_of_children', 'Children'], ['num_children', 'Children'],
  ['party_status', 'Party Status'], ['properties', 'Properties'],
  ['residential_address', 'Residential Address'], ['domicile_address', 'Domicile Address'],
]

// ── person ─────────────────────────────────────────────────────────────────

const expandPerson: Expander = async (ctx, acc, key, degree) => {
  // Report-only persons (no registry record) use an `rp:` synthetic key.
  if (key.startsWith('rp:')) return expandReportOnlyPerson(ctx, acc, key, degree)

  const { supabase, access } = ctx
  const found: string[] = []

  const { data: row, error } = await supabase
    .from('suspects')
    .select('id, ims_reference, status, clearance_level, full_name, aliases, date_of_birth, gender, nationality, national_id_hash, passport_number, height_cm, distinguishing_marks, physical_description, owning_institution, interpol_file_no, interpol_notice, threat_level, known_associates, notes, created_at, updated_at')
    .eq('id', key)
    .maybeSingle()

  if (error || !row) return found
  const s = row as Record<string, unknown>

  const p = prov('suspects', key, 'Suspect Registry Record', {
    source_institution: str(s.owning_institution) || null,
    reference: str(s.ims_reference) || null,
    recorded_at: isoDate(s.created_at),
    updated_at: isoDate(s.updated_at),
    classification: str(s.clearance_level) || null,
  })

  const decision = canRead(access, 'suspect', {
    classification: str(s.clearance_level) || null,
    institution: str(s.owning_institution) || null,
  })

  const base = mkNode('person', key, str(s.full_name) || 'Unnamed person', {
    sublabel: str(s.ims_reference) || null,
    institutions: str(s.owning_institution) ? [str(s.owning_institution)] : [],
    classification: str(s.clearance_level) || null,
    provenance: [p],
    first_seen: isoDate(s.created_at),
    last_seen: isoDate(s.updated_at),
    degree,
    properties: {
      full_name: str(s.full_name) || null,
      ims_reference: str(s.ims_reference) || null,
      status: str(s.status) || null,
      date_of_birth: str(s.date_of_birth) || null,
      sex: str(s.gender) || null,
      nationality: str(s.nationality) || null,
      threat_level: num(s.threat_level),
      aliases: Array.isArray(s.aliases) ? (s.aliases as unknown[]).map(String).join(', ') : null,
      known_associates: Array.isArray(s.known_associates) ? (s.known_associates as unknown[]).map(String).join(', ') : null,
      interpol_notice: str(s.interpol_notice) || null,
      interpol_file_no: str(s.interpol_file_no) || null,
      height_cm: num(s.height_cm),
      distinguishing_marks: str(s.distinguishing_marks) || null,
      physical_description: str(s.physical_description) || null,
      owning_institution: str(s.owning_institution) || null,
      clearance_level: str(s.clearance_level) || null,
    },
  })

  if (!decision.allowed) {
    acc.upsert(redactNode(base, decision.reason))
    acc.markRestricted(base.id)
    // A restricted subject still contributes nothing further — expanding it
    // would leak through its neighbours.
    return found
  }

  const node = acc.upsert(base)

  if (isoDate(s.created_at)) {
    acc.addTimeline(timelineEvent(
      `tl:suspect:${key}:created`, node, isoDate(s.created_at)!,
      'Registered in the suspect registry', 'REGISTRATION', p, 'DIRECT',
      { detail: `${str(s.ims_reference)} · recorded by ${str(s.owning_institution) || 'unknown institution'}` },
    ))
  }

  // Identifiers held directly on the registry record
  if (s.national_id_hash) {
    const n = acc.upsert(nidNode(str(s.national_id_hash), null, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'HAS_NATIONAL_ID', 'national ID', 'DIRECT',
      'National ID recorded on the suspect registry record', p))
    found.push(n.id)
  }
  if (s.passport_number) {
    const pp = normalizePassport(str(s.passport_number))
    if (pp) {
      const n = acc.upsert(mkNode('nid', `passport:${pp}`, pp, {
        sublabel: 'Passport number', properties: { passport: pp },
        provenance: [p], degree: degree + 1,
      }))
      acc.link(mkEdge(node.id, n.id, 'HAS_PASSPORT', 'passport', 'DIRECT',
        'Passport number recorded on the suspect registry record', p))
      found.push(n.id)
    }
  }
  if (s.owning_institution) {
    const inst = str(s.owning_institution)
    const n = acc.upsert(orgNode(inst, inst, 'Institution', p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'RECORDED_BY', 'recorded by', 'DIRECT',
      'Institution that owns this registry record', p))
    found.push(n.id)
  }

  // ── Civil profile: contact details and the recorded address ──────────────
  // These are first-class facts about the person, so they become real nodes
  // rather than only appearing in the detail panel — that is what lets two
  // people who share a telephone or an address surface as a correlation.
  const rosterEntry = ctx.roster.byId.get(key)
  const civil = rosterEntry?.profile
  if (civil) {
    const generated = (field: string) => civil.field_sources?.[field] === 'TEST_DATA'
    const cp = prov('person_profiles', key, 'Civil Profile', {
      source_institution: str(s.owning_institution) || null,
      reference: str(s.ims_reference) || null,
      classification: str(s.clearance_level) || null,
    })

    for (const [field, raw, edgeType, edgeLabel] of [
      ['telephone', civil.telephone, 'USES_PHONE', 'telephone'],
      ['alternative_contact', civil.alternative_contact, 'ALT_CONTACT_PHONE', 'alternate contact'],
    ] as const) {
      const phone = normalizePhone(raw)
      if (!phone) continue
      const n = acc.upsert(phoneNode(phone, cp, degree + 1))
      acc.link(mkEdge(node.id, n.id, edgeType, edgeLabel, 'DIRECT',
        generated(field)
          ? 'Telephone on the civil profile — generated test data, not an institutional record'
          : 'Telephone recorded on the civil profile', cp))
      found.push(n.id)
    }

    const email = normalizeEmail(civil.email)
    if (email) {
      const n = acc.upsert(emailNode(email, cp, degree + 1))
      acc.link(mkEdge(node.id, n.id, 'USES_EMAIL', 'email', 'DIRECT',
        generated('email')
          ? 'Email on the civil profile — generated test data, not an institutional record'
          : 'Email recorded on the civil profile', cp))
      found.push(n.id)
    }

    const residence = locationNode({
      province: civil.residence_province, district: civil.residence_district,
      sector: civil.residence_sector, cell: civil.residence_cell, village: civil.residence_village,
    }, cp, degree + 1)
    if (residence) {
      const n = acc.upsert(residence)
      acc.link(mkEdge(node.id, n.id, 'RESIDES_AT', 'residence', 'DIRECT',
        generated('residence_district')
          ? 'Residential address on the civil profile — generated test data, not an institutional record'
          : 'Residential address recorded on the civil profile', cp))
      found.push(n.id)
    }
  }

  // Vehicles and phones mentioned in the registry note text
  const roster = rosterEntry
  for (const plate of roster?.plates ?? extractPlates(str(s.notes))) {
    const n = acc.upsert(vehicleNode(plate, p, degree + 1, str(s.full_name)))
    acc.link(mkEdge(node.id, n.id, 'ASSOCIATED_VEHICLE', 'associated vehicle', 'INFERRED',
      'Registration number appears in the free-text notes of this registry record — association not verified', p))
    found.push(n.id)
  }
  for (const phone of roster?.phones ?? extractPhones(str(s.notes))) {
    const n = acc.upsert(phoneNode(phone, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'ASSOCIATED_PHONE', 'associated number', 'INFERRED',
      'Telephone number appears in the free-text notes of this registry record — association not verified', p))
    found.push(n.id)
  }

  // ── Cases the person is linked to ────────────────────────────────────────
  const { data: links } = await supabase
    .from('case_suspects')
    .select('case_id, role, added_at, cases(id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name)')
    .eq('suspect_id', key)
    .limit(FANOUT)

  for (const l of links ?? []) {
    const link = l as Record<string, unknown>
    const rawCase = link.cases as Record<string, unknown> | Record<string, unknown>[] | null
    const c = (Array.isArray(rawCase) ? rawCase[0] : rawCase) ?? null
    if (!c) continue
    const cid = str(c.id)
    if (!passesFilters(ctx.filters, {
      institution: str(c.lead_institution) || null,
      date: isoDate(c.incident_date),
      crime_type: str(c.category) || null,
      case_status: str(c.status) || null,
    })) continue

    const cp = prov('cases', cid, 'Case File', {
      source_institution: str(c.lead_institution) || null,
      reference: str(c.case_reference) || null,
      occurred_at: isoDate(c.incident_date),
      classification: str(c.clearance_level) || null,
    })
    const caseNode = upsertCaseNode(acc, ctx, c, degree + 1)
    const role = str(link.role) || 'SUSPECT'
    acc.link(mkEdge(node.id, caseNode.id, `PERSON_IN_CASE_${role}`, role.toLowerCase().replace(/_/g, ' '), 'DIRECT',
      `Linked to this case as ${role.toLowerCase().replace(/_/g, ' ')} in case_suspects`, cp, isoDate(c.incident_date)))
    if (isoDate(c.incident_date) || isoDate(link.added_at)) {
      acc.addTimeline(timelineEvent(
        `tl:case_suspect:${cid}:${key}`, node,
        (isoDate(c.incident_date) ?? isoDate(link.added_at))!,
        `Linked to case ${str(c.case_reference)} as ${role.toLowerCase().replace(/_/g, ' ')}`,
        'CASE', cp, 'DIRECT',
        { detail: str(c.title), location: str(c.location_name) || null },
      ))
    }
    found.push(caseNode.id)
  }

  // ── Warrants ─────────────────────────────────────────────────────────────
  if (access.canWarrants) {
    const { data: warrants } = await supabase
      .from('warrants')
      .select('id, warrant_type, issued_by, issued_by_court, case_reference, charges, issued_at, expires_at, active, executed_at, priority, notes')
      .eq('suspect_id', key)
      .limit(FANOUT)

    for (const w of warrants ?? []) {
      const wr = w as Record<string, unknown>
      const wid = str(wr.id)
      const wp = prov('warrants', wid, 'Warrant', {
        source_institution: str(wr.issued_by) || null,
        reference: str(wr.case_reference) || null,
        recorded_at: isoDate(wr.issued_at),
        occurred_at: isoDate(wr.issued_at),
      })
      const wNode = acc.upsert(mkNode('event', `warrant:${wid}`, `${str(wr.warrant_type) || 'ARREST'} warrant`, {
        sublabel: str(wr.case_reference) || str(wr.issued_by_court) || null,
        institutions: str(wr.issued_by) ? [str(wr.issued_by)] : [],
        provenance: [wp],
        first_seen: isoDate(wr.issued_at),
        last_seen: isoDate(wr.executed_at) ?? isoDate(wr.expires_at),
        degree: degree + 1,
        properties: {
          warrant_type: str(wr.warrant_type) || null,
          charges: str(wr.charges) || null,
          issued_by: str(wr.issued_by) || null,
          court: str(wr.issued_by_court) || null,
          case_reference: str(wr.case_reference) || null,
          issued_at: str(wr.issued_at) || null,
          expires_at: str(wr.expires_at) || null,
          executed_at: str(wr.executed_at) || null,
          active: wr.active ? 'Yes' : 'No',
          priority: str(wr.priority) || null,
        },
      }))
      acc.link(mkEdge(node.id, wNode.id, 'SUBJECT_OF_WARRANT', 'subject of', 'DIRECT',
        'Warrant issued against this person', wp, isoDate(wr.issued_at)))
      found.push(wNode.id)

      if (isoDate(wr.issued_at)) {
        acc.addTimeline(timelineEvent(
          `tl:warrant:${wid}`, node, isoDate(wr.issued_at)!,
          `${str(wr.warrant_type) || 'ARREST'} warrant issued`, 'WARRANT', wp, 'DIRECT',
          { detail: str(wr.charges) || null },
        ))
      }
      if (wr.issued_by_court) {
        const court = str(wr.issued_by_court)
        const cn = acc.upsert(orgNode(`court:${placeKey(court) ?? court}`, court, 'Court', wp, degree + 2))
        acc.link(mkEdge(wNode.id, cn.id, 'ISSUED_BY_COURT', 'issued by', 'DIRECT',
          'Court recorded on the warrant', wp))
        found.push(cn.id)
      }
    }
  }

  // ── Custody history ──────────────────────────────────────────────────────
  if (access.canCorrections) {
    const { data: custody } = await supabase
      .from('corrections_records')
      .select('id, case_id, facility_name, cell_block, custody_status, intake_date, sentence_start, sentence_end, sentence_years, offense_description, court_name, next_review, release_date, actual_release_at, threat_level, created_at, updated_at')
      .eq('suspect_id', key)
      .order('intake_date', { ascending: false })
      .limit(FANOUT)

    for (const r of custody ?? []) {
      const rec = r as Record<string, unknown>
      const rid = str(rec.id)
      const rp = prov('corrections_records', rid, 'Custody Record', {
        source_institution: 'RCS',
        recorded_at: isoDate(rec.created_at),
        occurred_at: isoDate(rec.intake_date),
        updated_at: isoDate(rec.updated_at),
      })
      const facility = str(rec.facility_name)
      if (facility) {
        const fn = acc.upsert(orgNode(`facility:${placeKey(facility) ?? facility}`, facility, 'Correctional facility', rp, degree + 1))
        acc.link(mkEdge(node.id, fn.id, 'HELD_AT', 'held at', 'DIRECT',
          `Custody record — ${str(rec.custody_status) || 'in custody'}`, rp, isoDate(rec.intake_date)))
        found.push(fn.id)
      }
      if (isoDate(rec.intake_date)) {
        acc.addTimeline(timelineEvent(
          `tl:custody:${rid}:in`, node, isoDate(rec.intake_date)!,
          `Taken into custody — ${facility || 'facility not recorded'}`, 'CUSTODY', rp, 'DIRECT',
          { detail: str(rec.offense_description) || null, location: facility || null },
        ))
      }
      const released = isoDate(rec.actual_release_at) ?? isoDate(rec.release_date)
      if (released) {
        acc.addTimeline(timelineEvent(
          `tl:custody:${rid}:out`, node, released,
          `Released from ${facility || 'custody'}`, 'RELEASE', rp, 'DIRECT',
          { detail: str(rec.court_name) ? `Court: ${str(rec.court_name)}` : null, location: facility || null },
        ))
      }
      if (rec.court_name) {
        const court = str(rec.court_name)
        const cn = acc.upsert(orgNode(`court:${placeKey(court) ?? court}`, court, 'Court', rp, degree + 2))
        acc.link(mkEdge(node.id, cn.id, 'TRIED_BY', 'tried by', 'DIRECT',
          'Court recorded on the custody record', rp))
        found.push(cn.id)
      }
      if (rec.case_id) {
        const linkedCase = await fetchCaseNode(ctx, acc, str(rec.case_id), degree + 1)
        if (linkedCase) {
          acc.link(mkEdge(node.id, linkedCase.id, 'CUSTODY_FOR_CASE', 'held for', 'DIRECT',
            'Custody record cites this case', rp))
          found.push(linkedCase.id)
        }
      }
    }
  }

  // ── Intelligence events / sightings / community reports ──────────────────
  if (access.canEvents) {
    found.push(...await expandEventsForSuspect(ctx, acc, node, key, degree))
  }

  // ── Report appearances (victim / witness / suspect in report JSON) ───────
  found.push(...linkReportAppearances(ctx, acc, node, {
    nidHash: s.national_id_hash ? str(s.national_id_hash) : null,
    name: str(s.full_name),
  }, degree))

  return found
}

/**
 * Persons that exist only inside an investigation report (no registry record).
 *
 * These are real people the system knows about — a witness who was never
 * registered as a suspect — so they get a node, but the id is derived from the
 * name key and the node is explicitly marked as unregistered.
 */
async function expandReportOnlyPerson(
  ctx: IntelContext, acc: GraphAccumulator, key: string, degree: number,
): Promise<string[]> {
  const found: string[] = []
  const nk = key.slice(3)
  const postings = ctx.index.byNameKey.get(nk) ?? []
  if (!postings.length) return found

  const first = postings.find(x => x.person)?.person
  const label = first ? str(first.entry.full_name) : nk

  const basePv = first
    ? prov('investigation_reports', first.report_id, 'Investigation Report', {
        source_institution: first.institution, reference: first.case_reference,
        recorded_at: first.recorded_at, classification: first.classification,
      })
    : prov('investigation_reports', '', 'Investigation Report')

  const node = acc.upsert(mkNode('person', key, label, {
    sublabel: 'Not in suspect registry',
    provenance: [basePv],
    degree,
    properties: { full_name: label, registry_status: 'No suspect registry record' },
  }))

  for (const posting of postings.slice(0, FANOUT)) {
    if (posting.person) {
      found.push(...linkReportPerson(ctx, acc, node, posting.person, degree, 'DIRECT'))
    } else if (posting.profile) {
      found.push(...linkProfile(ctx, acc, node, posting.profile, degree, 'DIRECT'))
    }
  }
  return found
}

/**
 * Attach every investigation-report appearance of an identity to its node.
 *
 * Matching is by NID hash first (exact, DIRECT-grade evidence of identity) and
 * by name key second (INFERRED — names repeat, and the report may be about a
 * different person entirely).
 */
function linkReportAppearances(
  ctx: IntelContext,
  acc: GraphAccumulator,
  node: GraphNode,
  identity: { nidHash: string | null; name: string },
  degree: number,
): string[] {
  const found: string[] = []
  const seen = new Set<string>()

  const byNid = identity.nidHash ? (ctx.index.byNidHash.get(identity.nidHash) ?? []) : []
  for (const posting of byNid.slice(0, FANOUT)) {
    if (!posting.person) continue
    const tag = `${posting.person.report_id}:${posting.person.role}:${posting.person.position}`
    if (seen.has(tag)) continue
    seen.add(tag)
    found.push(...linkReportPerson(ctx, acc, node, posting.person, degree, 'DIRECT'))
  }

  const nk = nameKey(identity.name)
  const byName = nk ? (ctx.index.byNameKey.get(nk) ?? []) : []
  for (const posting of byName.slice(0, FANOUT)) {
    if (posting.person) {
      const tag = `${posting.person.report_id}:${posting.person.role}:${posting.person.position}`
      if (seen.has(tag)) continue
      seen.add(tag)
      found.push(...linkReportPerson(ctx, acc, node, posting.person, degree, 'INFERRED'))
    } else if (posting.profile) {
      const tag = `profile:${posting.profile.event_id}`
      if (seen.has(tag)) continue
      seen.add(tag)
      found.push(...linkProfile(ctx, acc, node, posting.profile, degree, 'INFERRED'))
    }
  }
  return found
}

/** Turn one report-person entry into case/phone/email/address/vehicle links. */
function linkReportPerson(
  ctx: IntelContext,
  acc: GraphAccumulator,
  node: GraphNode,
  rp: ReportPerson,
  degree: number,
  confidence: Confidence,
): string[] {
  const found: string[] = []
  const e = rp.entry as unknown as Record<string, unknown>

  const p = prov('investigation_reports', rp.report_id, 'Investigation Report', {
    source_institution: rp.institution,
    reference: rp.case_reference,
    recorded_at: rp.recorded_at,
    updated_at: rp.updated_at,
    classification: rp.classification,
  })

  const caseDecision = canRead(ctx.access, 'report', {
    classification: rp.classification, institution: rp.institution,
  })

  // The case node itself
  const caseKey = rp.case_id
  const cNode = mkNode('case', caseKey, rp.case_title || rp.case_reference || 'Case file', {
    sublabel: rp.case_reference,
    institutions: rp.institution ? [rp.institution] : [],
    classification: rp.classification,
    provenance: [p],
    degree: degree + 1,
    properties: {
      case_reference: rp.case_reference, title: rp.case_title,
      lead_institution: rp.institution, clearance_level: rp.classification,
    },
  })
  const caseNode = caseDecision.allowed ? acc.upsert(cNode) : acc.upsert(redactNode(cNode, caseDecision.reason))
  if (!caseDecision.allowed) acc.markRestricted(caseNode.id)

  const roleLabel = rp.role.toLowerCase()
  acc.link(mkEdge(node.id, caseNode.id, `REPORT_ROLE_${rp.role}`, roleLabel, confidence,
    confidence === 'DIRECT'
      ? `Recorded as ${roleLabel} in the investigation report for ${rp.case_reference ?? 'this case'} (identity confirmed by National ID)`
      : `Recorded as ${roleLabel} in the investigation report for ${rp.case_reference ?? 'this case'} — matched by name, identity not confirmed`,
    p))
  found.push(caseNode.id)

  if (rp.recorded_at) {
    acc.addTimeline(timelineEvent(
      `tl:report:${rp.report_id}:${rp.role}:${rp.position}`, node, rp.recorded_at,
      `Recorded as ${roleLabel} in ${rp.case_reference ?? 'an investigation report'}`,
      'CASE', p, confidence,
      { detail: rp.case_title },
    ))
  }

  // If the report content is restricted, stop before emitting its identifiers.
  if (!caseDecision.allowed) return found

  const phone = normalizePhone(str(e.telephone))
  if (phone) {
    const n = acc.upsert(phoneNode(phone, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'USES_PHONE', 'telephone', confidence,
      `Telephone recorded for this person in the investigation report for ${rp.case_reference ?? 'a case'}`, p))
    found.push(n.id)
  }
  const alt = normalizePhone(str(e.alt_contact))
  if (alt && alt !== phone) {
    const n = acc.upsert(phoneNode(alt, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'ALT_CONTACT_PHONE', 'alternate contact', confidence,
      'Alternative contact number recorded in the investigation report', p))
    found.push(n.id)
  }
  const email = normalizeEmail(str(e.email))
  if (email) {
    const n = acc.upsert(emailNode(email, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'USES_EMAIL', 'email', confidence,
      'Email address recorded in the investigation report', p))
    found.push(n.id)
  }
  const nid = normalizeNid(str(e.national_id))
  if (nid) {
    const n = acc.upsert(nidNode(hashNid(nid), maskNid(nid), p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'HAS_NATIONAL_ID', 'national ID', confidence,
      'National ID recorded in the investigation report', p))
    found.push(n.id)
  }

  // Residence
  const addr = locationNode({
    province: str(e.province) || null, district: str(e.district) || null,
    sector: str(e.sector) || null, cell: str(e.cell) || null, village: str(e.village) || null,
    freeText: str(e.residential_address) || str(e.domicile_address) || null,
  }, p, degree + 1)
  if (addr) {
    const n = acc.upsert(addr)
    acc.link(mkEdge(node.id, n.id, 'RESIDES_AT', 'residence', confidence,
      'Residential address recorded in the investigation report', p))
    found.push(n.id)
  }

  // Vehicles hidden in the "properties" free-text field
  for (const plate of extractPlates(str(e.properties))) {
    const n = acc.upsert(vehicleNode(plate, p, degree + 1, str(e.full_name)))
    acc.link(mkEdge(node.id, n.id, 'ASSOCIATED_VEHICLE', 'associated vehicle', 'INFERRED',
      'Registration number appears in the declared-properties field of this report — ownership not verified', p))
    found.push(n.id)
  }

  return found
}

/** Turn one village-leader civil profile into identifier + location links. */
function linkProfile(
  ctx: IntelContext,
  acc: GraphAccumulator,
  node: GraphNode,
  profile: IndexedProfile,
  degree: number,
  confidence: Confidence,
): string[] {
  const found: string[] = []
  if (!ctx.access.canEvents) return found

  const p = prov('intelligence_events', profile.event_id, 'Community / Field Report', {
    source_institution: profile.institution,
    recorded_at: profile.recorded_at,
    occurred_at: profile.recorded_at,
    classification: profile.classification,
  })

  const decision = canRead(ctx.access, 'event', {
    classification: profile.classification, institution: profile.institution,
  })
  if (!decision.allowed) {
    const stub = acc.upsert(redactNode(
      mkNode('event', profile.event_id, 'Field report', { degree: degree + 1, provenance: [p] }),
      decision.reason,
    ))
    acc.markRestricted(stub.id)
    acc.link(mkEdge(node.id, stub.id, 'SUBJECT_OF_REPORT', 'reported in', confidence,
      'A field report references this person', p))
    return [stub.id]
  }

  const evNode = acc.upsert(mkNode('event', profile.event_id,
    profile.insecurity_type ? profile.insecurity_type.replace(/_/g, ' ') : (profile.source_tag ?? 'Field report'), {
    sublabel: profile.source_tag ?? 'Intelligence event',
    institutions: profile.institution ? [profile.institution] : [],
    classification: profile.classification,
    provenance: [p],
    first_seen: profile.recorded_at, last_seen: profile.recorded_at,
    degree: degree + 1,
    properties: {
      source_tag: profile.source_tag,
      insecurity_type: profile.insecurity_type,
      description: profile.description,
      location_description: profile.location_description,
      recorded_at: profile.recorded_at,
    },
  }))
  acc.link(mkEdge(node.id, evNode.id, 'SUBJECT_OF_REPORT', 'reported in', confidence,
    confidence === 'DIRECT'
      ? 'This person is the subject of the field report'
      : 'Field report names this person — matched by name, identity not confirmed',
    p, profile.recorded_at))
  found.push(evNode.id)

  if (profile.recorded_at) {
    acc.addTimeline(timelineEvent(
      `tl:event:${profile.event_id}`, node, profile.recorded_at,
      profile.insecurity_type
        ? `Community report: ${profile.insecurity_type.replace(/_/g, ' ')}`
        : 'Field intelligence report',
      'REPORT', p, confidence,
      { detail: profile.description, location: profile.location_description },
    ))
  }

  const pf = profile.profile
  const phone = normalizePhone(pf.telephone)
  if (phone) {
    const n = acc.upsert(phoneNode(phone, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'USES_PHONE', 'telephone', confidence,
      'Telephone recorded on the community civil profile', p))
    found.push(n.id)
  }
  const alt = normalizePhone(pf.alternative_contact)
  if (alt && alt !== phone) {
    const n = acc.upsert(phoneNode(alt, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'ALT_CONTACT_PHONE', 'alternate contact', confidence,
      'Alternative contact recorded on the community civil profile', p))
    found.push(n.id)
  }
  const email = normalizeEmail(pf.email)
  if (email) {
    const n = acc.upsert(emailNode(email, p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'USES_EMAIL', 'email', confidence,
      'Email recorded on the community civil profile', p))
    found.push(n.id)
  }

  const addr = locationNode({
    freeText: pf.residential_address || pf.domicile_address || null,
  }, p, degree + 1)
  if (addr) {
    const n = acc.upsert(addr)
    acc.link(mkEdge(node.id, n.id, 'RESIDES_AT', 'residence', confidence,
      'Residential address recorded on the community civil profile', p))
    found.push(n.id)
  }

  // The report's own incident location
  const incident = locationNode({
    lat: profile.lat, lng: profile.lng, freeText: profile.location_description,
  }, p, degree + 1)
  if (incident) {
    const n = acc.upsert(incident)
    acc.link(mkEdge(evNode.id, n.id, 'OCCURRED_AT', 'occurred at', 'DIRECT',
      'Location recorded on the intelligence event', p, profile.recorded_at))
    const gp = geoPoint(n, { lat: profile.lat, lng: profile.lng, freeText: profile.location_description },
      'REPORT', profile.location_description || 'Field report location', p, node.id, profile.recorded_at)
    if (gp) acc.addGeo(gp)
    found.push(n.id)
  }

  for (const plate of extractPlates(`${pf.properties ?? ''} ${profile.description ?? ''}`)) {
    const n = acc.upsert(vehicleNode(plate, p, degree + 1, profile.person_name))
    acc.link(mkEdge(node.id, n.id, 'ASSOCIATED_VEHICLE', 'associated vehicle', 'INFERRED',
      'Registration number appears in the free text of this field report — ownership not verified', p))
    found.push(n.id)
  }

  return found
}

/** Sightings, NID scans and camera hits recorded against a suspect. */
async function expandEventsForSuspect(
  ctx: IntelContext, acc: GraphAccumulator, node: GraphNode, suspectId: string, degree: number,
): Promise<string[]> {
  const found: string[] = []
  const { data: events } = await ctx.supabase
    .from('intelligence_events')
    .select('id, source_tag, officer_id, institution, classification, location_lat, location_lng, location_description, criminal_record_found, confidence, camera_node_id, notes, event_timestamp')
    .eq('suspect_id', suspectId)
    .order('event_timestamp', { ascending: false })
    .limit(FANOUT)

  for (const row of events ?? []) {
    const e = row as Record<string, unknown>
    const eid = str(e.id)
    const at = isoDate(e.event_timestamp)
    if (!passesFilters(ctx.filters, { institution: str(e.institution) || null, date: at })) continue

    const p = prov('intelligence_events', eid, 'Intelligence Event', {
      source_institution: str(e.institution) || null,
      recorded_at: at, occurred_at: at,
      classification: str(e.classification) || null,
    })
    const decision = canRead(ctx.access, 'event', {
      classification: str(e.classification) || null, institution: str(e.institution) || null,
    })
    if (!decision.allowed) {
      const stub = acc.upsert(redactNode(mkNode('event', eid, 'Intelligence event', { degree: degree + 1, provenance: [p] }), decision.reason))
      acc.markRestricted(stub.id)
      acc.link(mkEdge(node.id, stub.id, 'SEEN_IN_EVENT', 'recorded in', 'DIRECT', 'Intelligence event references this person', p))
      found.push(stub.id)
      continue
    }

    // A JSON-notes event is a community profile — linkProfile renders it far
    // more usefully, and it is already parsed in the index.
    const indexed = ctx.index.profiles.find(pr => pr.event_id === eid)
    if (indexed && indexed.person_name) {
      found.push(...linkProfile(ctx, acc, node, indexed, degree, 'DIRECT'))
      continue
    }

    const label = str(e.source_tag).replace(/_/g, ' ') || 'Intelligence event'
    const evNode = acc.upsert(mkNode('event', eid, label, {
      sublabel: at ? new Date(at).toISOString().slice(0, 10) : null,
      institutions: str(e.institution) ? [str(e.institution)] : [],
      classification: str(e.classification) || null,
      provenance: [p], first_seen: at, last_seen: at, degree: degree + 1,
      properties: {
        source_tag: str(e.source_tag) || null,
        camera_node: str(e.camera_node_id) || null,
        location_description: str(e.location_description) || null,
        criminal_record_found: e.criminal_record_found ? 'Yes' : 'No',
        confidence: num(e.confidence),
        recorded_at: at,
      },
    }))
    acc.link(mkEdge(node.id, evNode.id, 'SEEN_IN_EVENT', 'recorded in', 'DIRECT',
      `${label} recorded against this person`, p, at))
    found.push(evNode.id)

    if (at) {
      acc.addTimeline(timelineEvent(`tl:event:${eid}`, node, at,
        label, 'SIGHTING', p, 'DIRECT',
        { detail: str(e.location_description) || null, location: str(e.location_description) || null }))
    }

    const lat = num(e.location_lat), lng = num(e.location_lng)
    const loc = locationNode({ lat, lng, freeText: str(e.location_description) || null }, p, degree + 2)
    if (loc) {
      const ln = acc.upsert(loc)
      acc.link(mkEdge(evNode.id, ln.id, 'OCCURRED_AT', 'occurred at', 'DIRECT',
        'Location recorded on the intelligence event', p, at))
      const gp = geoPoint(ln, { lat, lng }, 'SIGHTING', `${label} — ${str(e.location_description) || 'location recorded'}`, p, node.id, at)
      if (gp) acc.addGeo(gp)
      found.push(ln.id)
    }
  }
  return found
}

// ── case ───────────────────────────────────────────────────────────────────

function upsertCaseNode(
  acc: GraphAccumulator, ctx: IntelContext, c: Record<string, unknown>, degree: number,
): GraphNode {
  const cid = str(c.id)
  const p = prov('cases', cid, 'Case File', {
    source_institution: str(c.lead_institution) || null,
    reference: str(c.case_reference) || null,
    recorded_at: isoDate(c.created_at),
    occurred_at: isoDate(c.incident_date),
    updated_at: isoDate(c.updated_at),
    classification: str(c.clearance_level) || null,
  })
  const node = mkNode('case', cid, str(c.title) || str(c.case_reference) || 'Case file', {
    sublabel: str(c.case_reference) || null,
    institutions: str(c.lead_institution) ? [str(c.lead_institution)] : [],
    classification: str(c.clearance_level) || null,
    provenance: [p],
    first_seen: isoDate(c.incident_date) ?? isoDate(c.created_at),
    last_seen: isoDate(c.updated_at),
    degree,
    properties: {
      case_reference: str(c.case_reference) || null,
      title: str(c.title) || null,
      category: str(c.category) || null,
      status: str(c.status) || null,
      clearance_level: str(c.clearance_level) || null,
      lead_institution: str(c.lead_institution) || null,
      incident_date: str(c.incident_date) || null,
      location_name: str(c.location_name) || null,
      summary: str(c.summary) || null,
    },
  })
  const decision = canRead(ctx.access, 'case', {
    classification: str(c.clearance_level) || null,
    institution: str(c.lead_institution) || null,
  })
  if (!decision.allowed) {
    const stub = acc.upsert(redactNode(node, decision.reason))
    acc.markRestricted(stub.id)
    return stub
  }
  return acc.upsert(node)
}

async function fetchCaseNode(
  ctx: IntelContext, acc: GraphAccumulator, caseId: string, degree: number,
): Promise<GraphNode | null> {
  const existing = acc.nodes.get(nodeId('case', caseId))
  if (existing) return existing
  const { data } = await ctx.supabase
    .from('cases')
    .select('id, case_reference, title, category, status, clearance_level, lead_institution, lead_officer_id, summary, incident_date, location_name, created_at, updated_at')
    .eq('id', caseId)
    .maybeSingle()
  if (!data) return null
  return upsertCaseNode(acc, ctx, data as Record<string, unknown>, degree)
}

const expandCase: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const { supabase, access } = ctx

  const { data } = await supabase
    .from('cases')
    .select('id, case_reference, title, category, status, clearance_level, lead_institution, lead_officer_id, summary, incident_date, location_name, created_at, updated_at')
    .eq('id', key)
    .maybeSingle()
  if (!data) return found

  const c = data as Record<string, unknown>
  const node = upsertCaseNode(acc, ctx, c, degree)
  if (node.restricted) return found

  const p = node.provenance[0]
  const incidentAt = isoDate(c.incident_date)

  // Lead institution
  if (c.lead_institution) {
    const inst = str(c.lead_institution)
    const n = acc.upsert(orgNode(inst, inst, 'Institution', p, degree + 1))
    acc.link(mkEdge(node.id, n.id, 'LED_BY', 'led by', 'DIRECT', 'Institution leading this case', p))
    found.push(n.id)
  }

  // The criminal incident this case is about
  const crime = acc.upsert(mkNode('crime', key, str(c.category).replace(/_/g, ' ') || 'Offence', {
    sublabel: str(c.case_reference) || null,
    institutions: str(c.lead_institution) ? [str(c.lead_institution)] : [],
    classification: str(c.clearance_level) || null,
    provenance: [p],
    first_seen: incidentAt, last_seen: incidentAt,
    degree: degree + 1,
    properties: {
      crime_type: str(c.category) || null,
      date: str(c.incident_date) || null,
      location: str(c.location_name) || null,
      case_reference: str(c.case_reference) || null,
      status: str(c.status) || null,
      summary: str(c.summary) || null,
    },
  }))
  acc.link(mkEdge(node.id, crime.id, 'CASE_CONCERNS_CRIME', 'concerns', 'DIRECT',
    'Offence category recorded on the case file', p, incidentAt))
  found.push(crime.id)

  if (incidentAt) {
    acc.addTimeline(timelineEvent(`tl:case:${key}:incident`, node, incidentAt,
      `${str(c.category).replace(/_/g, ' ') || 'Incident'} — ${str(c.case_reference)}`, 'CRIME', p, 'DIRECT',
      { detail: str(c.title) || null, location: str(c.location_name) || null }))
  }

  // Location from the case header
  const headerLoc = locationNode({ freeText: str(c.location_name) || null }, p, degree + 1)
  if (headerLoc) {
    const n = acc.upsert(headerLoc)
    acc.link(mkEdge(crime.id, n.id, 'OCCURRED_AT', 'occurred at', 'DIRECT',
      'Location recorded on the case file', p, incidentAt))
    found.push(n.id)
  }

  // Lead officer
  if (c.lead_officer_id) {
    const off = await upsertOfficer(ctx, acc, str(c.lead_officer_id), degree + 1)
    if (off) {
      acc.link(mkEdge(node.id, off.id, 'LEAD_OFFICER', 'lead investigator', 'DIRECT',
        'Lead officer assigned on the case file', p))
      found.push(off.id)
    }
  }

  // Assigned officers
  const { data: officers } = await supabase
    .from('case_officers')
    .select('officer_id, role, assigned_at')
    .eq('case_id', key)
    .limit(FANOUT)
  for (const o of officers ?? []) {
    const row = o as Record<string, unknown>
    const off = await upsertOfficer(ctx, acc, str(row.officer_id), degree + 1)
    if (off) {
      acc.link(mkEdge(node.id, off.id, 'ASSIGNED_OFFICER', str(row.role || 'assigned').toLowerCase(), 'DIRECT',
        'Officer assigned to this case', p, isoDate(row.assigned_at)))
      found.push(off.id)
    }
  }

  // Linked suspects
  if (access.canSuspects) {
    const { data: links } = await supabase
      .from('case_suspects')
      .select('suspect_id, role, added_at, suspects(id, full_name, ims_reference, status, clearance_level, owning_institution, threat_level, date_of_birth, gender, nationality)')
      .eq('case_id', key)
      .limit(FANOUT)

    for (const l of links ?? []) {
      const link = l as Record<string, unknown>
      const rawS = link.suspects as Record<string, unknown> | Record<string, unknown>[] | null
      const s = (Array.isArray(rawS) ? rawS[0] : rawS) ?? null
      if (!s) continue
      const sid = str(s.id)
      const sp = prov('suspects', sid, 'Suspect Registry Record', {
        source_institution: str(s.owning_institution) || null,
        reference: str(s.ims_reference) || null,
        classification: str(s.clearance_level) || null,
      })
      const personBase = mkNode('person', sid, str(s.full_name) || 'Unnamed person', {
        sublabel: str(s.ims_reference) || null,
        institutions: str(s.owning_institution) ? [str(s.owning_institution)] : [],
        classification: str(s.clearance_level) || null,
        provenance: [sp], degree: degree + 1,
        properties: {
          full_name: str(s.full_name) || null,
          ims_reference: str(s.ims_reference) || null,
          status: str(s.status) || null,
          threat_level: num(s.threat_level),
          date_of_birth: str(s.date_of_birth) || null,
          sex: str(s.gender) || null,
          nationality: str(s.nationality) || null,
        },
      })
      const d = canRead(access, 'suspect', {
        classification: str(s.clearance_level) || null, institution: str(s.owning_institution) || null,
      })
      const pNode = d.allowed ? acc.upsert(personBase) : acc.upsert(redactNode(personBase, d.reason))
      if (!d.allowed) acc.markRestricted(pNode.id)
      const role = str(link.role) || 'SUSPECT'
      acc.link(mkEdge(pNode.id, node.id, `PERSON_IN_CASE_${role}`, role.toLowerCase().replace(/_/g, ' '), 'DIRECT',
        `Linked to this case as ${role.toLowerCase().replace(/_/g, ' ')} in case_suspects`, p, incidentAt))
      found.push(pNode.id)
    }
  }

  // Investigation report contents
  const report = ctx.index.byCaseId.get(key)
  if (report && access.canCases) {
    found.push(...expandReportInto(ctx, acc, node, crime, report, degree))
  }

  // Custody records citing this case
  if (access.canCorrections) {
    const { data: custody } = await supabase
      .from('corrections_records')
      .select('id, suspect_id, facility_name, custody_status, intake_date, offense_description, court_name')
      .eq('case_id', key)
      .limit(FANOUT)
    for (const r of custody ?? []) {
      const rec = r as Record<string, unknown>
      const rp = prov('corrections_records', str(rec.id), 'Custody Record', {
        source_institution: 'RCS', occurred_at: isoDate(rec.intake_date),
      })
      const facility = str(rec.facility_name)
      if (facility) {
        const fn = acc.upsert(orgNode(`facility:${placeKey(facility) ?? facility}`, facility, 'Correctional facility', rp, degree + 1))
        acc.link(mkEdge(node.id, fn.id, 'CUSTODY_AT', 'custody at', 'DIRECT',
          'Custody record for this case', rp, isoDate(rec.intake_date)))
        found.push(fn.id)
      }
    }
  }

  return found
}

/** Pull persons, crime scene, exhibits, documents and investigators out of a report. */
function expandReportInto(
  ctx: IntelContext,
  acc: GraphAccumulator,
  caseNode: GraphNode,
  crimeNode: GraphNode,
  report: IndexedReport,
  degree: number,
): string[] {
  const found: string[] = []
  const p = prov('investigation_reports', report.report_id, 'Investigation Report', {
    source_institution: report.institution,
    reference: report.case_reference,
    recorded_at: report.recorded_at,
    updated_at: report.updated_at,
    classification: report.classification,
  })

  const decision = canRead(ctx.access, 'report', {
    classification: report.classification, institution: report.institution,
  })
  if (!decision.allowed) return found

  // Persons named in the report
  for (const rp of report.persons.slice(0, FANOUT)) {
    const resolution = resolvePerson(ctx.roster, {
      name: rp.entry.full_name,
      nidHash: normalizeNid(str(rp.entry.national_id)) ? hashNid(normalizeNid(str(rp.entry.national_id))!) : null,
    })
    // A person the report could not identify gets no node — see
    // personNodeForReportPerson for why keying on the literal text is unsafe.
    const nk = nameKey(rp.entry.full_name)
    if (!resolution && !nk) continue

    const personKey = resolution ? resolution.entry.id : `rp:${nk}`
    const personNode = acc.upsert(mkNode('person', personKey, str(rp.entry.full_name), {
      sublabel: resolution ? resolution.entry.ims_reference : 'Not in suspect registry',
      institutions: report.institution ? [report.institution] : [],
      provenance: [p], degree: degree + 1,
      properties: {
        full_name: str(rp.entry.full_name),
        date_of_birth: str(rp.entry.date_of_birth) || null,
        sex: str(rp.entry.sex) || null,
        nationality: str(rp.entry.nationality) || null,
        profession: str(rp.entry.profession) || null,
        ims_reference: resolution?.entry.ims_reference ?? null,
        registry_status: resolution ? 'Matched to suspect registry' : 'No suspect registry record',
      },
    }))
    const roleLabel = rp.role.toLowerCase()
    acc.link(mkEdge(personNode.id, caseNode.id, `REPORT_ROLE_${rp.role}`, roleLabel,
      resolution?.confidence ?? 'DIRECT',
      resolution
        ? `Named as ${roleLabel} in the investigation report; ${resolution.basis.toLowerCase()}`
        : `Named as ${roleLabel} in the investigation report — no registry record for this person`,
      p))
    found.push(personNode.id)
    found.push(...linkReportPerson(ctx, acc, personNode, rp, degree + 1, resolution?.confidence ?? 'DIRECT'))
  }

  // Crime scene
  const ci = report.crime_info
  if (ci) {
    const lat = num(ci.gps_lat), lng = num(ci.gps_lng)
    const sceneAt = isoDate(ci.date_of_crime)
    const scene = locationNode({
      province: ci.province || null, district: ci.district || null, sector: ci.sector || null,
      cell: ci.cell || null, village: ci.village || null,
      lat, lng, freeText: ci.exact_scene || null,
    }, p, degree + 1)
    if (scene) {
      const n = acc.upsert(scene)
      acc.link(mkEdge(crimeNode.id, n.id, 'CRIME_SCENE', 'crime scene', 'DIRECT',
        'Crime scene recorded in the investigation report', p, sceneAt))
      const gp = geoPoint(n, {
        province: ci.province, district: ci.district, sector: ci.sector,
        cell: ci.cell, village: ci.village, lat, lng,
      }, 'CRIME_SCENE', `Crime scene — ${report.case_reference ?? report.case_title ?? 'case'}`, p, caseNode.id, sceneAt)
      if (gp) acc.addGeo(gp)
      found.push(n.id)
    }
    if (sceneAt) {
      acc.addTimeline(timelineEvent(`tl:report:${report.report_id}:crime`, crimeNode, sceneAt,
        `Offence committed — ${report.case_reference ?? ''}`.trim(), 'CRIME', p, 'DIRECT',
        { detail: report.crime_summary || null, location: ci.exact_scene || null }))
    }
  }

  // Exhibits → documents
  for (const ex of report.exhibits.slice(0, 30)) {
    if (!str(ex.name)) continue
    const dn = acc.upsert(mkNode('document', `exhibit:${report.report_id}:${str(ex.number) || str(ex.name)}`,
      str(ex.name), {
      sublabel: 'Exhibit',
      institutions: report.institution ? [report.institution] : [],
      provenance: [p], degree: degree + 1,
      properties: {
        document_type: 'Exhibit',
        number: str(ex.number) || null,
        description: str(ex.description) || null,
        quantity: str(ex.quantity) || null,
        condition: str(ex.condition) || null,
        storage_location: str(ex.storage_location) || null,
        file_name: str(ex.file_name) || null,
        case_reference: report.case_reference,
        source_institution: report.institution,
        date: report.recorded_at,
      },
    }))
    acc.link(mkEdge(caseNode.id, dn.id, 'HAS_EXHIBIT', 'exhibit', 'DIRECT',
      'Exhibit recorded in the investigation report', p))
    found.push(dn.id)
  }

  // Attached documents
  for (const [slot, doc] of Object.entries(report.documents).slice(0, 30)) {
    if (!doc || !str(doc.file_name)) continue
    const dn = acc.upsert(mkNode('document', `doc:${report.report_id}:${slot}`, str(doc.file_name), {
      sublabel: slot.replace(/_/g, ' '),
      institutions: report.institution ? [report.institution] : [],
      provenance: [p], degree: degree + 1,
      properties: {
        document_type: slot.replace(/_/g, ' '),
        file_name: str(doc.file_name),
        date: str(doc.upload_date) || null,
        case_reference: report.case_reference,
        source_institution: report.institution,
      },
    }))
    acc.link(mkEdge(caseNode.id, dn.id, 'HAS_DOCUMENT', 'document', 'DIRECT',
      'Document attached to the investigation report', p))
    found.push(dn.id)
  }

  // Investigators named in the report
  for (const inv of report.investigators.slice(0, 20)) {
    if (!str(inv.name)) continue
    const key = `name:${nameKey(inv.name) ?? str(inv.name)}`
    const on = acc.upsert(mkNode('officer', key, str(inv.name), {
      sublabel: [str(inv.rank), str(inv.institution)].filter(Boolean).join(' · ') || 'Investigator',
      institutions: str(inv.institution) ? [str(inv.institution)] : [],
      provenance: [p], degree: degree + 1,
      properties: {
        name: str(inv.name), rank: str(inv.rank) || null, role: str(inv.role) || null,
        institution: str(inv.institution) || null,
        telephone: str(inv.telephone) || null, email: str(inv.email) || null,
      },
    }))
    acc.link(mkEdge(caseNode.id, on.id, 'INVESTIGATED_BY', 'investigated by', 'DIRECT',
      'Investigator named in the investigation report', p))
    found.push(on.id)
  }

  return found
}

// ── officer ────────────────────────────────────────────────────────────────

async function upsertOfficer(
  ctx: IntelContext, acc: GraphAccumulator, userId: string, degree: number,
): Promise<GraphNode | null> {
  const existing = acc.nodes.get(nodeId('officer', userId))
  if (existing) return existing
  const { data } = await ctx.supabase
    .from('users')
    .select('id, badge_number, full_name, role, institution')
    .eq('id', userId)
    .maybeSingle()
  if (!data) return null
  const u = data as Record<string, unknown>
  const p = prov('users', userId, 'Officer Record', { source_institution: str(u.institution) || null })
  return acc.upsert(mkNode('officer', userId, str(u.full_name) || str(u.badge_number), {
    sublabel: [str(u.badge_number), str(u.role).replace(/_/g, ' ')].filter(Boolean).join(' · '),
    institutions: str(u.institution) ? [str(u.institution)] : [],
    provenance: [p], degree,
    properties: {
      name: str(u.full_name) || null,
      badge_number: str(u.badge_number) || null,
      role: str(u.role) || null,
      institution: str(u.institution) || null,
    },
  }))
}

const expandOfficer: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  if (key.startsWith('name:')) return found
  if (!ctx.access.canCases) return found

  const { data: cases } = await ctx.supabase
    .from('cases')
    .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name, created_at, updated_at')
    .eq('lead_officer_id', key)
    .order('incident_date', { ascending: false })
    .limit(FANOUT)

  for (const c of cases ?? []) {
    const row = c as Record<string, unknown>
    const cn = upsertCaseNode(acc, ctx, row, degree + 1)
    acc.link(mkEdge(nodeId('officer', key), cn.id, 'LEAD_OFFICER', 'leads', 'DIRECT',
      'Named as lead officer on the case file',
      prov('cases', str(row.id), 'Case File', {
        source_institution: str(row.lead_institution) || null,
        reference: str(row.case_reference) || null,
      })))
    found.push(cn.id)
  }
  return found
}

// ── identifier expanders ───────────────────────────────────────────────────

/** Everything the index knows that mentions this phone number. */
const expandPhone: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const normalized = normalizePhone(key) ?? key
  const self = nodeId('phone', normalized)

  for (const posting of (ctx.index.byPhone.get(normalized) ?? []).slice(0, FANOUT)) {
    if (posting.person) {
      const personNode = await personNodeForReportPerson(ctx, acc, posting.person, degree + 1)
      if (!personNode) continue
      const p = prov('investigation_reports', posting.person.report_id, 'Investigation Report', {
        source_institution: posting.person.institution,
        reference: posting.person.case_reference,
        recorded_at: posting.person.recorded_at,
        classification: posting.person.classification,
      })
      acc.link(mkEdge(personNode.id, self, 'USES_PHONE', 'telephone', 'DIRECT',
        `Telephone recorded for this person in ${posting.person.case_reference ?? 'an investigation report'}`, p))
      found.push(personNode.id)
    } else if (posting.profile) {
      const personNode = await personNodeForProfile(ctx, acc, posting.profile, degree + 1)
      if (!personNode) continue
      const p = prov('intelligence_events', posting.profile.event_id, 'Community / Field Report', {
        source_institution: posting.profile.institution,
        recorded_at: posting.profile.recorded_at,
        classification: posting.profile.classification,
      })
      acc.link(mkEdge(personNode.id, self, 'USES_PHONE', 'telephone', 'DIRECT',
        'Telephone recorded on the community civil profile', p))
      found.push(personNode.id)
    }
  }

  // Registry records whose notes mention the number
  for (const entry of (ctx.roster.byPhone.get(normalized) ?? []).slice(0, FANOUT)) {
    const n = await upsertRosterPerson(ctx, acc, entry, degree + 1)
    if (!n) continue
    acc.link(mkEdge(n.id, self, 'ASSOCIATED_PHONE', 'associated number', 'INFERRED',
      'Number appears in the free-text notes of this registry record — association not verified',
      prov('suspects', entry.id, 'Suspect Registry Record', {
        source_institution: entry.owning_institution, reference: entry.ims_reference,
        classification: entry.clearance_level,
      })))
    found.push(n.id)
  }
  return found
}

const expandEmail: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const normalized = normalizeEmail(key) ?? key.toLowerCase()
  const self = nodeId('email', normalized)

  for (const posting of (ctx.index.byEmail.get(normalized) ?? []).slice(0, FANOUT)) {
    if (posting.person) {
      const n = await personNodeForReportPerson(ctx, acc, posting.person, degree + 1)
      if (!n) continue
      acc.link(mkEdge(n.id, self, 'USES_EMAIL', 'email', 'DIRECT',
        `Email recorded for this person in ${posting.person.case_reference ?? 'an investigation report'}`,
        prov('investigation_reports', posting.person.report_id, 'Investigation Report', {
          source_institution: posting.person.institution, reference: posting.person.case_reference,
          classification: posting.person.classification,
        })))
      found.push(n.id)
    } else if (posting.profile) {
      const n = await personNodeForProfile(ctx, acc, posting.profile, degree + 1)
      if (!n) continue
      acc.link(mkEdge(n.id, self, 'USES_EMAIL', 'email', 'DIRECT',
        'Email recorded on the community civil profile',
        prov('intelligence_events', posting.profile.event_id, 'Community / Field Report', {
          source_institution: posting.profile.institution, classification: posting.profile.classification,
        })))
      found.push(n.id)
    }
  }
  return found
}

const expandNid: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const self = nodeId('nid', key)

  if (key.startsWith('passport:')) {
    const pp = key.slice(9)
    for (const entry of (ctx.roster.byPassport.get(pp) ?? []).slice(0, FANOUT)) {
      const n = await upsertRosterPerson(ctx, acc, entry, degree + 1)
      if (!n) continue
      acc.link(mkEdge(n.id, self, 'HAS_PASSPORT', 'passport', 'DIRECT',
        'Passport number recorded on the suspect registry record',
        prov('suspects', entry.id, 'Suspect Registry Record', {
          source_institution: entry.owning_institution, reference: entry.ims_reference,
        })))
      found.push(n.id)
    }
    return found
  }

  for (const entry of (ctx.roster.byNidHash.get(key) ?? []).slice(0, FANOUT)) {
    const n = await upsertRosterPerson(ctx, acc, entry, degree + 1)
    if (!n) continue
    acc.link(mkEdge(n.id, self, 'HAS_NATIONAL_ID', 'national ID', 'DIRECT',
      'National ID recorded on the suspect registry record',
      prov('suspects', entry.id, 'Suspect Registry Record', {
        source_institution: entry.owning_institution, reference: entry.ims_reference,
        classification: entry.clearance_level,
      })))
    found.push(n.id)
  }

  for (const posting of (ctx.index.byNidHash.get(key) ?? []).slice(0, FANOUT)) {
    if (!posting.person) continue
    const n = await personNodeForReportPerson(ctx, acc, posting.person, degree + 1)
    if (!n) continue
    acc.link(mkEdge(n.id, self, 'HAS_NATIONAL_ID', 'national ID', 'DIRECT',
      `National ID recorded in ${posting.person.case_reference ?? 'an investigation report'}`,
      prov('investigation_reports', posting.person.report_id, 'Investigation Report', {
        source_institution: posting.person.institution, reference: posting.person.case_reference,
        classification: posting.person.classification,
      })))
    found.push(n.id)
  }
  return found
}

const expandVehicle: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const self = nodeId('vehicle', key)

  for (const entry of (ctx.roster.byPlate.get(key) ?? []).slice(0, FANOUT)) {
    const n = await upsertRosterPerson(ctx, acc, entry, degree + 1)
    if (!n) continue
    acc.link(mkEdge(n.id, self, 'ASSOCIATED_VEHICLE', 'associated vehicle', 'INFERRED',
      'Registration appears in the free-text notes of this registry record — ownership not verified',
      prov('suspects', entry.id, 'Suspect Registry Record', {
        source_institution: entry.owning_institution, reference: entry.ims_reference,
      })))
    found.push(n.id)
  }

  for (const posting of (ctx.index.byPlate.get(key) ?? []).slice(0, FANOUT)) {
    if (posting.person) {
      const n = await personNodeForReportPerson(ctx, acc, posting.person, degree + 1)
      if (n) {
        acc.link(mkEdge(n.id, self, 'ASSOCIATED_VEHICLE', 'associated vehicle', 'INFERRED',
          'Registration appears in this person\'s declared properties — ownership not verified',
          prov('investigation_reports', posting.person.report_id, 'Investigation Report', {
            source_institution: posting.person.institution, reference: posting.person.case_reference,
          })))
        found.push(n.id)
      }
    } else if (posting.report) {
      const cn = await fetchCaseNode(ctx, acc, posting.report.case_id, degree + 1)
      if (cn) {
        acc.link(mkEdge(cn.id, self, 'VEHICLE_IN_CASE', 'vehicle referenced', 'INFERRED',
          `Registration appears in the ${posting.context ?? 'investigation report'} for this case — role not verified`,
          prov('investigation_reports', posting.report.report_id, 'Investigation Report', {
            source_institution: posting.report.institution, reference: posting.report.case_reference,
          })))
        found.push(cn.id)
      }
    } else if (posting.profile) {
      const n = await personNodeForProfile(ctx, acc, posting.profile, degree + 1)
      if (n) {
        acc.link(mkEdge(n.id, self, 'ASSOCIATED_VEHICLE', 'associated vehicle', 'INFERRED',
          'Registration appears in the free text of a field report — ownership not verified',
          prov('intelligence_events', posting.profile.event_id, 'Community / Field Report', {
            source_institution: posting.profile.institution,
          })))
        found.push(n.id)
      }
    }
  }
  return found
}

// ── location / organization / crime / document / event ─────────────────────

const expandLocation: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const self = nodeId('location', key)

  // Administrative-chain matches inside reports
  for (const posting of (ctx.index.byLocationKey.get(key) ?? []).slice(0, FANOUT)) {
    const report = posting.report ?? posting.person?.report_id
      ? (posting.report ?? ctx.index.reports.find(r => r.report_id === posting.person?.report_id))
      : null
    if (!report) continue
    const cn = await fetchCaseNode(ctx, acc, report.case_id, degree + 1)
    if (!cn) continue
    acc.link(mkEdge(cn.id, self, 'CASE_AT_LOCATION', 'linked location', 'DIRECT',
      posting.kind === 'report_person'
        ? 'A person in this case file has an address at this location'
        : 'The crime scene recorded for this case is at this location',
      prov('investigation_reports', report.report_id, 'Investigation Report', {
        source_institution: report.institution, reference: report.case_reference,
      })))
    found.push(cn.id)
  }

  // Free-text place matches on case headers
  if (key.startsWith('place:') && ctx.access.canCases) {
    const term = key.slice(6)
    let q = ctx.supabase
      .from('cases')
      .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name, created_at, updated_at')
      .ilike('location_name', `%${term.replace(/[%,()]/g, ' ')}%`)
      .limit(FANOUT)
    if (!ctx.access.crossInstitution) q = q.eq('lead_institution', ctx.access.institution)
    const { data } = await q
    for (const c of data ?? []) {
      const row = c as Record<string, unknown>
      const cn = upsertCaseNode(acc, ctx, row, degree + 1)
      acc.link(mkEdge(cn.id, self, 'CASE_AT_LOCATION', 'occurred at', 'DIRECT',
        'Location recorded on the case file',
        prov('cases', str(row.id), 'Case File', {
          source_institution: str(row.lead_institution) || null,
          reference: str(row.case_reference) || null,
        }), isoDate(row.incident_date)))
      found.push(cn.id)
    }
  }
  return found
}

const expandOrganization: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  const self = nodeId('organization', key)

  // Institution nodes: surface the cases that institution leads
  if (!key.includes(':') && ctx.access.canCases) {
    let q = ctx.supabase
      .from('cases')
      .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name, created_at, updated_at')
      .eq('lead_institution', key)
      .order('incident_date', { ascending: false })
      .limit(FANOUT)
    if (!ctx.access.crossInstitution) q = q.eq('lead_institution', ctx.access.institution)
    const { data } = await q
    for (const c of data ?? []) {
      const row = c as Record<string, unknown>
      const cn = upsertCaseNode(acc, ctx, row, degree + 1)
      acc.link(mkEdge(cn.id, self, 'LED_BY', 'led by', 'DIRECT', 'Institution leading this case',
        prov('cases', str(row.id), 'Case File', {
          source_institution: str(row.lead_institution) || null,
          reference: str(row.case_reference) || null,
        })))
      found.push(cn.id)
    }
    return found
  }

  // Correctional facilities: who is/was held there
  if (key.startsWith('facility:') && ctx.access.canCorrections && ctx.access.canSuspects) {
    const name = key.slice(9)
    const { data } = await ctx.supabase
      .from('corrections_records')
      .select('id, suspect_id, facility_name, custody_status, intake_date, actual_release_at')
      .ilike('facility_name', `%${name.replace(/[%,()]/g, ' ')}%`)
      .order('intake_date', { ascending: false })
      .limit(FANOUT)
    for (const r of data ?? []) {
      const rec = r as Record<string, unknown>
      const entry = ctx.roster.byId.get(str(rec.suspect_id))
      if (!entry) continue
      const n = await upsertRosterPerson(ctx, acc, entry, degree + 1)
      if (!n) continue
      acc.link(mkEdge(n.id, self, 'HELD_AT', 'held at', 'DIRECT',
        `Custody record — ${str(rec.custody_status) || 'in custody'}`,
        prov('corrections_records', str(rec.id), 'Custody Record', {
          source_institution: 'RCS', occurred_at: isoDate(rec.intake_date),
        }), isoDate(rec.intake_date)))
      found.push(n.id)
    }
  }
  return found
}

const expandCrime: Expander = async (ctx, acc, key, degree) => {
  // A crime node is the offence of one case — expanding the case covers it.
  const cn = await fetchCaseNode(ctx, acc, key, degree)
  if (!cn) return []
  acc.link(mkEdge(cn.id, nodeId('crime', key), 'CASE_CONCERNS_CRIME', 'concerns', 'DIRECT',
    'Offence recorded on the case file', cn.provenance[0]))
  return [cn.id]
}

const expandDocument: Expander = async (ctx, acc, key, degree) => {
  const reportId = key.split(':')[1]
  const report = ctx.index.reports.find(r => r.report_id === reportId)
  if (!report) return []
  const cn = await fetchCaseNode(ctx, acc, report.case_id, degree + 1)
  return cn ? [cn.id] : []
}

const expandEvent: Expander = async (ctx, acc, key, degree) => {
  const found: string[] = []
  if (key.startsWith('warrant:')) return found
  if (!ctx.access.canEvents) return found

  const { data } = await ctx.supabase
    .from('intelligence_events')
    .select('id, suspect_id, officer_id, institution, classification, source_tag, location_lat, location_lng, location_description, event_timestamp')
    .eq('id', key)
    .maybeSingle()
  if (!data) return found
  const e = data as Record<string, unknown>

  const d = canRead(ctx.access, 'event', {
    classification: str(e.classification) || null, institution: str(e.institution) || null,
  })
  if (!d.allowed) return found

  const p = prov('intelligence_events', key, 'Intelligence Event', {
    source_institution: str(e.institution) || null,
    occurred_at: isoDate(e.event_timestamp),
    classification: str(e.classification) || null,
  })

  if (e.suspect_id && ctx.access.canSuspects) {
    const entry = ctx.roster.byId.get(str(e.suspect_id))
    if (entry) {
      const n = await upsertRosterPerson(ctx, acc, entry, degree + 1)
      if (n) {
        acc.link(mkEdge(n.id, nodeId('event', key), 'SEEN_IN_EVENT', 'recorded in', 'DIRECT',
          'Intelligence event recorded against this person', p, isoDate(e.event_timestamp)))
        found.push(n.id)
      }
    }
  }
  if (e.officer_id) {
    const off = await upsertOfficer(ctx, acc, str(e.officer_id), degree + 1)
    if (off) {
      acc.link(mkEdge(nodeId('event', key), off.id, 'REPORTED_BY', 'reported by', 'DIRECT',
        'Officer who filed the intelligence event', p))
      found.push(off.id)
    }
  }
  return found
}

// ── shared person-node helpers ─────────────────────────────────────────────

async function upsertRosterPerson(
  ctx: IntelContext, acc: GraphAccumulator, entry: RosterEntry, degree: number,
): Promise<GraphNode | null> {
  const p = prov('suspects', entry.id, 'Suspect Registry Record', {
    source_institution: entry.owning_institution,
    reference: entry.ims_reference,
    classification: entry.clearance_level,
  })
  const base = mkNode('person', entry.id, entry.full_name || 'Unnamed person', {
    sublabel: entry.ims_reference,
    institutions: entry.owning_institution ? [entry.owning_institution] : [],
    classification: entry.clearance_level,
    provenance: [p], degree,
    properties: {
      full_name: entry.full_name,
      ims_reference: entry.ims_reference,
      status: entry.status,
      owning_institution: entry.owning_institution,
      clearance_level: entry.clearance_level,
    },
  })
  const d = canRead(ctx.access, 'suspect', {
    classification: entry.clearance_level, institution: entry.owning_institution,
  })
  if (!d.allowed) {
    const stub = acc.upsert(redactNode(base, d.reason))
    acc.markRestricted(stub.id)
    return stub
  }
  return acc.upsert(base)
}

/** Resolve a report person to a registry node, or mint a report-only node. */
async function personNodeForReportPerson(
  ctx: IntelContext, acc: GraphAccumulator, rp: ReportPerson, degree: number,
): Promise<GraphNode | null> {
  const nid = normalizeNid(str(rp.entry.national_id))
  const resolution = resolvePerson(ctx.roster, {
    name: rp.entry.full_name,
    nidHash: nid ? hashNid(nid) : null,
  })
  if (resolution) return upsertRosterPerson(ctx, acc, resolution.entry, degree)

  // No registry match and no usable name key means the record says "we do not
  // know who this is". Minting a node keyed on the literal text would merge
  // every unidentified person in the system into one entity, so no person node
  // is created — the case keeps the fact that it has an unidentified party.
  const nk = nameKey(rp.entry.full_name)
  if (!nk) return null

  const key = `rp:${nk}`
  return acc.upsert(mkNode('person', key, str(rp.entry.full_name), {
    sublabel: 'Not in suspect registry',
    institutions: rp.institution ? [rp.institution] : [],
    provenance: [prov('investigation_reports', rp.report_id, 'Investigation Report', {
      source_institution: rp.institution, reference: rp.case_reference,
      recorded_at: rp.recorded_at, classification: rp.classification,
    })],
    degree,
    properties: {
      full_name: str(rp.entry.full_name),
      registry_status: 'No suspect registry record',
    },
  }))
}

async function personNodeForProfile(
  ctx: IntelContext, acc: GraphAccumulator, profile: IndexedProfile, degree: number,
): Promise<GraphNode | null> {
  if (profile.suspect_id) {
    const entry = ctx.roster.byId.get(profile.suspect_id)
    if (entry) return upsertRosterPerson(ctx, acc, entry, degree)
  }
  if (!profile.person_name) return null
  const resolution = resolvePerson(ctx.roster, { name: profile.person_name })
  if (resolution) return upsertRosterPerson(ctx, acc, resolution.entry, degree)

  // Same rule as personNodeForReportPerson — a placeholder name is not an
  // identity and must not become a shared node.
  const nk = nameKey(profile.person_name)
  if (!nk) return null

  const key = `rp:${nk}`
  return acc.upsert(mkNode('person', key, profile.person_name, {
    sublabel: 'Not in suspect registry',
    institutions: profile.institution ? [profile.institution] : [],
    provenance: [prov('intelligence_events', profile.event_id, 'Community / Field Report', {
      source_institution: profile.institution, classification: profile.classification,
    })],
    degree,
    properties: { full_name: profile.person_name, registry_status: 'No suspect registry record' },
  }))
}

// ---------------------------------------------------------------------------
// Dispatch + traversal
// ---------------------------------------------------------------------------

const EXPANDERS: Record<EntityType, Expander> = {
  person: expandPerson,
  case: expandCase,
  crime: expandCrime,
  location: expandLocation,
  phone: expandPhone,
  email: expandEmail,
  nid: expandNid,
  vehicle: expandVehicle,
  organization: expandOrganization,
  document: expandDocument,
  officer: expandOfficer,
  event: expandEvent,
}

/**
 * Expand one node in place — used by the "expand this node" interaction in the
 * graph UI, which asks for one more hop around a node the user clicked.
 */
export async function expandOne(
  ctx: IntelContext, acc: GraphAccumulator, id: string, degree = 0,
): Promise<string[]> {
  const parsed = parseNodeId(id)
  if (!parsed) return []
  const expander = EXPANDERS[parsed.type]
  if (!expander) return []
  try {
    return await expander(ctx, acc, parsed.key, degree)
  } catch (err) {
    console.error(`[intel/graph] expander ${parsed.type} failed for ${id}`, err)
    return []
  }
}

/**
 * Breadth-first expansion from a subject node.
 *
 * Depth is capped at MAX_DEPTH and the accumulator enforces node/edge budgets,
 * so the worst case is bounded regardless of how connected the subject is. When
 * a budget is hit the result is flagged `truncated` and the UI offers to expand
 * specific nodes instead of widening everything.
 */
export async function buildIntelGraph(
  ctx: IntelContext,
  subjectId: string,
  opts: BuildOptions = {},
): Promise<IntelGraph> {
  const depth = Math.min(MAX_DEPTH, Math.max(1, opts.depth ?? DEFAULT_DEPTH))
  const acc = new GraphAccumulator(opts.maxNodes ?? DEFAULT_MAX_NODES, opts.maxEdges ?? DEFAULT_MAX_EDGES)

  const visited = new Set<string>()
  let frontier = [subjectId]

  for (let d = 0; d < depth; d++) {
    const next: string[] = []
    for (const id of frontier) {
      if (visited.has(id)) continue
      visited.add(id)
      if (acc.full) { acc.truncated = true; break }
      const discovered = await expandOne(ctx, acc, id, d)
      for (const nid of discovered) {
        if (!visited.has(nid)) next.push(nid)
      }
    }
    if (acc.full) { acc.truncated = true; break }
    // Deduplicate the next frontier — hub nodes are reached many times per hop.
    frontier = [...new Set(next)]
    if (frontier.length === 0) break
  }

  const nodes = [...acc.nodes.values()]
  const edges = [...acc.edges.values()]

  return {
    nodes,
    edges,
    geo: [...acc.geo.values()],
    timeline: [...acc.timeline.values()].sort((a, b) => a.at.localeCompare(b.at)),
    correlations: [],
    restricted_count: acc.restricted.size,
    truncated: acc.truncated,
    subject_id: acc.nodes.has(subjectId) ? subjectId : null,
    generated_at: new Date().toISOString(),
  }
}
