import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createContext, buildIntelGraph } from '@/lib/intel/graph'
import { logIntelActivity } from '@/lib/intel/activity'
import { parseFilters } from '@/lib/intel/filters'
import { RESTRICTED_NOTICE } from '@/lib/intel/access'
import { parseNodeId } from '@/lib/intel/types'
import type { GraphNode, GraphEdge, Provenance } from '@/lib/intel/types'
import { loadProfileRow, buildPersonProfile, type PersonProfile } from '@/lib/intel/person-profile'

// ---------------------------------------------------------------------------
// GET /api/v1/intel/entity?id=<node id>
//
// The Intelligence Detail Panel behind a node click (spec §6). Returns the
// entity itself, everything one hop away grouped by relationship, its timeline,
// its mapped locations, and — critically — the source of every fact:
// which institution recorded it, in what kind of record, under what reference,
// when it was recorded and when the event itself occurred.
//
// The node id is passed as a query param rather than a path segment because ids
// carry a ':' separator (`person:<uuid>`), which is awkward in a route path.
// ---------------------------------------------------------------------------
export const GET = withAuth(async (req: NextRequest, { user }) => {
  try {
    const url = new URL(req.url)
    const id = (url.searchParams.get('id') ?? '').trim()
    if (!id) return apiError('An entity id is required', 400)

    const parsed = parseNodeId(id)
    if (!parsed) return apiError('Malformed entity id', 400)

    const filters = parseFilters(url.searchParams)
    const supabase = createServerSupabaseClient()
    const ctx = await createContext(supabase, user, filters)

    const graph = await buildIntelGraph(ctx, id, { depth: 1, maxNodes: 250, filters })
    const entity = graph.nodes.find(n => n.id === id)

    if (!entity) {
      return apiError('Entity not found, or you do not have access to any record describing it', 404)
    }

    await logIntelActivity({
      activity: 'ENTITY',
      actor: user,
      req,
      subject_node_id: id,
      result_count: graph.nodes.length,
      restricted_count: graph.restricted_count,
      depth: 1,
    })

    if (entity.restricted) {
      return apiSuccess({
        entity,
        restricted: true,
        message: RESTRICTED_NOTICE,
        reason: entity.restricted_reason,
        related: [],
        timeline: [],
        geo: [],
        sources: [],
      })
    }

    // The full civil profile — only for registry persons, which are the nodes
    // keyed by a suspect uuid. Report-only people (`person:rp:…`) have no
    // registry record to profile, and inventing one would assert an identity
    // the source records never did.
    let profile: PersonProfile | null = null
    if (parsed.type === 'person' && !parsed.key.startsWith('rp:')) {
      const { data: registry } = await supabase
        .from('suspects')
        .select('id, full_name, date_of_birth, gender, nationality, national_id_hash, passport_number, owning_institution, clearance_level, status, ims_reference')
        .eq('id', parsed.key)
        .maybeSingle()

      if (registry) {
        const { row, storeUnavailable } = await loadProfileRow(supabase, parsed.key)
        profile = buildPersonProfile({
          registry: registry as Record<string, unknown>,
          profileRow: row,
          storeUnavailable,
          nodeId: id,
          nodes: graph.nodes,
          edges: graph.edges,
          institutions: entity.institutions,
        })
      }
    }

    return apiSuccess({
      entity,
      restricted: false,
      profile,
      related: groupRelated(id, graph.nodes, graph.edges),
      timeline: graph.timeline.filter(t => t.node_id === id || graph.nodes.some(n => n.id === t.node_id)),
      geo: graph.geo,
      sources: collectSources(entity, graph.edges, id),
      restricted_count: graph.restricted_count,
      restricted_notice: graph.restricted_count > 0 ? RESTRICTED_NOTICE : null,
      generated_at: graph.generated_at,
    })
  } catch (err) {
    console.error('[GET /api/v1/intel/entity]', err)
    return apiError('Failed to load entity intelligence', 500)
  }
}, 'intelligence:search')

interface RelatedGroup {
  relationship: string
  label: string
  confidence: string
  items: {
    node: GraphNode
    basis: string
    confidence: string
    occurred_at: string | null
    provenance: Provenance
  }[]
}

/**
 * Group the one-hop neighbourhood by relationship type.
 *
 * Investigators read a profile as "which cases, which phones, which addresses",
 * not as a flat edge list — so the panel is organised by the relationship, with
 * the DIRECT groups ahead of the INFERRED ones.
 */
function groupRelated(id: string, nodes: GraphNode[], edges: GraphEdge[]): RelatedGroup[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const groups = new Map<string, RelatedGroup>()

  for (const e of edges) {
    if (e.source !== id && e.target !== id) continue
    const otherId = e.source === id ? e.target : e.source
    const node = byId.get(otherId)
    if (!node) continue

    const key = `${e.type}|${e.confidence}`
    const group = groups.get(key) ?? {
      relationship: e.type,
      label: e.label,
      confidence: e.confidence,
      items: [],
    }
    group.items.push({
      node,
      basis: e.basis,
      confidence: e.confidence,
      occurred_at: e.occurred_at ?? null,
      provenance: e.provenance,
    })
    groups.set(key, group)
  }

  return [...groups.values()].sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === 'DIRECT' ? -1 : 1
    return b.items.length - a.items.length
  })
}

/**
 * Every source record that says anything about this entity — spec §6's
 * "Source Information" block. Deduplicated by table+row.
 */
function collectSources(entity: GraphNode, edges: GraphEdge[], id: string): Provenance[] {
  const seen = new Set<string>()
  const out: Provenance[] = []

  const add = (p: Provenance) => {
    const key = `${p.source_table}:${p.source_id}:${p.record_type}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(p)
  }

  for (const p of entity.provenance) add(p)
  for (const e of edges) {
    if (e.source === id || e.target === id) add(e.provenance)
  }
  return out
}
