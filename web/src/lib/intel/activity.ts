import type { NextRequest } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { extractAuditContext } from '@/lib/audit'
import type { AuthPayload } from '@/lib/rbac'
import type { SearchFilters, QueryKind } from './types'

// ---------------------------------------------------------------------------
// Intelligence activity logging — spec §12.
//
// audit_log answers "who read record X". This answers the question an oversight
// body actually asks about an intelligence system: who searched for whom, how
// deep they expanded the result, how many records were withheld from them, and
// what they exported. Those are investigative acts in their own right and none
// of them map onto a single record read.
//
// Logging is fire-and-forget in the same way logAudit is: an investigation must
// never fail because the log table is unavailable. Unlike logAudit, a missing
// table is reported once to the server console so an unapplied migration is
// visible to whoever is running the system.
// ---------------------------------------------------------------------------

export type IntelActivity = 'SEARCH' | 'GRAPH' | 'ENTITY' | 'MAP' | 'EXPAND' | 'EXPORT' | 'REPORT'

export interface IntelActivityParams {
  activity: IntelActivity
  actor: AuthPayload
  req?: NextRequest
  query?: string | null
  query_kinds?: QueryKind[] | null
  subject_node_id?: string | null
  filters?: SearchFilters | null
  result_count?: number | null
  restricted_count?: number | null
  depth?: number | null
}

let missingTableWarned = false

export async function logIntelActivity(params: IntelActivityParams): Promise<void> {
  try {
    const db = createServerSupabaseClient()
    const ctx = params.req ? extractAuditContext(params.req) : null

    const { error } = await db.from('intel_activity_log').insert({
      activity: params.activity,
      actor_id: params.actor.user_id,
      actor_badge: params.actor.badge_number,
      actor_name: params.actor.full_name,
      actor_role: params.actor.role,
      actor_institution: params.actor.institution,
      query: params.query ?? null,
      query_kinds: params.query_kinds ?? null,
      subject_node_id: params.subject_node_id ?? null,
      filters: params.filters && Object.keys(params.filters).length ? params.filters : null,
      result_count: params.result_count ?? null,
      restricted_count: params.restricted_count ?? null,
      depth: params.depth ?? null,
      ip_address: ctx?.ip_address ?? null,
      device_info: ctx?.device_info ?? null,
      gps_lat: ctx?.gps_lat ?? null,
      gps_lng: ctx?.gps_lng ?? null,
      session_id: params.actor.session_id ?? null,
      event_timestamp: new Date().toISOString(),
    })

    // 42P01 = undefined_table, PGRST205 = PostgREST schema cache miss. Both mean
    // intelligence_layer_migration.sql has not been applied yet.
    if (error && (error.code === '42P01' || error.code === 'PGRST205') && !missingTableWarned) {
      missingTableWarned = true
      console.warn(
        '[intel/activity] intel_activity_log is missing — intelligence activity is NOT being logged. ' +
        'Apply database/intelligence_layer_migration.sql in the Supabase SQL editor.'
      )
    }
  } catch {
    // Never disrupt the request.
  }
}
