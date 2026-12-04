import { api } from '@/lib/api'

// ---------------------------------------------------------------------------
// Client-side intelligence API + shared view types.
//
// The graph model types are re-declared here rather than imported from
// lib/intel/types.ts because that module is server-only in spirit (its
// siblings pull in node:crypto and the service-role Supabase client). Keeping a
// plain structural copy on the client keeps the bundle free of server code
// while staying wire-compatible — these are the exact shapes the routes emit.
// ---------------------------------------------------------------------------

export type EntityType =
  | 'person' | 'case' | 'crime' | 'location' | 'phone' | 'email'
  | 'nid' | 'vehicle' | 'organization' | 'document' | 'officer' | 'event'

export type Confidence = 'DIRECT' | 'INFERRED'

export interface Provenance {
  source_table: string
  source_id: string
  source_institution?: string | null
  record_type: string
  reference?: string | null
  recorded_at?: string | null
  occurred_at?: string | null
  updated_at?: string | null
  classification?: string | null
}

export interface GraphNode {
  id: string
  type: EntityType
  label: string
  sublabel?: string | null
  institutions: string[]
  classification?: string | null
  properties: Record<string, string | number | null>
  provenance: Provenance[]
  restricted?: boolean
  restricted_reason?: string | null
  first_seen?: string | null
  last_seen?: string | null
  degree?: number
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  type: string
  label: string
  confidence: Confidence
  basis: string
  provenance: Provenance
  occurred_at?: string | null
}

export type GeoKind =
  | 'CRIME_SCENE' | 'INCIDENT' | 'RESIDENCE' | 'WORKPLACE' | 'CUSTODY'
  | 'SIGHTING' | 'REPORT' | 'BIRTHPLACE' | 'CASE' | 'OTHER'

export interface GeoPoint {
  id: string
  node_id: string
  subject_node_id?: string | null
  lat: number
  lng: number
  label: string
  kind: GeoKind
  province?: string | null
  district?: string | null
  sector?: string | null
  cell?: string | null
  village?: string | null
  occurred_at?: string | null
  institution?: string | null
  provenance: Provenance
}

export type TimelineKind =
  | 'REGISTRATION' | 'CASE' | 'CRIME' | 'WARRANT' | 'CUSTODY' | 'RELEASE'
  | 'SIGHTING' | 'REPORT' | 'ALERT' | 'DOCUMENT' | 'OTHER'

export interface TimelineEvent {
  id: string
  node_id: string
  at: string
  title: string
  detail?: string | null
  kind: TimelineKind
  institution?: string | null
  location?: string | null
  geo_id?: string | null
  provenance: Provenance
  confidence: Confidence
}

export interface Correlation {
  id: string
  kind: string
  headline: string
  detail: string
  strength: 'LOW' | 'MEDIUM' | 'HIGH'
  node_ids: string[]
  provenance: Provenance[]
}

export interface IntelGraphResponse {
  nodes: GraphNode[]
  edges: GraphEdge[]
  geo: GeoPoint[]
  timeline: TimelineEvent[]
  correlations: Correlation[]
  restricted_count: number
  restricted_notice?: string | null
  truncated: boolean
  subject_id: string | null
  generated_at: string
  depth?: number
  resolved_from?: string | null
  message?: string
}

export type QueryKind =
  | 'name' | 'nid' | 'passport' | 'phone' | 'email' | 'case_reference'
  | 'ims_reference' | 'vehicle' | 'location' | 'date' | 'free'

export interface SearchHit {
  node: GraphNode
  score: number
  matched_on: string
  match_kind: QueryKind
}

export interface IntelSearchResponse {
  hits: SearchHit[]
  kinds: QueryKind[]
  total: number
  restricted_count: number
  restricted_notice?: string | null
  query: string
}

export interface RelatedGroup {
  relationship: string
  label: string
  confidence: Confidence
  items: {
    node: GraphNode
    basis: string
    confidence: Confidence
    occurred_at: string | null
    provenance: Provenance
  }[]
}

// ── Extended civil profile (spec §11, §12, §16, §17) ───────────────────────

export type FieldSource = 'SOURCE' | 'TEST_DATA' | 'REGISTRY'

export interface ProfileField {
  key: string
  label: string
  value: string | null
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
  data_source: string | null
  test_data_fields: number
  source_references: string[]
  store_unavailable: boolean
  provenance: Provenance | null
}

export interface EntityResponse {
  entity: GraphNode
  restricted: boolean
  message?: string
  reason?: string | null
  /** Full civil profile — present for registry persons only. */
  profile?: PersonProfile | null
  related: RelatedGroup[]
  timeline: TimelineEvent[]
  geo: GeoPoint[]
  sources: Provenance[]
  restricted_count?: number
  restricted_notice?: string | null
  generated_at?: string
}

export interface IntelMapResponse {
  mode: 'subject' | 'overview'
  subject_id: string | null
  points: GeoPoint[]
  nodes: GraphNode[]
  total: number
  generated_at: string
}

