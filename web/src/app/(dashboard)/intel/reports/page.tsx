'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  intelApi, CLASSIFICATION_CLS, ENTITY_LABEL, dateTime,
  type IntelReportSummary, type EntityType,
} from '@/lib/intel-client'
import { apiErrorMessage } from '@/lib/api'
import { generateIntelReportPdf } from '@/lib/intel-report-pdf'
import { useAuth } from '@/hooks/useAuth'
import { useTranslation } from '@/components/shared/I18nProvider'
import {
  FileSearch, Download, Loader2, Trash2, Lock, ExternalLink, RefreshCw, ArrowLeft,
} from 'lucide-react'
import toast from 'react-hot-toast'
import clsx from 'clsx'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { InfoDot } from '@/components/shared/Tooltip'

// ---------------------------------------------------------------------------
// Intelligence report register.
//
// Every report generated in the workspace is a numbered, audited record. This
// page is the register of them: the investigator's own by default, or their
// institution's, so a supervisor can see what analysis has been produced
// without going through the audit log.
// ---------------------------------------------------------------------------

/**
 * The signed-in user's id.
 *
 * `AuthUser` declares `id`, but on a page reload `useAuth` hydrates the user by
 * decoding the JWT, whose claim is named `user_id` — so only one of the two is
 * populated depending on how the session was established. Both are read here
 * rather than changing the shared type, which every dashboard depends on.
 *
 * This only drives whether the delete button is shown; the API independently
 * enforces that a report can only be deleted by its author.
 */
function currentUserId(user: unknown): string | null {
  const u = user as { id?: string; user_id?: string } | null | undefined
  return u?.id ?? u?.user_id ?? null
}

