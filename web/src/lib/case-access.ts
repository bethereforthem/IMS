/**
 * case-access.ts — who may reach a given case record.
 *
 * `GET /api/v1/cases` caps its listing at the caller's clearance and scopes it
 * to their own institution. None of the by-id routes did either, so the same
 * record the list carefully hid was readable — and writable — by anyone who
 * knew or guessed its id:
 *
 *   GET/PATCH/DELETE /cases/[id]           the case itself
 *   GET/PUT          /cases/[id]/report    the full investigation report:
 *                                          victims, suspects, witnesses, crime
 *                                          scene and their home addresses
 *   POST/DELETE      /cases/[id]/suspects  the case's suspect roster
 *
 * Filtering a collection without filtering the records it links to leaves the
 * records open, so the check lives here and every route uses it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasPermission, CLEARANCE_RANK, type AuthPayload } from './rbac'

/**
 * Institutions with cross-institution case visibility. Mirrors the same list in
 * GET /api/v1/cases so the collection and the item agree on who can see what.
 */
export const CROSS_INSTITUTION = new Set(['NISS', 'RNP'])

export interface CaseAccessSubject {
  clearance_level?: string | null
  lead_institution?: string | null
}

/**
 * Returns a message to refuse with, or null to allow.
 *
 * `suspects:classify` is the system's existing "may reach above own clearance"
 * grant, held only by NISS_DIRECTOR.
 */
export function caseAccessDenial(
  user: AuthPayload,
  record: CaseAccessSubject,
): string | null {
  const userRank = CLEARANCE_RANK[user.clearance] ?? 0
  const recordRank = CLEARANCE_RANK[record.clearance_level ?? 'UNCLASSIFIED'] ?? 0

  if (recordRank > userRank && !hasPermission(user.role, 'suspects:classify')) {
    return `Insufficient clearance — this case is classified ${record.clearance_level} and your clearance is ${user.clearance}`
  }

  if (
    !CROSS_INSTITUTION.has(user.institution) &&
    record.lead_institution &&
    record.lead_institution !== user.institution
  ) {
    return 'This case belongs to another institution'
  }

  return null
}

/**
 * Load the fields the guard needs and evaluate it in one step, for routes that
 * do not otherwise need the case row.
 *
 * Returns `{ status, message }` to refuse with, or null to allow.
 */
export async function assertCaseAccess(
  db: SupabaseClient,
  user: AuthPayload,
  caseId: string,
): Promise<{ status: number; message: string } | null> {
  const { data } = await db
    .from('cases')
    .select('clearance_level, lead_institution')
    .eq('id', caseId)
    .maybeSingle()

  if (!data) return { status: 404, message: 'Case not found' }

  const denial = caseAccessDenial(user, data as CaseAccessSubject)
  return denial ? { status: 403, message: denial } : null
}
