// ---------------------------------------------------------------------------
// Operations map — wire types. Mirror backend/.../operations/OpsModels.java.
// ---------------------------------------------------------------------------

export type OpStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'
export type OpAction = 'SUBMIT' | 'RETURN' | 'APPROVE' | 'ACTIVATE' | 'COMPLETE' | 'ARCHIVE'
export type EditMode = 'FREE' | 'AMENDMENT' | 'LOCKED'
export type OpType =
  | 'CORDON_SEARCH' | 'CHECKPOINT' | 'ARREST_RAID' | 'VIP_ESCORT' | 'EVENT_SECURITY'
  | 'BORDER_PATROL' | 'MISSING_PERSON' | 'PRISONER_TRANSFER' | 'CUSTOM'
export type OpsInstitution = 'RNP' | 'RIB' | 'RDF' | 'NISS' | 'RCS'
export type Classification = 'UNCLASSIFIED' | 'CONFIDENTIAL' | 'SECRET' | 'TOP_SECRET'

export type Affiliation = 'FRIEND' | 'HOSTILE' | 'NEUTRAL' | 'UNKNOWN'
/** PRESENT = solid outline (confirmed / in place); PLANNED = dashed (planned / suspected). */
export type ObjStatus = 'PRESENT' | 'PLANNED'
export type ObjKind = 'symbol' | 'line' | 'polygon' | 'rectangle' | 'circle' | 'route' | 'text' | 'freehand'

export type GraphicType =
  | 'AOI' | 'INNER_CORDON' | 'OUTER_CORDON' | 'SECTOR' | 'AXIS' | 'PHASE_LINE'
  | 'NO_GO' | 'SEARCH_AREA' | 'SEARCH_CELL' | 'ROUTE'

export type RoutePurpose = 'APPROACH' | 'WITHDRAWAL' | 'CONVOY' | 'CASEVAC' | 'PATROL'

/** GeoJSON geometry, WGS84, [lng, lat] order. */
export type Geometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] }

/** Free-form per-object fields. Everything is optional. */
export interface ObjProperties {
  call_sign?: string
  assigned_units?: string
  notes?: string
  time_from?: string
  time_to?: string
  /** UNIT: the institution badge and size. */
  institution?: OpsInstitution | 'COMMUNITY'
  echelon?: Echelon
  /** CUSTOM symbol. */
  custom_text?: string
  custom_color?: string
  /** Routes. */
  purpose?: RoutePurpose
  primary?: boolean
  /** Search cells and cordons point at the object they were made from. */
  parent_id?: string
  cell_no?: number
  cleared?: boolean
  [key: string]: unknown
}

export type Echelon = 'TEAM' | 'SQUAD' | 'SECTION' | 'PLATOON' | 'COMPANY' | 'BATTALION'

export interface MapObject {
  id: string
  operation_id: string
  phase_id: string | null
  kind: ObjKind
  graphic_type: GraphicType | null
  symbol_code: string | null
  affiliation: Affiliation
  status: ObjStatus
  label: string | null
  geometry: Geometry
  radius_m: number | null
  style: Record<string, unknown>
  properties: ObjProperties
  classification: Classification
  owner_institution: string
  releasable_to: string[] | null
  rev: number
  created_by?: string
  created_by_name?: string | null
  created_at?: string
  updated_by?: string | null
  updated_by_name?: string | null
  updated_at?: string
  deleted_at?: string | null
}

/** What the client sends: the editable part of a MapObject. */
export interface ObjectInput {
  id: string
  phase_id: string | null
  kind: ObjKind
  graphic_type: GraphicType | null
  symbol_code: string | null
  affiliation: Affiliation
  status: ObjStatus
  label: string | null
  geometry: Geometry
  radius_m: number | null
  style: Record<string, unknown>
  properties: ObjProperties
  classification?: Classification
  releasable_to: string[] | null
  base_rev?: number
}

export interface Phase {
  id: string
  name: string
  ord: number
  starts_at: string | null
  ends_at: string | null
  description: string | null
}

export interface ChecklistEntry { key: string; done: boolean }

