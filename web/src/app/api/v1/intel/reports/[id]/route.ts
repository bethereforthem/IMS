import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { logAudit, extractAuditContext } from '@/lib/audit'
import { CLEARANCE_RANK } from '@/lib/rbac'
import type { AuthPayload } from '@/lib/rbac'

// ---------------------------------------------------------------------------
// GET    /api/v1/intel/reports/[id]   read a generated intelligence report
// PUT    /api/v1/intel/reports/[id]   update the investigator's own sections
// DELETE /api/v1/intel/reports/[id]   delete a draft the caller authored
//
// A report can carry material from several institutions, so reading one is
// gated twice: by clearance against the classification stamped on the report,
// and by ownership — the author, their institution, or NISS.
// ---------------------------------------------------------------------------

const MISSING_TABLE = 'The intelligence report store is not available. Apply database/intelligence_layer_migration.sql in Supabase.'

function isMissingTable(code?: string): boolean {
  return code === '42P01' || code === 'PGRST205'
}

interface ReportRow {
  id: string
  report_number: string
  investigator_id: string | null
  institution: string | null
  classification: string
  status: string
  [key: string]: unknown
}

/** Shared read gate for all three verbs. */
function accessDenial(user: AuthPayload, report: ReportRow): string | null {
  const own = report.investigator_id === user.user_id
  const sameInstitution = report.institution === user.institution
  const oversight = user.institution === 'NISS'
  if (!own && !sameInstitution && !oversight) {
    return 'This intelligence report belongs to another institution'
  }
  const need = CLEARANCE_RANK[report.classification] ?? CLEARANCE_RANK.TOP_SECRET
  const have = CLEARANCE_RANK[user.clearance] ?? CLEARANCE_RANK.UNCLASSIFIED
  if (have < need) {
    return `This report is classified ${report.classification} — above your ${user.clearance} clearance`
  }
  return null
}

export const GET = withAuth(async (req: NextRequest, { user, params }) => {
  try {
    const id = params?.id
    if (!id) return apiError('Report id is required', 400)

    const supabase = createServerSupabaseClient()
    const { data, error } = await supabase
      .from('intel_reports')
      .select('*')
      .eq('id', id)
      .maybeSingle()

    if (error) {
      if (isMissingTable(error.code)) return apiError(MISSING_TABLE, 503)
      console.error('[GET /api/v1/intel/reports/[id]]', error)
      return apiError('Failed to load intelligence report', 500)
    }
    if (!data) return apiError('Intelligence report not found', 404)

    const denial = accessDenial(user, data as ReportRow)
    if (denial) {
      await logAudit({
        event_type: 'INTEL_REPORT_READ_DENIED',
        action: 'READ', actor: user,
        target_type: 'intel_report', target_id: id,
        justification: denial,
        context: extractAuditContext(req),
      })
      return apiError(denial, 403)
    }

    await logAudit({
      event_type: 'INTEL_REPORT_READ',
      action: 'READ', actor: user,
      target_type: 'intel_report', target_id: id,
      context: extractAuditContext(req),
    })

    return apiSuccess(data)
  } catch (err) {
    console.error('[GET /api/v1/intel/reports/[id]]', err)
    return apiError('Internal server error', 500)
  }
}, 'intelligence:report')

