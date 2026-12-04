import { NextRequest, NextResponse } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import type { AuthPayload } from '@/lib/rbac'

export const runtime = 'nodejs'

type Ctx = { user: AuthPayload; params?: Record<string, string> }

const THEMES = ['light', 'dark', 'system'] as const

/**
 * Postgres/PostgREST codes meaning "user_preferences does not exist yet".
 *
 * database/user_preferences_migration.sql is optional: without it the theme is
 * still durable in per-user localStorage, it just does not follow the operator
 * to another machine. Treating a missing table as "no preference recorded"
 * rather than a 500 is what keeps that true — an unapplied migration must never
 * make the dashboards look broken.
 */
const MISSING_TABLE = new Set(['42P01', 'PGRST205', 'PGRST106'])

function isMissingTable(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  if (err.code && MISSING_TABLE.has(err.code)) return true
  return /relation .*user_preferences.* does not exist|could not find the table/i
    .test(err.message ?? '')
}

// GET /api/v1/me/preferences — the signed-in user's own UI preferences.
// Auth-only: a user reading their own colour scheme needs no RBAC permission,
// and gating it would lock the theme for the roles that hold the fewest grants.
export const GET = withAuth(async (_req: NextRequest, { user }: Ctx) => {
  const db = createServerSupabaseClient()

  const { data, error } = await db
    .from('user_preferences')
    .select('theme, settings, updated_at')
    .eq('user_id', user.user_id)
    .maybeSingle()

  if (error) {
    if (isMissingTable(error)) {
      return apiSuccess({ theme: null, settings: {}, persisted: false })
    }
    console.error('[me/preferences GET]', error)
    return apiError('Failed to load preferences', 500)
  }

  return apiSuccess({
    theme: data?.theme ?? null,
    settings: data?.settings ?? {},
    updated_at: data?.updated_at ?? null,
    persisted: true,
  })
})

// PATCH /api/v1/me/preferences — upsert the caller's own preferences.
// The row is keyed by the JWT's user_id, never by anything in the body, so one
// account cannot write another's preferences.
export const PATCH = withAuth(async (req: NextRequest, { user }: Ctx) => {
  let body: { theme?: unknown }
  try {
    body = await req.json()
  } catch {
    return apiError('Invalid JSON body', 400)
  }

  if (!THEMES.includes(body.theme as (typeof THEMES)[number])) {
    return apiError(`theme must be one of: ${THEMES.join(', ')}`, 400)
  }

  const db = createServerSupabaseClient()
  const { error } = await db
    .from('user_preferences')
    .upsert(
      { user_id: user.user_id, theme: body.theme, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    )

  if (error) {
    if (isMissingTable(error)) {
      // Accepted, but only client-side storage is holding it.
      return apiSuccess({ theme: body.theme, persisted: false })
    }
    console.error('[me/preferences PATCH]', error)
    return apiError('Failed to save preferences', 500)
  }

  return apiSuccess({ theme: body.theme, persisted: true })
})

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: { Allow: 'GET, PATCH, OPTIONS' } })
}