export interface IntelReportSummary {
  id: string
  report_number: string
  subject_node_id: string
  subject_type: string
  subject_label: string
  investigator_id: string | null
  investigator_name: string | null
  investigator_badge: string | null
  institution: string | null
  classification: string
  case_reference: string | null
  status: 'DRAFT' | 'FINAL'
  finalised_at: string | null
  created_at: string
  updated_at: string
}

export interface IntelReport extends IntelReportSummary {
  investigator_rank: string | null
  investigator_phone: string | null
  assessment: string | null
  conclusion: string | null
  recommendations: string | null
  payload: {
    subject: GraphNode
    graph: { nodes: GraphNode[]; edges: GraphEdge[] }
    geo: GeoPoint[]
    timeline: TimelineEvent[]
    correlations: Correlation[]
    filters: Record<string, string>
    depth: number
    restricted_count: number
    truncated: boolean
    graph_image?: string | null
    map_image?: string | null
    signature?: string | null
    generated_at: string
  }
}

export interface IntelFilters {
  institution?: string
  case_status?: string
  crime_type?: string
  person_role?: string
  date_from?: string
  date_to?: string
  province?: string
  district?: string
  sector?: string
  cell?: string
  village?: string
  entity_types?: string
  record_type?: string
}

/** Drop empty values so they never reach the query string. */
function clean(f: IntelFilters | undefined): Record<string, string> {
  if (!f) return {}
  return Object.fromEntries(
    Object.entries(f).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
  ) as Record<string, string>
}

/**
 * Serialise query params with EVERY reserved character percent-encoded.
 *
 * Node ids are `type:uuid` — `person:2a8d…`. Axios leaves `:` unescaped because
 * RFC 3986 permits it in a query value, and Java accepts it happily. The Next
 * rewrite proxy in front of the backend does not: a raw colon in the query makes
 * it stall for **exactly 30 seconds** before answering, and the request usually
 * surfaces as a 500 first. Measured against this build:
 *
 *     raw colon   via proxy 30.0s   direct to Java 3.6s
 *     encoded %3A via proxy  2.4s   direct to Java 2.6s
 *
 * Every entity id in this module goes through a query param, so the encoding is
 * applied to all of them rather than to `subject` alone.
 */