export default function IntelReportsPage() {
  const confirm = useConfirm()
  const { user } = useAuth()
  const { t } = useTranslation()
  const myId = currentUserId(user)
  const [reports, setReports] = useState<IntelReportSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<'mine' | 'institution'>('mine')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const { data } = await intelApi.listReports(scope === 'mine')
      setReports(data.reports ?? [])
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not load intelligence reports.'))
      setReports([])
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => { void load() }, [load])

  const download = async (id: string) => {
    const report = reports.find(r => r.id === id)
    if (!await confirm({
      title: 'Download this intelligence report?',
      message: 'A classified document leaves the system as a file on your device. '
        + 'You remain accountable for where it goes next.',
      details: report
        ? [`${report.report_number} · ${report.classification.replace(/_/g, ' ')}`]
        : undefined,
      confirmLabel: 'Download',
      tone: 'download',
    })) return

    setBusyId(id)
    try {
      const { data } = await intelApi.getReport(id)
      await generateIntelReportPdf({
        report_number: data.report_number,
        classification: data.classification,
        case_reference: data.case_reference,
        created_at: data.created_at,
        investigator: {
          full_name: data.investigator_name ?? 'Unknown',
          badge_number: data.investigator_badge ?? '—',
          rank: data.investigator_rank,
          institution: data.institution ?? '—',
          telephone: data.investigator_phone,
        },
        subject: data.payload.subject,
        nodes: data.payload.graph.nodes,
        edges: data.payload.graph.edges,
        geo: data.payload.geo,
        timeline: data.payload.timeline,
        correlations: data.payload.correlations,
        assessment: data.assessment,
        conclusion: data.conclusion,
        recommendations: data.recommendations,
        graph_image: data.payload.graph_image ?? null,
        map_image: data.payload.map_image ?? null,
        signature: data.payload.signature ?? null,
        restricted_count: data.payload.restricted_count,
        filters: data.payload.filters,
        depth: data.payload.depth,
      })
      toast.success(`${data.report_number} downloaded`)
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not render this report.'))
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (report: IntelReportSummary) => {
    if (!await confirm({
      title: 'Delete this draft report?',
      message: 'The draft and everything in it are removed. This cannot be undone.',
      details: [`${report.report_number} · ${report.classification.replace(/_/g, ' ')}`],
      confirmLabel: 'Delete',
      tone: 'danger',
    })) return

    setBusyId(report.id)
    try {
      await intelApi.deleteReport(report.id)
      setReports(prev => prev.filter(r => r.id !== report.id))
      toast.success(`${report.report_number} deleted`)
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not delete this report.'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {/* The workspace no longer has a sidebar of its own, so the way back
              is here rather than in the nav. */}
          <Link
            href="/intel"
            className="mb-1 inline-flex items-center gap-1 text-[13px] font-medium text-slate-400 transition hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" /> {t('intel.backToWorkspace')}
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-bold text-white">
            <FileSearch className="h-5 w-5 text-accent-400" />
            {t('intel.reportsTitle')}
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Intelligence products generated from the investigation workspace. Each one is signed and recorded — downloading a report is itself an audited action."
            />
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('intel.reportsSubtitle')}
          </p>
        </div>
        <div className="flex gap-2">
          <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
            <ScopeTab active={scope === 'mine'} onClick={() => setScope('mine')}>My reports</ScopeTab>
            <ScopeTab active={scope === 'institution'} onClick={() => setScope('institution')}>
              {user?.institution ?? 'Institution'}
            </ScopeTab>
          </div>
          <button
            onClick={() => void load()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600"
          >
            <RefreshCw className={clsx('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
          </button>
          <Link
            href="/intel"
            className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-500"
          >
            <ExternalLink className="h-3.5 w-3.5" /> New analysis
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-900 bg-red-950/40 p-4">
          <p className="text-xs text-red-300">{error}</p>
        </div>
      )}

      {loading && reports.length === 0 && !error && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900 py-14 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading reports…
        </div>
      )}

      {!loading && reports.length === 0 && !error && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 py-14 text-center">
          <FileSearch className="mx-auto h-8 w-8 text-slate-700" />
          <p className="mt-3 text-sm font-medium text-slate-400">No intelligence reports yet.</p>
          <p className="mt-1 text-xs text-slate-600">
            Run an analysis in the workspace and choose &quot;Generate intelligence report&quot;.
          </p>
        </div>
      )}

      {reports.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-800 text-[12px] uppercase tracking-wider text-slate-500">
                <th className="px-4 py-2.5 font-bold">Report</th>
                <th className="px-4 py-2.5 font-bold">Subject</th>
                <th className="px-4 py-2.5 font-bold">Classification</th>
                <th className="px-4 py-2.5 font-bold">Investigator</th>
                <th className="px-4 py-2.5 font-bold">Generated</th>
                <th className="px-4 py-2.5 font-bold">Status</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {reports.map(r => (
                <tr key={r.id} className="transition hover:bg-slate-800/40">
                  <td className="px-4 py-2.5">
                    <p className="font-mono text-xs font-semibold text-slate-200">{r.report_number}</p>
                    {r.case_reference && (
                      <p className="font-mono text-[12px] text-slate-500">{r.case_reference}</p>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/intel?subject=${encodeURIComponent(r.subject_node_id)}`}
                      className="text-xs font-medium text-sky-400 hover:text-sky-300"
                    >
                      {r.subject_label}
                    </Link>
                    <p className="text-[12px] text-slate-500">
                      {ENTITY_LABEL[r.subject_type as EntityType] ?? r.subject_type}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={clsx('rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                      CLASSIFICATION_CLS[r.classification] ?? 'bg-slate-800 text-slate-400')}>
                      {r.classification.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="text-xs text-slate-300">{r.investigator_name ?? '—'}</p>
                    <p className="font-mono text-[12px] text-slate-500">
                      {r.investigator_badge ?? ''}{r.institution ? ` · ${r.institution}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="text-[13px] text-slate-400">{dateTime(r.created_at)}</p>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={clsx(
                      'flex w-fit items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                      r.status === 'FINAL' ? 'bg-emerald-950 text-emerald-400' : 'bg-slate-800 text-slate-400'
                    )}>
                      {r.status === 'FINAL' && <Lock className="h-2.5 w-2.5" />}
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button
                        onClick={() => void download(r.id)}
                        disabled={busyId === r.id}
                        title="Download PDF"
                        className="rounded p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
                      >
                        {busyId === r.id
                          ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          : <Download className="h-3.5 w-3.5" />}
                      </button>
                      {r.status === 'DRAFT' && !!myId && r.investigator_id === myId && (
                        <AsyncButton busyLabel="Deleting the draft…"
                          onClick={() => remove(r)}
                          disabled={busyId === r.id}
                          title="Delete draft"
                          className="rounded p-1.5 text-slate-500 transition hover:bg-red-950 hover:text-red-400 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </AsyncButton>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ScopeTab({ active, onClick, children }: {
  active: boolean; onClick: () => void; children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'rounded px-2.5 py-1.5 text-[13px] font-medium transition',
        active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-800/60'
      )}
    >
      {children}
    </button>
  )
}
