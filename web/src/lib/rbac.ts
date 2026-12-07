import type { Institution, UserRole, ClearanceLevel } from '@/types'

export interface AuthPayload {
  user_id: string
  badge_number: string
  full_name: string
  institution: string
  role: string
  clearance: string
  session_id: string
  exp: number
  has_accepted_policies?: boolean
}

// ---------------------------------------------------------------------------
// Permission sets per role (mirrors FastAPI rbac.py exactly)
// ---------------------------------------------------------------------------
export const PERMISSIONS: Record<string, Set<string>> = {
  NISS_DIRECTOR: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read', 'tracking:read:all', 'tracking:manage', 'tracking:sos',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan', 'ops:approve',
    'intelligence:search', 'intelligence:report',
    'suspects:read', 'suspects:write', 'suspects:classify',
    'suspects:amend:approve',
    'cases:read', 'cases:write',
    'location:read:all', 'location:read:top_secret',
    'nid:scan', 'interpol:query', 'interpol:manage',
    'corrections:read', 'corrections:write',
    'watchlist:read', 'watchlist:write',
    'siem:read', 'siem:manage',
    'revocation:any',
    'audit:read',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    'intel:events:write',
    'field_reports:read', 'field_reports:write', 'field_reports:assign',
    // National register (national_register_migration.sql). NISS records its own
    // desertions (mandate 2e) and reads every institution's, matching the
    // cross-institution visibility it already has on cases.
    'desertion:read', 'desertion:write',
    'transit:read',
    'convocation:read',
    'community_threat:read',
    'person_media:read', 'person_media:write',
    // Delegated account administration. Mirrors Rbac.java; keep the two in step.
    // Inert on its own — every endpoint behind it also requires the system
    // administrator to have switched delegation ON for this institution.
    'admin:users:own_institution',
  ]),

  NISS_OFFICER: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read', 'tracking:read:all', 'tracking:sos',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan',
    'intelligence:search', 'intelligence:report',
    'suspects:read', 'suspects:write',
    'cases:read', 'cases:write',
    'location:read:all', 'location:read:top_secret',
    'nid:scan', 'interpol:query',
    'corrections:read',
    'watchlist:read',
    'siem:read',
    'revocation:any',
    'audit:read',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    'intel:events:write',
    'field_reports:read', 'field_reports:write', 'field_reports:assign',
    'desertion:read', 'desertion:write',
    'transit:read',
    'convocation:read',
    'community_threat:read',
    'person_media:read', 'person_media:write',
  ]),

  RNP_COMMANDER: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read', 'tracking:manage', 'tracking:sos',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan', 'ops:approve',
    'intelligence:search', 'intelligence:report',
    'suspects:read', 'suspects:write',
    'suspects:amend:approve',
    'cases:read', 'cases:write',
    'location:read:limited',
    'nid:scan', 'interpol:query',
    'corrections:read',
    'watchlist:read', 'watchlist:write',
    'revocation:own',
    'alerts:read', 'alerts:acknowledge',
    'audit:read:own_institution',
    'source_attribution:read',
    'intel:events:write',
    'field_reports:read', 'field_reports:write',
    // RNP records its own deserters (2a) and is the transit authority (2a).
    'desertion:read', 'desertion:write',
    'transit:read', 'transit:write',
    'convocation:read',
    // Community reports are a policing input (mandate 2f): RNP and RIB read them
    // and triage them. Filing one stays with the village leader.
    'community_threat:read', 'community_threat:write',
    'person_media:read', 'person_media:write',
    // Delegated account administration. Mirrors Rbac.java; keep the two in step.
    // Inert on its own — every endpoint behind it also requires the system
    // administrator to have switched delegation ON for this institution.
    'admin:users:own_institution',
  ]),

  RNP_DETECTIVE: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan',
    'intelligence:search', 'intelligence:report',
    'suspects:read', 'suspects:write',
    'cases:read', 'cases:write',
    'location:read:limited',
    'nid:scan', 'interpol:query',
    'corrections:read',
    'watchlist:read', 'watchlist:write',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    'intel:events:write',
    'field_reports:read', 'field_reports:write',
    // Detectives record movements but not desertions — declaring an officer
    // deserted is a command act, so desertion:write stays with the commander.
    'desertion:read',
    'transit:read', 'transit:write',
    'convocation:read',
    'community_threat:read', 'community_threat:write',
    'person_media:read', 'person_media:write',
  ]),

  RNP_PATROL: new Set([
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read',
    'suspects:read',
    'nid:scan',
    'watchlist:read',
    'alerts:read',
    'field_reports:write',
    // Read-only. A patrol officer needs to see who is moving through their post
    // and to see a face, but recording a transit resolves-or-creates a registry
    // person, which needs suspects:write — a write permission here without it
    // would half-work. Whether patrol should record transits is a P04 decision.
    'transit:read',
    // The officer who gets sent to the village reads the report that sent them.
    // Triage is a decision, so community_threat:write is not here.
    'community_threat:read',
    'person_media:read',
  ]),

  RIB_INVESTIGATOR: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read', 'tracking:manage', 'tracking:sos',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan',
    'intelligence:search', 'intelligence:report',
    'suspects:read', 'suspects:write',
    'suspects:amend:approve',
    'cases:read', 'cases:write',
    'location:read:limited',
    'nid:scan', 'interpol:query',
    'corrections:read',
    'watchlist:read', 'watchlist:write',
    'revocation:own',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    'intel:events:write',
    'field_reports:read',
    // Convocations are RIB's alone (mandate 2c) — issuing a summons, and erasing
    // the record of someone who answered it and was found innocent, both belong
    // to the investigator who owns the matter.
    'desertion:read', 'desertion:write',
    'transit:read',
    'convocation:read', 'convocation:write',
    'community_threat:read', 'community_threat:write',
    'person_media:read', 'person_media:write',
    // Delegated account administration. Mirrors Rbac.java; keep the two in step.
    // Inert on its own — every endpoint behind it also requires the system
    // administrator to have switched delegation ON for this institution.
    'admin:users:own_institution',
  ]),

  RIB_ANALYST: new Set([
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read',
    'intelligence:search', 'intelligence:report',
    'suspects:read',
    'cases:read',
    'nid:scan',
    'watchlist:read',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    'field_reports:read',
    // The RIB Analysis Unit menu offers an AI Intelligence page, but this was
    // the only institution role in the system without the permission behind it
    // — every peer analyst-grade role (NISS_OFFICER, RNP_DETECTIVE,
    // RIB_INVESTIGATOR) already has both. Without them the page 403'd on load
    // and the module was unreachable for the role it exists for.
    // Analysis unit: reads the whole register, writes none of it.
    'desertion:read',
    'transit:read',
    'convocation:read',
    'community_threat:read',
    'person_media:read',
  ]),

  RDF_COMMANDER: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read', 'tracking:manage', 'tracking:sos',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan', 'ops:approve',
    'intelligence:search', 'intelligence:report',
    'suspects:read',
    'suspects:amend:approve',
    'cases:read',
    'location:read:border',
    'nid:scan', 'interpol:query',
    'watchlist:read',
    'revocation:own',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    'field_reports:read', 'field_reports:write',
    'border:verify', 'border:verify:logs',
    // RDF records its own deserters (mandate 2b) — the highest-stakes desertion
    // channel in the system, since a deserting soldier is the likeliest to have
    // taken a weapon.
    'desertion:read', 'desertion:write',
    'transit:read',
    'person_media:read', 'person_media:write',
    // Delegated account administration. Mirrors Rbac.java; keep the two in step.
    // Inert on its own — every endpoint behind it also requires the system
    // administrator to have switched delegation ON for this institution.
    'admin:users:own_institution',
  ]),

  RDF_BORDER_OFFICER: new Set([
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read',
    'suspects:read',
    'nid:scan',
    'watchlist:read',
    'alerts:read',
    'source_attribution:read',
    'field_reports:write',
    'border:verify', 'border:verify:logs',
    'transit:read',
    'person_media:read',
  ]),

  RCS_SUPERINTENDENT: new Set([
    // GPS trackers (20261208_gps_trackers.sql). Keep in step with Rbac.java.
    'tracking:read', 'tracking:manage', 'tracking:sos',
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read', 'ops:plan', 'ops:approve',
    'intelligence:search', 'intelligence:report',
    'suspects:read',
    'suspects:amend:approve',
    'cases:read',
    'corrections:read', 'corrections:write',
    'nid:scan',
    'watchlist:read',
    'revocation:own',
    'alerts:read', 'alerts:acknowledge',
    'source_attribution:read',
    // RCS records its own deserters (mandate 2d). No transit or convocation
    // write: custody transfers are corrections_records, not transit_records.
    'desertion:read', 'desertion:write',
    'person_media:read', 'person_media:write',
    // Delegated account administration. Mirrors Rbac.java; keep the two in step.
    // Inert on its own — every endpoint behind it also requires the system
    // administrator to have switched delegation ON for this institution.
    'admin:users:own_institution',
  ]),

  RCS_OFFICER: new Set([
    // Operations map (20261204_operations_map.sql). Keep in step with Rbac.java.
    'ops:read',
    'suspects:read',
    'corrections:read', 'corrections:write',
    'nid:scan',
    'watchlist:read',
    // The RCS menu offers Alerts to every RCS role and the Custody Overview
    // renders an alert feed and a dashboard stat block, but neither endpoint
    // was reachable without this — a correction officer got a 403 on
    // /alerts and on /dashboard/stats, so their overview showed
    // "Could not load statistics" and their Alerts page was permanently empty.
    // Read-only: acknowledging an alert stays with the superintendent.
    'alerts:read',
    // Identifying an inmate at intake needs the photograph; declaring a colleague
    // deserted does not belong to an officer on the wing.
    'person_media:read',
  ]),

  // A village leader's reach over the national register stays exactly
  // nid:scan:result_only — status, threat level and owning institution, never
  // identity. Adding any of the register read permissions here would turn the
  // community-screening endpoint into a registry oracle.
  //
  // village_register:read (P07) is the one addition, and it is not a register
  // read permission: it reaches ONLY people the community channel itself
  // recorded in this leader's own village, at the same status-only level the
  // screening endpoint already discloses. Note what is still absent —
  // community_threat:read. The register is national and a village leader is one
  // village; their listing is narrowed in SQL to the reports they filed.
  VILLAGE_LEADER: new Set([
    'watchlist:read',
    'nid:scan:result_only',
    'intel:report',
    'village_register:read',
  ]),

  // The channel through which foreign criminal records enter the system. A
  // registrar, not a commander: no suspects:classify (an INTERPOL notice is not a
  // Rwandan classification) and no amendment review (records are reviewed by the
  // institution that owns them). Mirrors the Java matrix — keep the two in step.
  INTERPOL_OFFICER: new Set([
    'suspects:read', 'suspects:write',
    'interpol:query', 'interpol:manage',
    'intelligence:search', 'intelligence:report',
    'cases:read',
    'watchlist:read', 'watchlist:write',
    'alerts:read', 'alerts:acknowledge',
    'nid:scan',
    'source_attribution:read',
    'person_media:read', 'person_media:write',
    'revocation:own',
  ]),

  SIEM_ANALYST: new Set([
    'intelligence:search',
    'siem:read', 'siem:manage',
    'audit:read',
    'revocation:own',
    'suspects:read',
    'alerts:read',
    'source_attribution:read',
  ]),

  SYSTEM_ADMIN: new Set([
    'siem:read',
    'revocation:own',
    'audit:read',
    'alerts:read',
    'admin:read',
    'admin:write',
    'admin:users',
    // Export and restore of the estate's data — SYSTEM_ADMIN alone. Separate
    // from admin:write because restore is the only operation that can destroy
    // every table at once. Mirrors the Java matrix; keep the two in step.
    'admin:backup',
    'admin:controls',
    'admin:security',
    'admin:analytics',
  ]),
}

