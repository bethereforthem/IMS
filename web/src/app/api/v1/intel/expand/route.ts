import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createContext, GraphAccumulator, expandOne } from '@/lib/intel/graph'
import { logIntelActivity } from '@/lib/intel/activity'
import { parseFilters, intParam } from '@/lib/intel/filters'
import { RESTRICTED_NOTICE } from '@/lib/intel/access'
import { parseNodeId } from '@/lib/intel/types'

// ---------------------------------------------------------------------------
// GET /api/v1/intel/expand?id=<node id>
//
// One more hop around a single node — the "expand this node" interaction in the
// graph (spec §4). This is what makes second- and third-degree discovery
// affordable: the client asks for exactly the branch the investigator clicked
// instead of re-requesting a deeper whole-graph, and merges the fragment into
// the graph it already has. Node ids are deterministic, so merging is a plain
// map union with no reconciliation.
// ---------------------------------------------------------------------------
export const GET = withAuth(async (req: NextRequest, { user }) => {
  try {
    const url = new URL(req.url)
    const id = (url.searchParams.get('id') ?? '').trim()
    if (!id) return apiError('A node id is required', 400)
    if (!parseNodeId(id)) return apiError('Malformed node id', 400)

    const filters = parseFilters(url.searchParams)
    const hops = intParam(url.searchParams, 'hops', 1, 1, 2)
    const maxNodes = intParam(url.searchParams, 'max_nodes', 150, 20, 400)

    const supabase = createServerSupabaseClient()
    const ctx = await createContext(supabase, user, filters)

    const acc = new GraphAccumulator(maxNodes, maxNodes * 3)
    let frontier = [id]
    const visited = new Set<string>()

    for (let h = 0; h < hops; h++) {
      const next: string[] = []
      for (const nodeId of frontier) {
        if (visited.has(nodeId)) continue
        visited.add(nodeId)
        if (acc.full) break
        next.push(...await expandOne(ctx, acc, nodeId, h))
      }
      if (acc.full) { acc.truncated = true; break }
      frontier = [...new Set(next)]
      if (!frontier.length) break
    }

    await logIntelActivity({
      activity: 'EXPAND',
      actor: user,
      req,
      subject_node_id: id,
      result_count: acc.nodes.size,
      restricted_count: acc.restricted.size,
      depth: hops,
    })

    return apiSuccess({
      nodes: [...acc.nodes.values()],
      edges: [...acc.edges.values()],
      geo: [...acc.geo.values()],
      timeline: [...acc.timeline.values()].sort((a, b) => a.at.localeCompare(b.at)),
      expanded: id,
      truncated: acc.truncated,
      restricted_count: acc.restricted.size,
      restricted_notice: acc.restricted.size > 0 ? RESTRICTED_NOTICE : null,
      generated_at: new Date().toISOString(),
    })
  } catch (err) {
    console.error('[GET /api/v1/intel/expand]', err)
    return apiError('Failed to expand node', 500)
  }
}, 'intelligence:search')