const encodeParams = (params: Record<string, unknown>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')

export const intelApi = {
  search: (q: string, filters?: IntelFilters, limit = 40) =>
    // One search fans out across every identifier the system holds, and on a cold
    // backend it also waits for the roster and source index to be built for the first
    // time. The 15s default was the only intel call left unraised, and it was the one
    // that failed — the rest of the workspace kept working, so search alone looked broken.
    api.get<IntelSearchResponse>('/intel/search', {
      params: { q, limit, ...clean(filters) },
      timeout: 30000,
    }),

  graph: (opts: { subject?: string; q?: string; depth?: number; max_nodes?: number; filters?: IntelFilters }) =>
    // Query string built by hand so the node id's colon is encoded — see
    // encodeParams. Passing these through axios `params` costs 30 seconds.
    api.get<IntelGraphResponse>(`/intel/graph?${encodeParams({
      ...(opts.subject ? { subject: opts.subject } : {}),
      ...(opts.q ? { q: opts.q } : {}),
      ...(opts.depth ? { depth: opts.depth } : {}),
      ...(opts.max_nodes ? { max_nodes: opts.max_nodes } : {}),
      ...clean(opts.filters),
    })}`, {
      // Graph expansion touches many tables; the 15s default is tight for a
      // deep expansion on a well-connected subject.
      timeout: 45000,
    }),

  entity: (id: string, filters?: IntelFilters) =>
    api.get<EntityResponse>(`/intel/entity?${encodeParams({ id, ...clean(filters) })}`, { timeout: 30000 }),

  expand: (id: string, filters?: IntelFilters, hops = 1) =>
    api.get<IntelGraphResponse>(`/intel/expand?${encodeParams({ id, hops, ...clean(filters) })}`,
      { timeout: 30000 }),

  map: (opts: { subject?: string; depth?: number; limit?: number; filters?: IntelFilters }) =>
    api.get<IntelMapResponse>(`/intel/map?${encodeParams({
      ...(opts.subject ? { subject: opts.subject } : {}),
      ...(opts.depth ? { depth: opts.depth } : {}),
      ...(opts.limit ? { limit: opts.limit } : {}),
      ...clean(opts.filters),
    })}`, { timeout: 45000 }),

  listReports: (mine = true, limit = 50) =>
    api.get<{ reports: IntelReportSummary[]; total: number }>('/intel/reports', {
      params: { mine, limit },
    }),

  getReport: (id: string) => api.get<IntelReport>(`/intel/reports/${id}`),

  generateReport: (body: {
    subject: string
    depth?: number
    classification?: string
    case_reference?: string
    assessment?: string
    conclusion?: string
    recommendations?: string
    investigator_rank?: string
    investigator_phone?: string
    signature?: string
    graph_image?: string
    map_image?: string
    filters?: IntelFilters
    status?: 'DRAFT' | 'FINAL'
  }) => api.post<IntelReport>('/intel/reports', body, { timeout: 60000 }),

  updateReport: (id: string, body: Partial<{
    assessment: string
    conclusion: string
    recommendations: string
    case_reference: string
    status: 'FINAL'
    signature: string
    graph_image: string
    map_image: string
  }>) => api.put<IntelReport>(`/intel/reports/${id}`, body, { timeout: 60000 }),

  deleteReport: (id: string) => api.delete(`/intel/reports/${id}`),
}

// ---------------------------------------------------------------------------
// Presentation helpers shared by the graph, map, timeline and panels
// ---------------------------------------------------------------------------

/** One colour per entity type, used by every view so a node reads the same everywhere. */
export const ENTITY_COLOR: Record<EntityType, string> = {
  person:       '#38bdf8',
  case:         '#a78bfa',
  crime:        '#f87171',
  location:     '#34d399',
  phone:        '#fbbf24',
  email:        '#fb923c',
  nid:          '#e879f9',
  vehicle:      '#22d3ee',
  organization: '#94a3b8',
  document:     '#cbd5e1',
  officer:      '#60a5fa',
  event:        '#f472b6',
}

export const ENTITY_LABEL: Record<EntityType, string> = {
  person: 'Person',
  case: 'Case',
  crime: 'Crime',
  location: 'Location',
  phone: 'Telephone',
  email: 'Email',
  nid: 'National ID',
  vehicle: 'Vehicle',
  organization: 'Organization',
  document: 'Document',
  officer: 'Officer',
  event: 'Event',
}

export const GEO_KIND_COLOR: Record<GeoKind, string> = {
  CRIME_SCENE: '#ef4444',
  INCIDENT:    '#f97316',
  RESIDENCE:   '#34d399',
  WORKPLACE:   '#22d3ee',
  CUSTODY:     '#a78bfa',
  SIGHTING:    '#fbbf24',
  REPORT:      '#38bdf8',
  BIRTHPLACE:  '#94a3b8',
  CASE:        '#c084fc',
  OTHER:       '#cbd5e1',
}

export const GEO_KIND_LABEL: Record<GeoKind, string> = {
  CRIME_SCENE: 'Crime scene',
  INCIDENT:    'Incident',
  RESIDENCE:   'Residence',
  WORKPLACE:   'Workplace',
  CUSTODY:     'Custody',
  SIGHTING:    'Sighting',
  REPORT:      'Field report',
  BIRTHPLACE:  'Place of birth',
  CASE:        'Case location',
  OTHER:       'Other location',
}

export const TIMELINE_KIND_COLOR: Record<TimelineKind, string> = {
  REGISTRATION: '#94a3b8',
  CASE:         '#a78bfa',
  CRIME:        '#f87171',
  WARRANT:      '#fb923c',
  CUSTODY:      '#c084fc',
  RELEASE:      '#34d399',
  SIGHTING:     '#fbbf24',
  REPORT:       '#38bdf8',
  ALERT:        '#ef4444',
  DOCUMENT:     '#cbd5e1',
  OTHER:        '#64748b',
}

export const CLASSIFICATION_CLS: Record<string, string> = {
  UNCLASSIFIED: 'text-slate-300 bg-slate-800',
  CONFIDENTIAL: 'text-sky-300 bg-sky-950',
  SECRET:       'text-amber-300 bg-amber-950',
  TOP_SECRET:   'text-red-300 bg-red-950',
}

/** Human-readable field name for the detail panel. */
export function prettyKey(key: string): string {
  // `ims_reference` is the column name; what a person reads is "File reference".
  // Deliberately NOT "Sentinel reference" — the stored value is
  // RWA-IMS-2026-NNNNN, and a label must not describe the data as saying
  // something it does not.
  if (key === 'ims_reference') return 'File reference'
  return key
    .replace(/_/g, ' ')
    .replace(/\bnid\b/i, 'NID')
    .replace(/\bgps\b/i, 'GPS')
    .replace(/^./, c => c.toUpperCase())
}

/** Short, safe date rendering — the API sends plenty of nullable dates. */
export function shortDate(v?: string | null): string {
  if (!v) return '—'
  const d = new Date(v)
  if (isNaN(d.getTime())) return String(v)
  return d.toISOString().slice(0, 10)
}

export function dateTime(v?: string | null): string {
  if (!v) return '—'
  const d = new Date(v)
  if (isNaN(d.getTime())) return String(v)
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`
}

export function parseNodeId(id: string): { type: EntityType; key: string } | null {
  const i = id.indexOf(':')
  if (i <= 0) return null
  return { type: id.slice(0, i) as EntityType, key: id.slice(i + 1) }
}
