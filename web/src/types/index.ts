export type Institution =
  | 'NISS' | 'RNP' | 'RIB' | 'RDF' | 'RCS' | 'VILLAGE_LEADER'
  // Foreign-origin records are owned by INTERNATIONAL rather than by any Rwandan
  // service — it is the institution_type the INTERPOL liaison files under.
  | 'INTERNATIONAL' | 'SYSTEM'

export type UserRole =
  | 'NISS_DIRECTOR' | 'NISS_OFFICER' | 'SIEM_ANALYST'
  | 'RNP_COMMANDER' | 'RNP_DETECTIVE' | 'RNP_PATROL'
  | 'RIB_INVESTIGATOR' | 'RIB_ANALYST'
  | 'RDF_COMMANDER' | 'RDF_BORDER_OFFICER'
  | 'RCS_SUPERINTENDENT' | 'RCS_OFFICER'
  | 'VILLAGE_LEADER'
  | 'INTERPOL_OFFICER'
  | 'SYSTEM_ADMIN'

export type ClearanceLevel = 'TOP_SECRET' | 'SECRET' | 'CONFIDENTIAL' | 'UNCLASSIFIED'

export type SourceTag =
  | 'CCTV_NODE' | 'FACE_SCAN' | 'NID_SCAN' | 'NID_MANUAL'
  | 'INTERPOL_FEED' | 'PARTNER_QUERY' | 'OFFICER_REPORT' | 'SYSTEM_ALERT' | 'GPS_TRACKER'

export type SuspectStatus =
  | 'WANTED' | 'ACTIVE' | 'IN_CUSTODY' | 'ARRESTED'
  | 'CONVICTED' | 'RELEASED' | 'DECEASED' | 'INTERPOL_FLAGGED' | 'CLEARED'

export type AlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

// ─── National register record types (national_register_migration.sql) ────────

/**
 * The discriminator that lets one query span every kind of adverse record the
 * register holds. Used by the clearance check and the reporting engine to name
 * what a hit is, without each caller hardcoding a table list.
 */
export type RegisterRecordType =
  | 'DESERTION'
  | 'TRANSIT'
  | 'CONVOCATION_NONCOMPLIANCE'
  | 'COMMUNITY_THREAT'
  | 'NATIONAL_SECURITY'
  | 'CRIMINAL_CASE'

/** CLEARED = the declaration was withdrawn. RETURNED = came back voluntarily. */
export type DesertionStatus =
  | 'DESERTED' | 'RETURNED' | 'APPREHENDED' | 'DECEASED' | 'CLEARED'

export type TransitStatus = 'PLANNED' | 'IN_TRANSIT' | 'ARRIVED' | 'ABORTED'

/**
 * `NON_COMPLIANT` is derived at query time from `report_by` + status, not
 * materialised by a scheduler. `CLEARED_INNOCENT` is the status a row passes
 * through immediately before deletion.
 */
export type ConvocationStatus =
  | 'ISSUED' | 'COMPLIED' | 'NON_COMPLIANT' | 'CLEARED_INNOCENT' | 'ESCALATED_TO_CASE'

export type PersonMediaType = 'FACE' | 'ID_DOCUMENT' | 'PASSPORT' | 'SCENE' | 'OTHER'

export type MediaCaptureSource = 'MOBILE_CAMERA' | 'UPLOAD' | 'EDGE_NODE'

/**
 * An officer who left service without authority. `institution` is the one they
 * deserted FROM and is also the write scope — an institution may only record
 * its own desertions.
 */
export interface ServiceDesertion {
  id: string
  suspect_id: string
  /** Joined from suspects for display; not a column on the table. */
  suspect_name?: string
  ims_reference?: string
  institution: Institution
  service_number?: string | null
  /** `service_rank`, not `rank` — RANK() is a window function. */
  service_rank?: string | null
  unit?: string | null
  duty_station?: string | null
  province?: string | null
  district?: string | null
  sector?: string | null
  last_seen_on_duty?: string | null
  declared_deserted_at: string
  /** The field that turns a personnel matter into a public-safety one. */
  weapon_taken: boolean
  weapon_description?: string | null
  equipment_taken?: unknown[]
  circumstances?: string | null
  status: DesertionStatus
  resolution_notes?: string | null
  resolved_at?: string | null
  resolved_by?: string | null
  clearance_level: ClearanceLevel
  recorded_by?: string | null
  created_at: string
  updated_at: string
  /** Joined from the registry for display. */
  suspect_status?: SuspectStatus
  /**
   * Derived at read time, never stored — a stored counter would be wrong the day
   * after it was written. Null once the record is resolved.
   */
  days_outstanding?: number | null
}

