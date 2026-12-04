// ---------------------------------------------------------------------------
// Intelligence layer — shared entity/relationship model
//
// The intelligence layer NEVER owns data. Every node and edge it produces is
// derived at query time from records that already live in the operational
// tables (suspects, cases, case_suspects, warrants, corrections_records,
// intelligence_events, investigation_reports, location_records, alerts).
//
// That is a hard architectural rule: a relationship is a *view* over source
// records, so it always carries a `provenance` back to the row it came from and
// it can never drift from the source. Nothing here is written back to the
// operational tables.
// ---------------------------------------------------------------------------

/** Every entity kind the graph can render. */
export type EntityType =
  | 'person'
  | 'case'
  | 'crime'
  | 'location'
  | 'phone'
  | 'email'
  | 'nid'
  | 'vehicle'
  | 'organization'
  | 'document'
  | 'officer'
  | 'event'

export const ENTITY_TYPES: EntityType[] = [
  'person', 'case', 'crime', 'location', 'phone', 'email',
  'nid', 'vehicle', 'organization', 'document', 'officer', 'event',
]

/**
 * How much the system is willing to assert about a link.
 *
 * DIRECT   — a foreign key or an explicit field in one source row states it
 *            (case_suspects.suspect_id, corrections_records.case_id, …).
 * INFERRED — two records share a normalized identifier or a name key and the
 *            system believes they refer to the same thing. This is a lead, not
 *            a fact, and the UI must always label it as such.
 */
export type Confidence = 'DIRECT' | 'INFERRED'

/** Where a node or edge came from — always populated, never guessed. */
export interface Provenance {
  /** Operational table the fact was read from. */
  source_table: string
  /** Primary key of the row in that table (composite keys are joined by ':'). */
  source_id: string
  /** Institution that owns/recorded the row, when the row says so. */
  source_institution?: string | null
  /** Human label for the kind of record ("Investigation Report", "Custody Record"). */
  record_type: string
  /** Case/IMS/warrant reference the record carries, when it has one. */
  reference?: string | null
  /** When the row was written. */
  recorded_at?: string | null
  /** When the real-world event happened, if different from recorded_at. */
  occurred_at?: string | null
  /** Last mutation timestamp on the row. */
  updated_at?: string | null
  /** Clearance level attached to the row, if it carries one. */
  classification?: string | null
}

/** A single fact on an entity, carrying its own provenance. */
export interface Attribute {
  label: string
  value: string
  provenance: Provenance
}

export interface GraphNode {
  /** Stable synthetic id — `${type}:${naturalKey}`. Deterministic across calls. */
  id: string
  type: EntityType
  /** Primary display label. */
  label: string
  /** Secondary line (IMS ref, case number, normalized identifier…). */
  sublabel?: string | null
  /** Institutions that hold at least one record contributing to this node. */
  institutions: string[]
  /** Highest clearance level seen on any contributing record. */
  classification?: string | null
  /** Type-specific summary fields for the detail panel. */
  properties: Record<string, string | number | null>
  /** Every source record that contributed to this node. */
  provenance: Provenance[]
  /**
   * True when the caller may not read the underlying record. The node still
   * appears in the graph (so the investigator knows a connection exists) but
   * carries no identifying detail — spec §12.
   */
  restricted?: boolean
  /** Set when restricted, explains what is being withheld. */
  restricted_reason?: string | null
  /** Earliest / latest timestamps across contributing records. */
  first_seen?: string | null
  last_seen?: string | null
  /** How many hops from the search subject this node was discovered at. */
  degree?: number
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  /** Machine label, e.g. 'SUSPECT_IN_CASE', 'SHARES_PHONE'. */
  type: string
  /** Human label rendered on the edge, e.g. 'suspect in'. */
  label: string
  confidence: Confidence
  /** Plain-language reason the link exists — shown verbatim in the UI. */
  basis: string
  provenance: Provenance
  occurred_at?: string | null
}