// ---------------------------------------------------------------------------
// Clearance ranking (higher = more access)
// ---------------------------------------------------------------------------
export const CLEARANCE_RANK: Record<string, number> = {
  UNCLASSIFIED: 0,
  CONFIDENTIAL: 1,
  SECRET: 2,
  TOP_SECRET: 3,
}

/**
 * The classifications a holder of `clearance` may read.
 *
 * `CLEARANCE_RANK` existed but nothing compared a record's classification
 * against the caller's clearance, so every classified row on `suspects`,
 * `cases` and `intelligence_events` was readable by anyone who could reach the
 * endpoint — an UNCLASSIFIED patrol officer included.
 *
 * Unknown or missing clearance falls back to UNCLASSIFIED: a token that does
 * not say what it is cleared for gets the least access, never the most.
 */
export function allowedClearances(clearance: string | undefined | null): string[] {
  const rank = CLEARANCE_RANK[clearance ?? ''] ?? CLEARANCE_RANK.UNCLASSIFIED
  return Object.keys(CLEARANCE_RANK).filter(level => CLEARANCE_RANK[level] <= rank)
}

/** The levels weakest-first — the order an administrator reads down a menu. */
export const CLEARANCE_ORDER = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET'] as const

// ---------------------------------------------------------------------------
// Delegated account administration
// ---------------------------------------------------------------------------