/** A recorded journey. Origin and destination are recorded, not sensed. */
export interface TransitRecord {
  id: string
  suspect_id: string
  suspect_name?: string
  ims_reference?: string
  institution: Institution
  origin_province?: string | null
  origin_district?: string | null
  origin_sector?: string | null
  origin_description?: string | null
  origin_lat?: number | null
  origin_lng?: number | null
  destination_province?: string | null
  destination_district?: string | null
  destination_sector?: string | null
  destination_description?: string | null
  destination_lat?: number | null
  destination_lng?: number | null
  mode_of_travel?: string | null
  carrier_name?: string | null
  vehicle_plate?: string | null
  departure_at: string
  expected_arrival_at?: string | null
  actual_arrival_at?: string | null
  purpose?: string | null
  escorting_officer_id?: string | null
  /** 1-5, same scale as `suspects.threat_level` so the two are comparable. */
  risk_assessment?: number | null
  risk_notes?: string | null
  /** Stored, not re-derived, so a historical report does not shift with the register. */
  adverse_record_found: boolean
  status: TransitStatus
  clearance_level: ClearanceLevel
  recorded_by?: string | null
  created_at: string
  updated_at: string
  /** Joined from the registry for display. */
  suspect_status?: SuspectStatus
  /**
   * What the register held against this person AT THE MOMENT OF RECORDING.
   *
   * Present only on the create response. Deliberately not replayed on later
   * reads: the finding was true when the journey was recorded, and re-deriving
   * it weeks later would rewrite history — a person since cleared would appear
   * to have been clear at the checkpoint too.
   */
  adverse_check?: {
    adverse: boolean
    severity: 'NONE' | 'HIGH' | 'CRITICAL'
    kinds: string[]
    reasons: string[]
  } | null
}

/** A RIB summons and what became of it. */
export interface ConvocationRecord {
  id: string
  suspect_id: string
  suspect_name?: string
  ims_reference?: string
  institution: Institution
  issuing_office: string
  convocation_reference: string
  issued_at: string
  /** The date the person must present themselves by. Drives the overdue derivation. */
  report_by: string
  delivery_method?: string | null
  service_proof?: string | null
  subject_matter?: string | null
  status: ConvocationStatus
  appeared_at?: string | null
  case_id?: string | null
  cleared_at?: string | null
  cleared_by?: string | null
  clearance_reason?: string | null
  clearance_level: ClearanceLevel
  province?: string | null
  district?: string | null
  sector?: string | null
  recorded_by?: string | null
  created_at: string
  updated_at: string
  /**
   * Derived server-side in UTC from `report_by`, never stored.
   *
   * A materialised flag would need a scheduler to keep it true, and a scheduler
   * that stopped running would silently clear every outstanding summons in the
   * country — the failure would look like good news on the dashboard.
   */
  is_overdue?: boolean
  days_overdue?: number | null
  /**
   * What the register reports at a checkpoint: `NON_COMPLIANT` for an ISSUED
   * summons whose reporting date has passed, otherwise the stored status. Use
   * this, not `status`, when showing whether somebody is currently outstanding.
   */
  effective_status?: ConvocationStatus
}

/**
 * A stored photograph or scanned document.
 *
 * Rows hold a bucket + object path, never bytes and never a public URL — the
 * `person-media` bucket is private, so reads go through a signed URL minted
 * after an authorisation check.
 */
export interface PersonMedia {
  id: string
  suspect_id: string
  media_type: PersonMediaType
  capture_source: MediaCaptureSource
  storage_bucket: string
  storage_path: string
  mime_type?: string | null
  size_bytes?: number | null
  /** SHA-256 of the file: dedupe, tamper detection, and a subject-free audit handle. */
  sha256?: string | null
  is_primary: boolean
  captured_by?: string | null
  captured_at: string
  clearance_level: ClearanceLevel
  notes?: string | null
  created_at: string
  updated_at: string
  /** Short-lived signed URL, issued per request. Never persisted. */
  signed_url?: string | null
}

/**
 * Community report lifecycle. `DISMISSED` is not a delete: a report that turns
 * out to be a neighbour dispute is itself intelligence about the reporter.
 */
export type CommunityThreatStatus =
  | 'REPORTED' | 'UNDER_REVIEW' | 'ACTIONED' | 'DISMISSED' | 'ESCALATED_TO_CASE'

/**
 * A village leader's community insecurity report, as a first-class register
 * record rather than a JSON blob on an intelligence event (P07, mandate 2f).
 *
 * `intelligence_event_id` stays populated: the event remains what the intel
 * graph, the alert feed and the 360° profile traverse. This record is the
 * queryable, filterable, escalatable half.
 */
