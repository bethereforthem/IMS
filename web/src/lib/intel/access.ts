import { CLEARANCE_RANK, hasPermission, type AuthPayload } from '@/lib/rbac'
import type { GraphNode, EntityType, Provenance } from './types'

// ---------------------------------------------------------------------------
// Intelligence access control
//
// The intelligence layer widens *reach* — one query now touches records from
// every institution — so it must not widen *rights*. Every rule below mirrors
// the rule the corresponding operational endpoint already enforces:
//
//   suspects   GET /api/v1/suspects/[id]  — clearance >= record clearance,
//                                           bypassed only by suspects:classify
//   cases      GET /api/v1/cases          — NISS and RNP see every institution,
//                                           everyone else their own
//   custody    corrections:read
//   events     source_attribution:read
//
// When a record fails a check the node is NOT dropped. Spec §12 requires the
// investigator to learn that a connection exists while being denied its
// content, so the node is replaced by a restricted stub that keeps the edge
// intact and carries no identifying detail.
// ---------------------------------------------------------------------------

/** Institutions whose case files are readable by any institution's officers. */
const CROSS_INSTITUTION_READERS = new Set(['NISS', 'RNP'])

export interface IntelAccess {
  user: AuthPayload
  clearanceRank: number
  /** suspects:classify — lets holders read above their own clearance. */
  bypassClearance: boolean
  canSuspects: boolean
  canCases: boolean
  canCorrections: boolean
  canEvents: boolean
  canWarrants: boolean
  canAudit: boolean
  /** True when the caller may read case files owned by other institutions. */
  crossInstitution: boolean
  institution: string
}

export function buildAccess(user: AuthPayload): IntelAccess {
  return {
    user,
    clearanceRank: CLEARANCE_RANK[user.clearance] ?? CLEARANCE_RANK.UNCLASSIFIED,
    bypassClearance: hasPermission(user.role, 'suspects:classify'),
    canSuspects: hasPermission(user.role, 'suspects:read'),
    canCases: hasPermission(user.role, 'cases:read'),
    canCorrections: hasPermission(user.role, 'corrections:read'),
    canEvents: hasPermission(user.role, 'source_attribution:read'),
    canWarrants: hasPermission(user.role, 'watchlist:read'),
    canAudit: hasPermission(user.role, 'audit:read'),
    crossInstitution: CROSS_INSTITUTION_READERS.has(user.institution),
    institution: user.institution,
  }
}

/** Does the caller's clearance reach this record's classification? */
export function clearanceAllows(access: IntelAccess, classification?: string | null): boolean {
  if (access.bypassClearance) return true
  if (!classification) return true
  const need = CLEARANCE_RANK[classification]
  // An unrecognised classification is treated as the most restrictive level
  // rather than the least — an unknown label must never widen access.
  if (need === undefined) return access.clearanceRank >= CLEARANCE_RANK.TOP_SECRET
  return access.clearanceRank >= need
}

/** Is this institution's data in scope for the caller? */
export function institutionAllows(access: IntelAccess, institution?: string | null): boolean {
  if (!institution) return true
  if (access.crossInstitution) return true
  return institution === access.institution
}

export interface Denial {
  allowed: false
  reason: string
}
export type Decision = { allowed: true } | Denial

const ALLOWED: Decision = { allowed: true }

function deny(reason: string): Denial {
  return { allowed: false, reason }
}

/**
 * Decide whether a source record may contribute its content to the graph.
 *
 * `kind` selects the permission gate; `classification` and `institution` come
 * from the row itself.
 */
export function canRead(
  access: IntelAccess,
  kind: 'suspect' | 'case' | 'custody' | 'event' | 'warrant' | 'report',
  record: { classification?: string | null; institution?: string | null },
): Decision {
  switch (kind) {
    case 'suspect':
      if (!access.canSuspects) return deny('Requires suspect registry access')
      break
    case 'case':
    case 'report':
      if (!access.canCases) return deny('Requires case file access')
      if (!institutionAllows(access, record.institution)) {
        return deny(`Held by ${record.institution} — outside your institution's access scope`)
      }
      break
    case 'custody':
      if (!access.canCorrections) return deny('Requires corrections records access')
      break
    case 'event':
      if (!access.canEvents) return deny('Requires source attribution access')
      break
    case 'warrant':
      if (!access.canWarrants) return deny('Requires warrant/watchlist access')
      break
  }

  if (!clearanceAllows(access, record.classification)) {
    return deny(`Classified ${record.classification} — above your ${access.user.clearance} clearance`)
  }
  return ALLOWED
}

/**
 * Strip a node down to the fact that it exists.
 *
 * Label becomes a generic type name, every property and attribute is dropped,
 * and provenance keeps only the source institution and record type — enough for
 * the investigator to file a formal request to the owning institution, and not
 * enough to identify anybody.
 */
export function redactNode(node: GraphNode, reason: string): GraphNode {
  return {
    id: node.id,
    type: node.type,
    label: RESTRICTED_LABEL[node.type] ?? 'Restricted record',
    sublabel: 'Access restricted',
    institutions: node.institutions,
    classification: node.classification,
    properties: {},
    provenance: node.provenance.map(redactProvenance),
    restricted: true,
    restricted_reason: reason,
    first_seen: null,
    last_seen: null,
    degree: node.degree,
  }
}

function redactProvenance(p: Provenance): Provenance {
  return {
    source_table: p.source_table,
    source_id: '',
    source_institution: p.source_institution ?? null,
    record_type: p.record_type,
    reference: null,
    recorded_at: null,
    occurred_at: null,
    updated_at: null,
    classification: p.classification ?? null,
  }
}

const RESTRICTED_LABEL: Record<EntityType, string> = {
  person: 'Restricted person record',
  case: 'Restricted case file',
  crime: 'Restricted crime record',
  location: 'Restricted location',
  phone: 'Restricted telephone record',
  email: 'Restricted email record',
  nid: 'Restricted identity record',
  vehicle: 'Restricted vehicle record',
  organization: 'Restricted organization',
  document: 'Restricted document',
  officer: 'Restricted officer record',
  event: 'Restricted event',
}

/** The user-facing notice required by spec §12. */
export const RESTRICTED_NOTICE = 'Related record exists but access is restricted.'
