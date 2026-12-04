'use client'
/**
 * RIB convocation register (mandate 2c).
 *
 * A summons, and what became of it. The Outstanding queue is the working view:
 * everyone who has not answered, longest overdue first.
 *
 * Overdue is never a stored flag — the server derives it from `report_by` in
 * UTC on every read, so this page renders `effective_status`, not `status`.
 */
import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { convocationsApi, apiErrorMessage } from '@/lib/api'
import { hasPermission } from '@/lib/rbac'
import { StatCard } from '@/components/shared/StatCard'
import { IssueConvocationModal } from '@/components/shared/IssueConvocationModal'
import { ClearConvocationDialog } from '@/components/shared/ClearConvocationDialog'
import { EscalateConvocationDialog } from '@/components/shared/EscalateConvocationDialog'
import {
  Gavel, AlertTriangle, CheckCircle2, Briefcase, Search, Loader2, Plus,
  ChevronLeft, ChevronRight, UserCheck, Trash2, ArrowUpRight, Clock,
} from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import type { ConvocationRecord } from '@/types'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { InfoDot, Tooltip } from '@/components/shared/Tooltip'
import { CONVOCATION_STATUS, useGlossary } from '@/lib/glossary'

const PAGE_SIZE = 25
const STATUSES = ['ALL', 'ISSUED', 'NON_COMPLIANT', 'COMPLIED', 'ESCALATED_TO_CASE'] as const
type StatusFilter = (typeof STATUSES)[number]

const STATUS_CLS: Record<string, string> = {
  ISSUED:            'bg-blue-950 text-blue-400',
  NON_COMPLIANT:     'bg-red-950 text-red-400',
  COMPLIED:          'bg-green-950 text-green-400',
  ESCALATED_TO_CASE: 'bg-purple-950 text-purple-400',
  CLEARED_INNOCENT:  'bg-slate-800 text-slate-400',
}