/**
 * Whether an administrator cleared to `actorClearance` may hand out `targetClearance`.
 *
 * **Nobody grants access above their own level** — the system administrator included.
 * Minting an account above your own clearance and choosing its password is a way of
 * reading material you are not cleared for, so the ladder must not be climbable by
 * whoever is standing next to it.
 *
 * Mirrors `Rbac.canGrantClearance` in the backend, which is the enforcing copy. This
 * one exists so the UI never offers a level the server will refuse; it is not a
 * security boundary on its own.
 */
export function canGrantClearance(
  actorClearance: string | undefined | null,
  targetClearance: string | undefined | null,
): boolean {
  const actor = CLEARANCE_RANK[actorClearance ?? ''] ?? 0
  const target = CLEARANCE_RANK[targetClearance ?? ''] ?? 0
  return target <= actor
}

/**
 * The clearances this actor may hand out, narrowed by an institution cap when one
 * applies. The lower of the two ceilings wins — see `institution_account_delegations`.
 */
export function grantableClearances(
  actorClearance: string | undefined | null,
  institutionCap?: string | null,
): string[] {
  const byActor = allowedClearances(actorClearance)
  if (!institutionCap) return byActor
  const cap = CLEARANCE_RANK[institutionCap] ?? 0
  return byActor.filter(level => CLEARANCE_RANK[level] <= cap)
}