export interface CommunityThreatRecord {
  id: string
  suspect_id: string
  /** Joined from suspects for display; not a column on the table. */
  suspect_name?: string
  ims_reference?: string
  intelligence_event_id?: string | null
  reporter_id?: string | null
  /** Joined for display. */
  reporter_name?: string | null
  institution: Institution
  insecurity_type: string
  description: string
  /** The name as the reporter gave it, which is not always the registry name. */
  person_name?: string | null
  /** ••••1234. The plaintext is hashed into the registry and discarded. */
  masked_national_id?: string | null
  /** The 20-field civil profile as submitted — provenance, not identity. */
  person_profile?: Record<string, unknown>
  file_urls?: string[]
  province?: string | null
  district?: string | null
  sector?: string | null
  cell?: string | null
  village?: string | null
  location_lat?: number | null
  location_lng?: number | null
  location_description?: string | null
  matched_existing_record: boolean
  resolution_method?: string | null
  identity_fields_filled?: string[]
  profile_fields_written?: string[]
  /** Set when the reported person already carries an adverse register record. */
  escalated: boolean
  escalation_reasons?: string[]
  escalated_at?: string | null
  status: CommunityThreatStatus
  reviewed_by?: string | null
  reviewed_at?: string | null
  review_notes?: string | null
  case_id?: string | null
  clearance_level: ClearanceLevel
  /** Provenance label P13 trains on. Always `COMMUNITY_REPORT` for this table. */
  signal_source: string
  reported_at: string
  created_at: string
  updated_at: string
  /** Joined from the registry for display. */
  suspect_status?: SuspectStatus
  threat_level?: number | null
}

/**
 * One person as a village leader may see them: status only, never institutional
 * detail, never a case, never a name they did not themselves report.
 */
export interface VillageRegisterEntry {
  suspect_id: string
  full_name: string
  status: SuspectStatus
  threat_level: number
  /** How many of the caller's own reports name this person. */
  report_count: number
  last_reported_at: string
  /** True when the person carries an adverse record elsewhere in the register. */
  flagged: boolean
}

export interface AuthUser {
  id: string
  badge_number: string
  full_name: string
  institution: Institution
  role: UserRole
  clearance_level: ClearanceLevel
  session_id: string
  exp: number
  has_accepted_policies?: boolean
  /**
   * True while the account still stands on a password an administrator issued.
   *
   * That password authenticated this one session and will not authenticate another,
   * so the shell sends the holder to /set-password and keeps them there. Optional
   * because a token minted before the claim existed simply will not carry it, and
   * `undefined` has to read as "no requirement" rather than trapping every operator
   * holding an older token.
   */
  must_change_password?: boolean
}

export interface TokenResponse {
  access_token: string
  refresh_token: string
  token_type: 'bearer'
  expires_in: number
  user: AuthUser
}

export interface Suspect {
  id: string
  ims_reference: string
  full_name: string
  /** First alias only — kept for existing callers; prefer `aliases`. */
  alias?: string
  /** Every recorded alias, straight from the `suspects.aliases` text[] column. */
  aliases?: string[]
  status: SuspectStatus
  /** Nullable in the database — not every suspect has been scored. */
  threat_level: number | null
  nationality: string
  date_of_birth?: string
  physical_description?: string
  known_associates?: string[]
  institution_classification: Institution
  clearance_required: ClearanceLevel
  created_at: string
  updated_at: string
}

export interface IntelligenceEvent {
  id: string
  source_tag: SourceTag
  suspect_id?: string
  suspect_name?: string
  suspect_status?: string
  suspect_threat_level?: number
  suspect_ims_reference?: string
  institution?: string
  ims_reference?: string
  reporting_officer_id?: string
  camera_node_id?: string
  confidence_score?: number
  criminal_record_found: boolean
  alert_generated: boolean
  location_lat?: number
  location_lng?: number
  location_description?: string
  notes?: string
  created_at: string
}

export interface Alert {
  id: string
  severity: AlertSeverity
  title: string
  message: string
  source_tag: SourceTag
  suspect_id?: string
  suspect_name?: string
  event_id?: string
  is_read: boolean
  read_by?: string | null
  read_at?: string | null
  requires_action: boolean
  target_institutions?: string[] | null
  created_at: string
}


export interface DashboardStats {
  total_suspects: number
  wanted_count: number
  in_custody_count: number
  active_warrants: number
  alerts_today: number
  critical_alerts: number
  events_today: number
}

// ─── RCS / custody ───────────────────────────────────────────────────────────

export interface FacilityStats {
  facility_name: string
  total: number
  in_custody: number
  pre_trial: number
  sentenced: number
}

/** Aggregates over the whole corrections_records table — GET /corrections/stats */
export interface CustodyStats {
  total: number
  in_custody: number
  pre_trial: number
  sentenced: number
  released: number
  transferred: number
  escaped: number
  deceased: number
  high_threat: number
  reviews_due: number
  reviews_overdue: number
  admissions_recent: number
  releases_recent: number
  recent_window_days: number
  review_window_days: number
  avg_sentence_years: number | null
  by_status: Record<string, number>
  by_threat: Record<string, number>
  by_facility: FacilityStats[]
  monthly: { month: string; intake: number; releases: number }[]
}