export const PUT = withAuth(async (req: NextRequest, { user, params }) => {
  try {
    const id = params?.id
    if (!id) return apiError('Report id is required', 400)

    const body = await req.json().catch(() => ({})) as {
      assessment?: string
      conclusion?: string
      recommendations?: string
      case_reference?: string
      status?: string
      signature?: string
      graph_image?: string
      map_image?: string
    }

    const supabase = createServerSupabaseClient()
    const { data: existing, error: readErr } = await supabase
      .from('intel_reports')
      .select('*')
      .eq('id', id)
      .maybeSingle()

    if (readErr) {
      if (isMissingTable(readErr.code)) return apiError(MISSING_TABLE, 503)
      return apiError('Failed to load intelligence report', 500)
    }
    if (!existing) return apiError('Intelligence report not found', 404)

    const report = existing as ReportRow
    // Only the author edits the analysis. Colleagues can read a report; they
    // cannot put words in its author's assessment section.
    if (report.investigator_id !== user.user_id) {
      return apiError('Only the investigator who generated this report may edit it', 403)
    }
    if (report.status === 'FINAL') {
      return apiError('This report has been finalised and can no longer be edited', 409)
    }

    const patch: Record<string, unknown> = {}
    if (body.assessment !== undefined) patch.assessment = body.assessment
    if (body.conclusion !== undefined) patch.conclusion = body.conclusion
    if (body.recommendations !== undefined) patch.recommendations = body.recommendations
    if (body.case_reference !== undefined) patch.case_reference = body.case_reference
    if (body.status === 'FINAL') {
      patch.status = 'FINAL'
      patch.finalised_at = new Date().toISOString()
    }

    // Signature and exported images live inside the frozen payload so the whole
    // report renders from one JSON read.
    if (body.signature !== undefined || body.graph_image !== undefined || body.map_image !== undefined) {
      const payload = (report.payload ?? {}) as Record<string, unknown>
      patch.payload = {
        ...payload,
        ...(body.signature !== undefined ? { signature: body.signature } : {}),
        ...(body.graph_image !== undefined ? { graph_image: body.graph_image } : {}),
        ...(body.map_image !== undefined ? { map_image: body.map_image } : {}),
        ...(body.assessment !== undefined ? { assessment: body.assessment } : {}),
        ...(body.conclusion !== undefined ? { conclusion: body.conclusion } : {}),
        ...(body.recommendations !== undefined ? { recommendations: body.recommendations } : {}),
      }
    }

    if (Object.keys(patch).length === 0) {
      return apiError('No changes supplied', 400)
    }

    const { data, error } = await supabase
      .from('intel_reports')
      .update(patch)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      console.error('[PUT /api/v1/intel/reports/[id]]', error)
      return apiError('Failed to update intelligence report', 500)
    }

    await logAudit({
      event_type: patch.status === 'FINAL' ? 'INTEL_REPORT_FINALISED' : 'INTEL_REPORT_UPDATED',
      action: 'UPDATE', actor: user,
      target_type: 'intel_report', target_id: id,
      before_state: { status: report.status },
      after_state: { status: data.status, report_number: data.report_number },
      context: extractAuditContext(req),
    })

    return apiSuccess(data)
  } catch (err) {
    console.error('[PUT /api/v1/intel/reports/[id]]', err)
    return apiError('Internal server error', 500)
  }
}, 'intelligence:report')

export const DELETE = withAuth(async (req: NextRequest, { user, params }) => {
  try {
    const id = params?.id
    if (!id) return apiError('Report id is required', 400)

    const supabase = createServerSupabaseClient()
    const { data: existing, error: readErr } = await supabase
      .from('intel_reports')
      .select('id, report_number, investigator_id, status')
      .eq('id', id)
      .maybeSingle()

    if (readErr) {
      if (isMissingTable(readErr.code)) return apiError(MISSING_TABLE, 503)
      return apiError('Failed to load intelligence report', 500)
    }
    if (!existing) return apiError('Intelligence report not found', 404)
    if (existing.investigator_id !== user.user_id) {
      return apiError('Only the investigator who generated this report may delete it', 403)
    }
    // A finalised report is a signed intelligence product — it stays on record.
    if (existing.status === 'FINAL') {
      return apiError('Finalised intelligence reports cannot be deleted', 409)
    }

    const { error } = await supabase.from('intel_reports').delete().eq('id', id)
    if (error) {
      console.error('[DELETE /api/v1/intel/reports/[id]]', error)
      return apiError('Failed to delete intelligence report', 500)
    }

    await logAudit({
      event_type: 'INTEL_REPORT_DELETED',
      action: 'DELETE', actor: user,
      target_type: 'intel_report', target_id: id,
      before_state: { report_number: existing.report_number },
      context: extractAuditContext(req),
    })

    return apiSuccess({ deleted: true, id })
  } catch (err) {
    console.error('[DELETE /api/v1/intel/reports/[id]]', err)
    return apiError('Internal server error', 500)
  }
}, 'intelligence:report')