/**
 * Roles a delegated institution leader may never create, whatever their clearance.
 * Delegation must not become a route into the administration console.
 */
export const DELEGATION_FORBIDDEN_ROLES = new Set(['SYSTEM_ADMIN', 'SIEM_ANALYST'])

/** Institutions whose leaders can be granted account administration. */
export const DELEGATABLE_INSTITUTIONS = ['NISS', 'RNP', 'RIB', 'RDF', 'RCS'] as const

// ---------------------------------------------------------------------------
// Route helpers
// ---------------------------------------------------------------------------
export function dashboardRouteForRole(role: string): string {
  if (role === 'SYSTEM_ADMIN') return '/admin'
  if (role.startsWith('NISS') || role === 'SIEM_ANALYST') return '/niss'
  if (role.startsWith('RNP')) return '/rnp'
  if (role.startsWith('RIB')) return '/rib'
  if (role.startsWith('RDF')) return '/rdf'
  if (role.startsWith('RCS')) return '/rcs'
  if (role === 'VILLAGE_LEADER') return '/patrol'
  if (role === 'INTERPOL_OFFICER') return '/interpol'
  return '/login'
}

export function institutionForRole(role: string): Institution {
  if (role.startsWith('NISS') || role === 'SIEM_ANALYST' || role === 'SYSTEM_ADMIN') return 'NISS'
  if (role.startsWith('RNP')) return 'RNP'
  if (role.startsWith('RIB')) return 'RIB'
  if (role.startsWith('RDF')) return 'RDF'
  if (role.startsWith('RCS')) return 'RCS'
  if (role === 'VILLAGE_LEADER') return 'VILLAGE_LEADER'
  if (role === 'INTERPOL_OFFICER') return 'INTERNATIONAL'
  return 'SYSTEM'
}

// Check if a role has a specific permission
export function hasPermission(role: string, permission: string): boolean {
  return PERMISSIONS[role]?.has(permission) ?? false
}

/**
 * May this user record a desertion **for this institution**?
 *
 * <p>Two conditions, and the second is the one that is easy to forget: holding
 * `desertion:write` is not enough, because writing is strictly own-establishment.
 * The server has no cross-institution exception here at all — declaring somebody a
 * deserter is an assertion about your own service's people, and NISS's broad *read*
 * access over every register does not extend to it (`DesertionAccess`).
 *
 * <p>This exists because the five desertion pages each hardcode their institution
 * and every one of them checked only the permission. A NISS director opening RDF's
 * register — which they are entitled to read — was shown an enabled "Record
 * Desertion" button, filled the form, confirmed, and was refused on save by a rule
 * the screen already had everything it needed to apply. One function so the five
 * pages cannot drift apart again.
 */
export function canRecordDesertionFor(
  user: { role: string; institution: string } | null | undefined,
  institution: string,
): boolean {
  if (!user) return false
  return hasPermission(user.role, 'desertion:write') && user.institution === institution
}

/**
 * The classifications this user may actually put on a new record.
 *
 * <p>You cannot classify above your own clearance — a record its own author cannot
 * open is not a record — unless you hold `suspects:classify`, which is the explicit
 * grant to file above your reading level. `DesertionService.create` enforces exactly
 * this and answers a 403 otherwise.
 *
 * <p>`floor` drops the levels a given register never uses: a desertion is never
 * UNCLASSIFIED, because the fact that a named officer absconded is not public.
 *
 * <p>Like {@link canGrantClearance} this is presentation only — the server is the
 * enforcing copy. It exists so a form cannot offer a choice that is refused on save,
 * which is precisely what the desertion modal did: it listed CONFIDENTIAL, SECRET and
 * TOP_SECRET to everybody, so any officer cleared to CONFIDENTIAL who picked one of
 * the upper two filled in the whole form and was refused at the last step.
 */
export function assignableClearances(
  user: { role: string; clearance_level?: string } | null | undefined,
  floor: (typeof CLEARANCE_ORDER)[number] = 'UNCLASSIFIED',
): string[] {
  const floorRank = CLEARANCE_RANK[floor] ?? 0
  const atOrAboveFloor = CLEARANCE_ORDER.filter(l => CLEARANCE_RANK[l] >= floorRank)
  if (!user) return []
  // The explicit grant to file above your own reading level.
  if (hasPermission(user.role, 'suspects:classify')) return [...atOrAboveFloor]
  const mine = new Set(allowedClearances(user.clearance_level))
  return atOrAboveFloor.filter(l => mine.has(l))
}