export interface Operation {
  id: string
  code_name: string
  op_type: OpType
  status: OpStatus
  lead_institution: OpsInstitution
  participating_institutions: OpsInstitution[]
  classification: Classification
  commander_id: string | null
  commander_name: string | null
  mission: string | null
  aoi: Geometry | null
  starts_at: string | null
  ends_at: string | null
  checklist: ChecklistEntry[]
  plan_version: number
  amendment_count: number
  created_by: string
  created_by_name: string | null
  created_at: string
  updated_at: string
  submitted_by: string | null
  submitted_at: string | null
  approved_by: string | null
  approved_by_name: string | null
  approved_at: string | null
  activated_at: string | null
  completed_at: string | null
  archived_at: string | null
}

export interface Capabilities {
  can_edit: boolean
  can_edit_operation: boolean
  edit_mode: EditMode
  actions: OpAction[]
  /** May invite people and issue share links. */
  can_share: boolean
  /** Through the institution, or as a named collaborator. */
  access: 'MEMBER' | CollabRole
}

export interface Plan {
  operation: Operation
  phases: Phase[]
  objects: MapObject[]
  withheld: number
  capabilities: Capabilities
}

export interface VersionInfo {
  version: number
  change: string
  reason: string | null
  is_amendment: boolean
  amendment_no: number | null
  status_at_save: OpStatus
  created_by: string
  created_by_name: string | null
  created_at: string
}

export interface VersionSnapshot {
  info: VersionInfo
  operation: Operation
  phases: Phase[]
  objects: MapObject[]
  withheld: number
}

export interface SaveResult {
  plan_version: number
  amendment_no: number | null
  objects: MapObject[]
  deleted_ids: string[]
}

export interface OpsMeta {
  op_types: OpType[]
  institutions: OpsInstitution[]
  classifications: Classification[]
  institution: string
}

export interface CreateOperationInput {
  code_name: string
  op_type: OpType
  participating_institutions: OpsInstitution[]
  classification: Classification
  mission?: string
  starts_at?: string | null
  ends_at?: string | null
  phases: string[]
  checklist: string[]
}

/** Strip a server object down to what the client may send back. */
export function toInput(o: MapObject, withBaseRev = true): ObjectInput {
  return {
    id: o.id,
    phase_id: o.phase_id,
    kind: o.kind,
    graphic_type: o.graphic_type,
    symbol_code: o.symbol_code,
    affiliation: o.affiliation,
    status: o.status,
    label: o.label,
    geometry: o.geometry,
    radius_m: o.radius_m,
    style: o.style ?? {},
    properties: o.properties ?? {},
    classification: o.classification,
    releasable_to: o.releasable_to,
    ...(withBaseRev ? { base_rev: o.rev } : {}),
  }
}

// ── Sharing and collaboration (CollaborationController.java) ─────────────────

export type CollabRole = 'VIEWER' | 'EDITOR'

export interface Collaborator {
  user_id: string
  full_name: string
  badge_number: string
  institution: string
  role: CollabRole
  via: 'INVITE' | 'LINK'
  added_at: string
  added_by_name: string | null
}

export interface Invitation {
  id: string
  operation_id: string
  invitee_id: string
  invitee_name: string
  invitee_badge: string
  invitee_institution: string
  role: CollabRole
  message: string | null
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED'
  invited_by: string
  invited_by_name: string
  created_at: string
  expires_at: string
}

export interface MyInvitation {
  id: string
  operation_id: string
  code_name: string
  op_type: string
  op_status: OpStatus
  lead_institution: string
  classification: Classification
  role: CollabRole
  message: string | null
  invited_by_name: string
  invited_by_institution: string
  created_at: string
  expires_at: string
}

export interface ShareLink {
  id: string
  role: CollabRole
  label: string | null
  max_uses: number
  use_count: number
  expires_at: string
  created_at: string
  created_by_name: string
  last_used_at: string | null
  locked_until: string | null
}

/** The token and key are only ever returned here, once. */
export interface CreatedLink {
  link: ShareLink
  token: string
  key: string
}

export interface Sharing {
  collaborators: Collaborator[]
  invitations: Invitation[]
  links: ShareLink[]
  can_manage: boolean
}

export type IneligibleReason = 'MEMBER' | 'COLLABORATOR' | 'ROLE' | 'CLEARANCE'

export interface Candidate {
  user_id: string
  full_name: string
  badge_number: string
  institution: string
  eligible: boolean
  can_edit: boolean
  reason: IneligibleReason | null
}

export interface Peer {
  user_id: string
  full_name: string
  institution: string
  lat: number | null
  lng: number | null
  selected_id: string | null
  last_seen: string
}

export interface Presence {
  plan_version: number
  peers: Peer[]
}