export type CustodyEventType =
  | 'INTAKE' | 'RELEASE' | 'REVIEW' | 'INCIDENT' | 'TRANSFER' | 'RECORD_UPDATE'

export interface CustodyEvent {
  id: string
  event_type: CustodyEventType
  occurred_at: string
  description: string
  status: 'COMPLETED' | 'SCHEDULED' | 'OVERDUE'
  correction_id: string | null
  inmate_name: string | null
  ims_reference: string | null
  facility: string | null
  cell_block: string | null
  custody_status: string | null
  officer_name: string | null
  officer_badge: string | null
  officer_institution: string | null
}

export interface Case {
  id: string
  case_reference: string
  title: string
  status: string
  classification: ClearanceLevel
  lead_institution: Institution
  created_at: string
}

export interface SiemEvent {
  id: string
  rule_name: string
  severity: AlertSeverity
  description: string
  auto_action?: string
  reviewed: boolean
  created_at: string
}

export interface LocationRecord {
  id: string
  suspect_id: string
  suspect_name: string
  ims_reference: string
  latitude: number
  longitude: number
  location_description?: string
  source_tag: SourceTag
  recorded_at: string
}

export type IncidentPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type IncidentStatus   = 'OPEN' | 'ASSIGNED' | 'INVESTIGATING' | 'CLOSED' | 'PAUSED'

export interface FieldReport {
  id: string
  agent_id: string
  agent_name?: string
  agent_badge?: string
  agent_institution?: string
  agent_role?: string
  title: string
  category: string
  description: string
  priority: IncidentPriority
  incident_date: string
  notes?: string
  location_lat?: number | null
  location_lng?: number | null
  location_description?: string
  assigned_to?: string[]
  status: IncidentStatus
  alert_id?: string
  intelligence_event_id?: string
  media_urls?: string[]
  created_at: string
  updated_at: string
}

// `AgentTrackingSession`, `AgentLocationPing`, and the `tracking_session_id` /
// `tracking_session` fields above were removed in P08 with the officer-rescue
// subsystem. The server emits none of them.

// ─── Clearance check (P10, mandate clause 7) ─────────────────────────────────

/**
 * `PARTIAL` is not a weaker `NOT_CLEAR`. It means "note and verify, not detain":
 * an open journey or community report, more than one person matching the
 * identifier, or a source that could not answer. Nothing ever softens a
 * `NOT_CLEAR` into it.
 */
export type ClearanceVerdict = 'CLEAR' | 'NOT_CLEAR' | 'PARTIAL'

/** Chosen server-side from the caller's permissions and clearance, never requested. */
export type ClearanceTier = 'RESULT_ONLY' | 'STANDARD' | 'FULL'

export type ClearanceMethod =
  | 'national_id' | 'passport' | 'phone' | 'full_name' | 'subject_id'

/** One adverse record, at the level of detail the caller's tier allows. */
export interface ClearanceRecord {
  kind: string
  severity: string
  institution: string | null
  recorded_at: string | null
  status: string | null
  /** FULL tier only. */
  reference?: string | null
  detail?: string | null
  classification?: string | null
}

export interface ClearanceSubject {
  id: string
  ims_reference: string | null
  full_name: string | null
  status: string | null
  threat_level: number | null
  owning_institution: string | null
  clearance_level: string | null
  date_of_birth: string | null
  nationality: string | null
  gender: string | null
  passport_number: string | null
  /** Always masked. The register stores only a SHA-256 digest of the National ID. */
  national_id: string | null
}

export interface ClearanceCheckResult {
  verdict: ClearanceVerdict
  clear: boolean
  tier: ClearanceTier
  found: boolean
  checked_at: string
  /**
   * The registry status (WANTED, ACTIVE, IN_CUSTODY, …). Present at every tier,
   * for parity with `/patrol/screen`, which has always disclosed it at
   * `nid:scan:result_only` — it is what separates "known to the police" from
   * "wanted, do not approach". Null when the subject outranks the caller's
   * clearance.
   */
  subject_status: string | null
  threat_level: number | null
  owning_institution: string | null
  /**
   * At least one record contributed to the verdict without being disclosed —
   * the system's one deliberate existence-disclosure channel. Shown to the
   * operator so they never read a short reason list as the whole picture.
   */
  withheld: boolean
  ambiguous?: boolean
  inconclusive?: boolean
  /** STANDARD and FULL. */
  kinds?: string[]
  record_count?: number
  records?: ClearanceRecord[]
  /** FULL only. */
  subject?: ClearanceSubject
  reasons?: string[]
}
