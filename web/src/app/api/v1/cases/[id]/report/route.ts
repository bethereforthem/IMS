import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { logAudit } from '@/lib/audit'
import { assertRwLocations } from '@/lib/rw-locations-server'
import { RW_LEVELS } from '@/lib/rw-locations'
import { assertCaseAccess } from '@/lib/case-access'

// ---------------------------------------------------------------------------
// GET /api/v1/cases/[id]/report
// ---------------------------------------------------------------------------
export const GET = withAuth(async (_req: NextRequest, { user, params }) => {
  const caseId = (params as { id: string }).id
  try {
    const supabase = createServerSupabaseClient()

    // The report holds the case's victims, suspects, witnesses and their home
    // addresses — the most sensitive payload attached to a case — and this
    // route never checked whether the caller may open the case it belongs to.
    const denial = await assertCaseAccess(supabase, user, caseId)
    if (denial) {
      await logAudit({
        event_type: 'REPORT_READ_DENIED', action: 'READ', actor: user,
        target_type: 'investigation_report', target_id: caseId,
      })
      return apiError(denial.message, denial.status)
    }

    const { data, error } = await supabase
      .from('investigation_reports')
      .select('*')
      .eq('case_id', caseId)
      .single()

    if (error && error.code !== 'PGRST116') {
      console.error('[GET /api/v1/cases/:id/report]', error)
      return apiError('Failed to fetch report', 500)
    }

    return apiSuccess(data ?? null)
  } catch (err) {
    console.error('[GET /api/v1/cases/:id/report]', err)
    return apiError('Internal server error', 500)
  }
}, 'cases:read')

// ---------------------------------------------------------------------------
// PUT /api/v1/cases/[id]/report  — upsert draft or submit
// ---------------------------------------------------------------------------
export const PUT = withAuth(async (req: NextRequest, { user, params }) => {
  const caseId = (params as { id: string }).id
  try {
    const body = await req.json()
    const { report_data, status } = body as { report_data: Record<string, unknown>; status?: string }

    if (!report_data) return apiError('report_data is required', 400)

    const supabase = createServerSupabaseClient()

    // Without this an investigator could overwrite the investigation report of
    // any case by id, including another institution's and above their clearance.
    const denial = await assertCaseAccess(supabase, user, caseId)
    if (denial) {
      await logAudit({
        event_type: 'REPORT_WRITE_DENIED', action: 'UPDATE', actor: user,
        target_type: 'investigation_report', target_id: caseId,
      })
      return apiError(denial.message, denial.status)
    }

    const { data: existing } = await supabase
      .from('investigation_reports')
      .select('id, report_data')
      .eq('case_id', caseId)
      .single()

    // Re-validate the administrative chains against the official dataset. The
    // client cascade cannot be trusted on its own, and sector/cell/village
    // names repeat across the country — so "Karambi" is only meaningful once it
    // has been checked against its parents.
    //
    // Only chains the caller actually changed are checked on a draft save.
    // Validating the whole payload every time made every stored report
    // un-editable: reports predating this validation hold chains that do not
    // match the dataset (a report filed against Musanze district carries sector
    // "Gitega", which belongs to Nyanza), so opening one, correcting a
    // typo and saving was rejected with an error about an address the
    // investigator had not touched. A submission is still validated in full —
    // a report cannot be filed with a bad chain, it just can no longer be
    // trapped in an unsaveable state on the way there.
    const isSubmission = status === 'SUBMITTED'
    const previous = (existing?.report_data ?? null) as Record<string, unknown> | null
    const sameChain = (a: unknown, b: unknown): boolean => {
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
      const x = a as Record<string, unknown>, y = b as Record<string, unknown>
      return RW_LEVELS.every(l => (x[l] ?? '') === (y[l] ?? ''))
    }

    const checks: { label: string; value: unknown }[] = []
    if (isSubmission || !sameChain(report_data.crime_info, previous?.crime_info)) {
      checks.push({ label: 'Crime scene', value: report_data.crime_info })
    }
    for (const group of ['victims', 'suspects', 'witnesses'] as const) {
      const people = report_data[group]
      if (!Array.isArray(people)) continue
      const before = Array.isArray(previous?.[group]) ? previous![group] as unknown[] : []
      people.forEach((person, i) => {
        if (isSubmission || !sameChain(person, before[i])) {
          checks.push({ label: `${group.slice(0, -1)} ${i + 1} address`, value: person })
        }
      })
    }

    const locationCheck = assertRwLocations(checks)
    if (!locationCheck.ok) {
      return apiError(locationCheck.errors.join('; '), 400)
    }

    const payload: Record<string, unknown> = {
      case_id: caseId,
      report_data,
      updated_at: new Date().toISOString(),
    }

    if (status) {
      payload.status = status
      if (isSubmission) {
        payload.submitted_by = user.user_id
        payload.submitted_at = new Date().toISOString()
      }
    }

    let result
    if (existing) {
      const { data, error } = await supabase
        .from('investigation_reports')
        .update(payload)
        .eq('case_id', caseId)
        .select()
        .single()
      if (error) {
        console.error('[PUT /api/v1/cases/:id/report] update', error)
        return apiError('Failed to save report', 500)
      }
      result = data
    } else {
      payload.created_by = user.user_id
      const { data, error } = await supabase
        .from('investigation_reports')
        .insert(payload)
        .select()
        .single()
      if (error) {
        console.error('[PUT /api/v1/cases/:id/report] insert', error)
        return apiError('Failed to save report', 500)
      }
      result = data
    }

    await logAudit({
      event_type: status === 'SUBMITTED' ? 'REPORT_SUBMITTED' : 'REPORT_SAVED',
      action: status === 'SUBMITTED' ? 'SUBMIT' : 'UPDATE',
      actor: user,
      target_type: 'investigation_report',
      target_id: result.id,
      after_state: { case_id: caseId, status: result.status },
    })

    return apiSuccess(result)
  } catch (err) {
    console.error('[PUT /api/v1/cases/:id/report]', err)
    return apiError('Internal server error', 500)
  }
}, 'cases:write')