/** A point that can be drawn on the crime map. */
export interface GeoPoint {
  id: string
  /** Node this location belongs to, so map ↔ graph selection stays in sync. */
  node_id: string
  /** Node the location is *about* (the person/case), for "show on map". */
  subject_node_id?: string | null
  lat: number
  lng: number
  label: string
  /** Drives marker symbology — spec §8 wants distinct symbols per event kind. */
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

export type GeoKind =
  | 'CRIME_SCENE'
  | 'INCIDENT'
  | 'RESIDENCE'
  | 'WORKPLACE'
  | 'CUSTODY'
  | 'SIGHTING'
  | 'REPORT'
  | 'BIRTHPLACE'
  | 'CASE'
  | 'OTHER'

/** One dated thing that happened to the subject — spec §7. */
export interface TimelineEvent {
  id: string
  node_id: string
  /** ISO timestamp. Entries without a usable date are dropped, not faked. */
  at: string
  title: string
  detail?: string | null
  kind: TimelineKind
  institution?: string | null
  /** Location label, when the event has one. */
  location?: string | null
  /** Links the timeline row back to a map marker. */
  geo_id?: string | null
  provenance: Provenance
  confidence: Confidence
}

export type TimelineKind =
  | 'REGISTRATION'
  | 'CASE'
  | 'CRIME'
  | 'WARRANT'
  | 'CUSTODY'
  | 'RELEASE'
  | 'SIGHTING'
  | 'REPORT'
  | 'ALERT'
  | 'DOCUMENT'
  | 'OTHER'

/** A surfaced lead — never an accusation. Spec §13. */
export interface Correlation {
  id: string
  /** Short machine kind, e.g. 'SHARED_PHONE'. */
  kind: string
  /** Investigator-facing sentence. */
  headline: string
  detail: string
  /** LOW | MEDIUM | HIGH — how unusual the pattern is, not how criminal it is. */
  strength: 'LOW' | 'MEDIUM' | 'HIGH'
  /** Nodes the investigator should look at next. */
  node_ids: string[]
  provenance: Provenance[]
}

/** The full result of an intelligence query. */
export interface IntelGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  geo: GeoPoint[]
  timeline: TimelineEvent[]
  correlations: Correlation[]
  /** Nodes that exist but were withheld, counted for the "restricted" notice. */
  restricted_count: number
  /** Set when expansion hit a cap, so the UI can offer "expand further". */
  truncated: boolean
  subject_id: string | null
  generated_at: string
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** What kind of identifier the user typed — drives which lookups run. */
export type QueryKind =
  | 'name'
  | 'nid'
  | 'passport'
  | 'phone'
  | 'email'
  | 'case_reference'
  | 'ims_reference'
  | 'vehicle'
  | 'location'
  | 'date'
  | 'free'

export interface SearchHit {
  node: GraphNode
  /** 0–1. Exact identifier matches score 1, fuzzy name matches score lower. */
  score: number
  /** Why this row matched, e.g. "National ID exact match". */
  matched_on: string
  match_kind: QueryKind
}

export interface SearchFilters {
  institution?: string | null
  case_status?: string | null
  crime_type?: string | null
  person_role?: string | null
  date_from?: string | null
  date_to?: string | null
  province?: string | null
  district?: string | null
  sector?: string | null
  cell?: string | null
  village?: string | null
  entity_types?: EntityType[] | null
  record_type?: string | null
}

// ---------------------------------------------------------------------------
// Node id helpers — deterministic so the same entity always gets the same id
// across separate requests, which is what lets the client cache and merge.
// ---------------------------------------------------------------------------

export function nodeId(type: EntityType, key: string): string {
  return `${type}:${key}`
}

export function parseNodeId(id: string): { type: EntityType; key: string } | null {
  const idx = id.indexOf(':')
  if (idx <= 0) return null
  const type = id.slice(0, idx) as EntityType
  if (!ENTITY_TYPES.includes(type)) return null
  return { type, key: id.slice(idx + 1) }
}

export function edgeId(source: string, target: string, type: string): string {
  return `${source}|${type}|${target}`
}
