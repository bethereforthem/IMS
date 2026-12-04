import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError, getPagination } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createContext, buildIntelGraph } from '@/lib/intel/graph'
import { detectCorrelations } from '@/lib/intel/correlate'
import { logIntelActivity } from '@/lib/intel/activity'
import { parseFilters, intParam } from '@/lib/intel/filters'
import { logAudit, extractAuditContext } from '@/lib/audit'
import { parseNodeId } from '@/lib/intel/types'

// ---------------------------------------------------------------------------
// Intelligence reports (spec §15).
//
// GET  /api/v1/intel/reports        list the caller's reports
// POST /api/v1/intel/reports        generate a new one for a subject
//
// A report is a SNAPSHOT. The graph, map points, timeline and correlations are
// frozen into `payload` at generation time, so the report still says what the
// investigator saw and signed even after the underlying records change. It
// references source rows and never writes to them (spec §21).
// ---------------------------------------------------------------------------

const MISSING_TABLE = 'The intelligence report store is not available. Apply database/intelligence_layer_migration.sql in Supabase.'

function isMissingTable(code?: string): boolean {
  return code === '42P01' || code === 'PGRST205'
}

export const GET = withAuth(async (req: NextRequest, { user }) => {
  try {
    const supabase = createServerSupabaseClient()
    const { pageSize, offset } = getPagination(req)
    const url = new URL(req.url)
    const mine = url.searchParams.get('mine') !== 'false'

    let q = supabase
      .from('intel_reports')
      .select('id, report_number, subject_node_id, subject_type, subject_label, investigator_id, investigator_name, investigator_badge, institution, classification, case_reference, status, finalised_at, created_at, updated_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1)

    // Own reports by default; institution-wide when explicitly asked, and
    // NISS sees across institutions in line with the existing case-read rule.
    if (mine) q = q.eq('investigator_id', user.user_id)
    else if (user.institution !== 'NISS') q = q.eq('institution', user.institution)

    const { data, count, error } = await q
    if (error) {
      if (isMissingTable(error.code)) return apiError(MISSING_TABLE, 503)
      console.error('[GET /api/v1/intel/reports]', error)
      return apiError('Failed to list intelligence reports', 500)
    }

    return apiSuccess({ reports: data ?? [], total: count ?? 0 })
  } catch (err) {
    console.error('[GET /api/v1/intel/reports]', err)
    return apiError('Internal server error', 500)
  }
}, 'intelligence:report')

export const POST = withAuth(async (req: NextRequest, { user }) => {
  try {
    const body = await req.json().catch(() => ({})) as {
      subject?: string
      depth?: number
      classification?: string
      case_reference?: string
      assessment?: string
      conclusion?: string
      recommendations?: string
      investigator_rank?: string
      investigator_phone?: string
      signature?: string
      map_image?: string
      graph_image?: string
      filters?: Record<string, string>
      status?: string
    }

    const subject = (body.subject ?? '').trim()
    if (!subject) return apiError('A subject node id is required', 400)
    const parsed = parseNodeId(subject)
    if (!parsed) return apiError('Malformed subject node id', 400)

    const url = new URL(req.url)
    for (const [k, v] of Object.entries(body.filters ?? {})) {
      if (v) url.searchParams.set(k, v)
    }
    const filters = parseFilters(url.searchParams)
    const depth = Math.min(4, Math.max(1, body.depth ?? 2))

    const supabase = createServerSupabaseClient()
    const ctx = await createContext(supabase, user, filters)
    const graph = await buildIntelGraph(ctx, subject, { depth, maxNodes: 500, filters })

    const subjectNode = graph.nodes.find(n => n.id === subject)
    if (!subjectNode) {
      return apiError('Subject not found, or you do not have access to any record describing it', 404)
    }
    if (subjectNode.restricted) {
      return apiError('You do not have access to this subject — a report cannot be generated', 403)
    }

    graph.correlations = detectCorrelations({
      nodes: graph.nodes, edges: graph.edges, geo: graph.geo,
      timeline: graph.timeline, subjectId: graph.subject_id,
    })

    // A report must never be classified above what the investigator holds, and
    // never below the most sensitive record it contains.
    const highest = graph.nodes.reduce((acc, n) => {
      const order = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']
      return order.indexOf(n.classification ?? 'UNCLASSIFIED') > order.indexOf(acc) ? (n.classification ?? acc) : acc
    }, 'UNCLASSIFIED')
    const classification = body.classification && ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET'].includes(body.classification)
      ? body.classification
      : highest

    const payload = {
      subject: subjectNode,
      graph: { nodes: graph.nodes, edges: graph.edges },
      geo: graph.geo,
      timeline: graph.timeline,
      correlations: graph.correlations,
      filters,
      depth,
      restricted_count: graph.restricted_count,
      truncated: graph.truncated,
      // Images are optional client-rendered exports of the graph and map views
      // (spec §16, §17) — data URLs, embedded so the report is self-contained.
      graph_image: body.graph_image ?? null,
      map_image: body.map_image ?? null,
      signature: body.signature ?? null,
      generated_at: graph.generated_at,
    }

    const status = body.status === 'FINAL' ? 'FINAL' : 'DRAFT'
    const { data, error } = await supabase
      .from('intel_reports')
      .insert({
        subject_node_id: subject,
        subject_type: parsed.type,
        subject_label: subjectNode.label,
        investigator_id: user.user_id,
        investigator_name: user.full_name,
        investigator_badge: user.badge_number,
        investigator_rank: body.investigator_rank ?? user.role,
        investigator_phone: body.investigator_phone ?? null,
        institution: user.institution,
        classification,
        case_reference: body.case_reference ?? null,
        payload,
        assessment: body.assessment ?? null,
        conclusion: body.conclusion ?? null,
        recommendations: body.recommendations ?? null,
        status,
        finalised_at: status === 'FINAL' ? new Date().toISOString() : null,
      })
      .select()
      .single()

    if (error) {
      if (isMissingTable(error.code)) return apiError(MISSING_TABLE, 503)
      console.error('[POST /api/v1/intel/reports]', error)
      return apiError('Failed to generate intelligence report', 500)
    }

    await logIntelActivity({
      activity: 'REPORT', actor: user, req,
      subject_node_id: subject, filters,
      result_count: graph.nodes.length,
      restricted_count: graph.restricted_count,
      depth,
    })
    await logAudit({
      event_type: 'INTEL_REPORT_GENERATED',
      action: 'CREATE',
      actor: user,
      target_type: 'intel_report',
      target_id: data.id,
      after_state: {
        report_number: data.report_number,
        subject: subjectNode.label,
        subject_node_id: subject,
        classification,
        nodes: graph.nodes.length,
        correlations: graph.correlations.length,
      },
      context: extractAuditContext(req),
    })

    return apiSuccess(data, 201)
  } catch (err) {
    console.error('[POST /api/v1/intel/reports]', err)
    return apiError('Internal server error', 500)
  }
}, 'intelligence:report')
