import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createContext } from '@/lib/intel/graph'
import { intelSearch } from '@/lib/intel/search'
import { logIntelActivity } from '@/lib/intel/activity'
import { parseFilters } from '@/lib/intel/filters'
import { RESTRICTED_NOTICE } from '@/lib/intel/access'

// ---------------------------------------------------------------------------
// GET /api/v1/intel/search
//
// The unified intelligence search (spec §1). One query string is matched
// against every identifier the system holds — name, National ID, passport,
// telephone, email, case reference, IMS reference, vehicle registration,
// location and date — across every institution the caller is permitted to see.
//
// Query params:
//   q            search term (min 2 chars)
//   limit        max hits (default 40, cap 100)
//   institution, case_status, crime_type, person_role, date_from, date_to,
//   province, district, sector, cell, village, entity_types, record_type
//
// This route intentionally does NOT scope to the caller's own institution.
// Scoping is by permission, enforced per record — records the caller cannot
// read come back as restricted stubs so a cross-institution lead is visible
// without its content being disclosed.
// ---------------------------------------------------------------------------
export const GET = withAuth(async (req: NextRequest, { user }) => {
  try {
    const url = new URL(req.url)
    const q = (url.searchParams.get('q') ?? '').trim()

    if (q.length < 2) {
      return apiSuccess({ hits: [], kinds: [], total: 0, restricted_count: 0, query: q })
    }

    const rawLimit = parseInt(url.searchParams.get('limit') ?? '40', 10)
    const limit = Math.min(100, Math.max(1, isNaN(rawLimit) ? 40 : rawLimit))
    const filters = parseFilters(url.searchParams)

    const supabase = createServerSupabaseClient()
    const ctx = await createContext(supabase, user, filters)
    const result = await intelSearch(ctx, q, filters, limit)

    await logIntelActivity({
      activity: 'SEARCH',
      actor: user,
      req,
      query: q,
      query_kinds: result.kinds,
      filters,
      result_count: result.total,
      restricted_count: result.restricted_count,
    })

    return apiSuccess({
      ...result,
      query: q,
      restricted_notice: result.restricted_count > 0 ? RESTRICTED_NOTICE : null,
    })
  } catch (err) {
    console.error('[GET /api/v1/intel/search]', err)
    return apiError('Intelligence search failed', 500)
  }
}, 'intelligence:search')
