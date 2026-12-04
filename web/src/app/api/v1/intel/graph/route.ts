import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createContext, buildIntelGraph } from '@/lib/intel/graph'
import { intelSearch } from '@/lib/intel/search'
import { detectCorrelations } from '@/lib/intel/correlate'
import { logIntelActivity } from '@/lib/intel/activity'
import { parseFilters, intParam } from '@/lib/intel/filters'
import { RESTRICTED_NOTICE } from '@/lib/intel/access'
import { parseNodeId } from '@/lib/intel/types'

// ---------------------------------------------------------------------------
// GET /api/v1/intel/graph
//
// Builds the investigation graph for a subject (spec §2–§4, §7, §8, §13) and
// returns the four synchronized views in one payload:
//
//   nodes/edges  — WHO is connected to WHO
//   geo          — WHERE it happened
//   timeline     — WHEN it happened
//   correlations — which patterns are worth a second look
//
// Query params:
//   subject   node id, e.g. 'person:<uuid>' or 'case:<uuid>'
//   q         alternative to subject — resolves the top search hit
//   depth     1–4 hops (default 2)
//   max_nodes 50–800 (default 400)
//   + all the filters accepted by /intel/search
//
// The whole traversal is server-side and depth/budget bounded, so no request
// can pull the database into the browser (spec §22).
// ---------------------------------------------------------------------------
export const GET = withAuth(async (req: NextRequest, { user }) => {
  try {
    const url = new URL(req.url)
    const params = url.searchParams

    let subject = (params.get('subject') ?? '').trim()
    const q = (params.get('q') ?? '').trim()
    const filters = parseFilters(params)
    const depth = intParam(params, 'depth', 2, 1, 4)
    const maxNodes = intParam(params, 'max_nodes', 400, 50, 800)

    const supabase = createServerSupabaseClient()
    const ctx = await createContext(supabase, user, filters)

    // `q` is a convenience for "search and open the best match" — the graph
    // still needs a concrete subject node to expand from.
    let resolvedFrom: string | null = null
    if (!subject && q.length >= 2) {
      const result = await intelSearch(ctx, q, filters, 5)
      const best = result.hits.find(h => !h.node.restricted) ?? result.hits[0]
      if (!best) {
        return apiSuccess({
          nodes: [], edges: [], geo: [], timeline: [], correlations: [],
          subject_id: null, restricted_count: 0, truncated: false,
          generated_at: new Date().toISOString(),
          message: `No intelligence records match "${q}".`,
        })
      }
      subject = best.node.id
      resolvedFrom = q
    }

    if (!subject) {
      return apiError('A subject node id or a search term (q) is required', 400)
    }
    if (!parseNodeId(subject)) {
      return apiError('Malformed subject node id', 400)
    }

    const graph = await buildIntelGraph(ctx, subject, { depth, maxNodes, filters })

    graph.correlations = detectCorrelations({
      nodes: graph.nodes,
      edges: graph.edges,
      geo: graph.geo,
      timeline: graph.timeline,
      subjectId: graph.subject_id,
    })

    await logIntelActivity({
      activity: 'GRAPH',
      actor: user,
      req,
      query: resolvedFrom,
      subject_node_id: subject,
      filters,
      result_count: graph.nodes.length,
      restricted_count: graph.restricted_count,
      depth,
    })

    return apiSuccess({
      ...graph,
      depth,
      resolved_from: resolvedFrom,
      restricted_notice: graph.restricted_count > 0 ? RESTRICTED_NOTICE : null,
    })
  } catch (err) {
    console.error('[GET /api/v1/intel/graph]', err)
    return apiError('Failed to build intelligence graph', 500)
  }
}, 'intelligence:search')