export default function ConvocationsPage() {
  const describe = useGlossary()
  const { user } = useAuth()
  const canWrite = !!user && hasPermission(user.role, 'convocation:write')

  const [rows, setRows] = useState<ConvocationRecord[]>([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<{
    issued_count: number; outstanding_count: number; complied_count: number
    escalated_count: number; longest_overdue_days: number
  } | null>(null)

  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [overdueOnly, setOverdueOnly] = useState(true)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [issuing, setIssuing] = useState(false)
  const [clearing, setClearing] = useState<ConvocationRecord | null>(null)
  const [escalating, setEscalating] = useState<ConvocationRecord | null>(null)
  const [flash, setFlash] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, tiles] = await Promise.all([
        convocationsApi.list({
          status: status === 'ALL' ? undefined : status,
          overdue_only: overdueOnly || undefined,
          q: q.trim() || undefined,
          page,
          page_size: PAGE_SIZE,
        }),
        convocationsApi.stats(),
      ])
      setRows(list.data?.convocations ?? [])
      setTotal(list.data?.total ?? 0)
      setStats(tiles.data ?? null)
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not load the convocation register.'))
      setRows([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [status, overdueOnly, q, page])

  useEffect(() => { void load() }, [load])
  useEffect(() => { setPage(1) }, [status, overdueOnly, q])

  async function markAppeared(record: ConvocationRecord) {
    try {
      await convocationsApi.recordAppearance(record.id, {})
      setFlash(`${record.convocation_reference} — appearance recorded.`)
      void load()
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not record the appearance.'))
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Convocation Register</h1>
            <InfoDot
              side="bottom"
              label="What this page shows"
              content="A convocation is a written summons asking someone to come in and answer questions. It is not an arrest and not a charge. This register tracks who was summoned, who came, and who did not."
            />
          </div>
          <p className="text-sm text-slate-400 mt-0.5">
            Summonses issued, and who has not answered them
          </p>
        </div>
        {canWrite && (
          <button onClick={() => setIssuing(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-900/60 hover:bg-teal-900
                       border border-teal-800 px-3 py-2 text-sm font-medium text-teal-100">
            <Plus className="h-4 w-4" aria-hidden /> Issue Convocation
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Outstanding" value={stats?.outstanding_count ?? 0}
          icon={AlertTriangle} variant="danger"
          sub={stats?.longest_overdue_days
            ? `Longest ${stats.longest_overdue_days} days overdue` : undefined}
          description="People summoned who have not come in and whose date has already passed. Each one is a person the unit is still waiting on." />
        <StatCard label="Issued" value={stats?.issued_count ?? 0} icon={Gavel}
          description="Summonses your unit has sent out in total, whatever happened afterwards. It is the whole history, not the outstanding ones." />
        <StatCard label="Appeared" value={stats?.complied_count ?? 0}
          icon={CheckCircle2} variant="ok"
          description="People who came in as summoned. Appearing settles the summons; it says nothing about the outcome of the interview." />
        <StatCard label="Escalated to Case" value={stats?.escalated_count ?? 0} icon={Briefcase}
          description="Summonses that turned into a full investigation file, usually because the person did not come or what they said opened a new line of enquiry." />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" aria-hidden />
          <input value={q} onChange={e => setQ(e.target.value)}
            placeholder="Name, file reference or convocation reference…"
            aria-label="Search the convocation register"
            className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-9 pr-3 py-2
                       text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-500" />
        </div>
        <select value={status} onChange={e => setStatus(e.target.value as StatusFilter)}
          aria-label="Filter by status"
          className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100">
          {STATUSES.map(s => (
            <option key={s} value={s}>{s === 'ALL' ? 'All statuses' : s.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <button onClick={() => setOverdueOnly(v => !v)} aria-pressed={overdueOnly}
          className={clsx('inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm',
            overdueOnly ? 'border-red-700 bg-red-950/60 text-red-300'
                        : 'border-slate-700 bg-slate-800 text-slate-300')}>
          <Clock className="h-4 w-4" aria-hidden /> Outstanding only
        </button>
      </div>

      {flash && <p className="text-sm text-green-400">{flash}</p>}
      {error && (
        <p className="flex items-center gap-2 text-sm text-red-400">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {error}
        </p>
      )}

      <div className="rounded-xl border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/60 text-slate-400">
              <tr>
                <th className="text-left font-medium px-4 py-2">Person</th>
                <th className="text-left font-medium px-4 py-2">Reference</th>
                <th className="text-left font-medium px-4 py-2">Office</th>
                <th className="text-left font-medium px-4 py-2">Report by</th>
                <th className="text-left font-medium px-4 py-2">Overdue</th>
                <th className="text-left font-medium px-4 py-2">Status</th>
                {canWrite && <th className="text-right font-medium px-4 py-2">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={canWrite ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin inline" aria-hidden />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={canWrite ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                  No convocations match these filters.
                </td></tr>
              ) : rows.map(c => {
                const open = c.effective_status === 'ISSUED' || c.effective_status === 'NON_COMPLIANT'
                return (
                  <tr key={c.id} className={clsx('border-t border-slate-800 hover:bg-slate-900/40',
                    c.is_overdue && 'bg-red-950/10')}>
                    <td className="px-4 py-2.5">
                      <p className="text-slate-100 font-medium">{c.suspect_name ?? '—'}</p>
                      <p className="text-[13px] text-slate-500 font-mono">{c.ims_reference ?? ''}</p>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[14px] text-slate-300">
                      {c.convocation_reference}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{c.issuing_office}</td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {c.report_by ? format(new Date(c.report_by), 'dd MMM yyyy') : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      {typeof c.days_overdue === 'number' && c.days_overdue > 0 ? (
                        <span className="rounded px-2 py-0.5 text-[13px] font-semibold bg-red-950 text-red-400">
                          {c.days_overdue} d
                        </span>
                      ) : <span className="text-slate-600">—</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      <Tooltip content={describe(CONVOCATION_STATUS, c.effective_status ?? c.status)}>
                        <span className={clsx('rounded px-2 py-0.5 text-[13px] font-semibold cursor-help',
                          STATUS_CLS[c.effective_status ?? c.status] ?? 'bg-slate-800 text-slate-400')}>
                          {(c.effective_status ?? c.status).replace(/_/g, ' ')}
                        </span>
                      </Tooltip>
                    </td>
                    {canWrite && (
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          {open && (
                            <AsyncButton onClick={() => markAppeared(c)} title="Record appearance"
                              busyLabel="Recording the appearance…"
                              className="p-1.5 rounded border border-slate-700 text-green-400 hover:bg-slate-800">
                              <UserCheck className="h-4 w-4" aria-hidden />
                              <span className="sr-only">Record appearance</span>
                            </AsyncButton>
                          )}
                          {c.effective_status !== 'ESCALATED_TO_CASE' && (
                            <button onClick={() => setEscalating(c)} title="Escalate to case"
                              className="p-1.5 rounded border border-slate-700 text-purple-400 hover:bg-slate-800">
                              <ArrowUpRight className="h-4 w-4" aria-hidden />
                              <span className="sr-only">Escalate to case</span>
                            </button>
                          )}
                          <button onClick={() => setClearing(c)} title="Clear as innocent — erases"
                            className="p-1.5 rounded border border-slate-700 text-red-400 hover:bg-slate-800">
                            <Trash2 className="h-4 w-4" aria-hidden />
                            <span className="sr-only">Clear as innocent</span>
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-2 bg-slate-900/40 border-t border-slate-800">
          <p className="text-xs text-slate-500">{total} convocation{total === 1 ? '' : 's'}</p>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
              aria-label="Previous page"
              className="p-1.5 rounded border border-slate-700 text-slate-400 disabled:opacity-40">
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            <span className="text-xs text-slate-500">{page} / {pages}</span>
            <button onClick={() => setPage(p => Math.min(pages, p + 1))} disabled={page >= pages}
              aria-label="Next page"
              className="p-1.5 rounded border border-slate-700 text-slate-400 disabled:opacity-40">
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {issuing && (
        <IssueConvocationModal
          onClose={() => setIssuing(false)}
          onSuccess={() => { setIssuing(false); void load() }}
        />
      )}
      {clearing && (
        <ClearConvocationDialog
          convocation={clearing}
          onClose={() => setClearing(null)}
          onCleared={note => { setClearing(null); setFlash(note); void load() }}
        />
      )}
      {escalating && (
        <EscalateConvocationDialog
          convocation={escalating}
          onClose={() => setEscalating(null)}
          onEscalated={() => { setEscalating(null); void load() }}
        />
      )}
    </div>
  )
}
