'use client'
/**
 * CommunityThreatRegister — the filter/report surface for community reports.
 *
 * Mandate 2f: the village leader is the earliest prevention sensor in the country,
 * and until P07 theirs was the only channel without the register surface every
 * other institution has — tiles, filters, pagination, a date range.
 *
 * ONE component, two audiences. The server decides which: a caller holding
 * `community_threat:read` gets the national channel, a village leader gets their
 * own reports, narrowed in SQL. The response says which came back in
 * `own_reports_only` — this component reads that flag rather than inspecting the
 * role, so the UI cannot claim a scope the server did not apply.
 *
 * The escalation column is absent from a village leader's copy because the SERVER
 * elides it, not because this hides it. Escalation fires on warrants, desertions,
 * convocations and transits, which that role holds no clearance for.
 */
import { useState, useEffect, useCallback } from 'react'
import { communityApi, apiErrorMessage } from '@/lib/api'
import { StatCard } from '@/components/shared/StatCard'
import {
  FileText, Users, ShieldAlert, UserCheck, Search, Loader2,
  ChevronLeft, ChevronRight, AlertTriangle, Check, CalendarDays,
} from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import type { CommunityThreatRecord } from '@/types'
import { InfoDot } from '@/components/shared/Tooltip'

const PAGE_SIZE = 25

const STATUS_FILTERS = [
  'ALL', 'REPORTED', 'UNDER_REVIEW', 'ACTIONED', 'DISMISSED', 'ESCALATED_TO_CASE',
] as const
type StatusFilter = (typeof STATUS_FILTERS)[number]

const STATUS_CLS: Record<string, string> = {
  REPORTED:          'bg-amber-950 text-amber-400',
  UNDER_REVIEW:      'bg-blue-950 text-blue-400',
  ACTIONED:          'bg-green-950 text-green-400',
  DISMISSED:         'bg-slate-800 text-slate-500',
  ESCALATED_TO_CASE: 'bg-red-950 text-red-400',
}

const STATUS_LABEL: Record<string, string> = {
  REPORTED:          'Reported',
  UNDER_REVIEW:      'Under review',
  ACTIONED:          'Actioned',
  DISMISSED:         'Dismissed',
  ESCALATED_TO_CASE: 'Escalated to case',
}

export interface CommunityThreatRegisterProps {
  /** Heading; the surrounding dashboard names it. */
  title?: string
  subtitle?: string
}

export function CommunityThreatRegister({
  title = 'Community Threat Register',
  subtitle = 'Insecurity reported by village leaders',
}: CommunityThreatRegisterProps) {
  const [rows, setRows] = useState<CommunityThreatRecord[]>([])
  const [total, setTotal] = useState(0)
  const [ownOnly, setOwnOnly] = useState(true)
  const [stats, setStats] = useState<{
    total_count: number; open_count: number; escalated_count: number
    known_subject_count: number; person_count: number; last_30_days: number
  } | null>(null)
  const [types, setTypes] = useState<string[]>([])

  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [type, setType] = useState('')
  const [escalatedOnly, setEscalatedOnly] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    communityApi.types()
      .then(r => setTypes(r.data?.insecurity_types ?? []))
      .catch(() => setTypes([]))
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, tiles] = await Promise.all([
        communityApi.list({
          status: status === 'ALL' ? undefined : status,
          insecurity_type: type || undefined,
          escalated_only: escalatedOnly || undefined,
          // The date inputs are days; `to` is exclusive server-side, so the day
          // the operator picked has to be included by moving to the next midnight
          // — otherwise "to: today" silently drops everything filed today.
          from: from ? `${from}T00:00:00Z` : undefined,
          to: to ? `${nextDay(to)}T00:00:00Z` : undefined,
          q: q.trim() || undefined,
          page,
          page_size: PAGE_SIZE,
        }),
        communityApi.stats(),
      ])
      setRows(list.data?.reports ?? [])
      setTotal(list.data?.total ?? 0)
      setOwnOnly(list.data?.own_reports_only ?? true)
      setStats(tiles.data ?? null)
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not load the community register.'))
      setRows([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [status, type, escalatedOnly, from, to, q, page])

  useEffect(() => { void load() }, [load])

  // Any filter change returns to the first page: staying on page 4 of a narrower
  // result set shows an empty table that reads as "no records".
  useEffect(() => { setPage(1) }, [status, type, escalatedOnly, from, to, q])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">{title}</h1>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Concerns reported from the community. A report is somebody raising something, not a finding against anyone — an officer assesses each one before anything follows from it."
            />
          </div>
          <p className="text-sm text-slate-400 mt-0.5">
            {subtitle}
            {ownOnly && ' · your own reports only'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label={ownOnly ? 'My Reports' : 'Reports'}
          value={stats?.total_count ?? 0} icon={FileText}
          description={ownOnly
            ? 'Concerns you have reported from your community, however they were dealt with afterwards.'
            : 'Concerns reported from the community, however they were dealt with afterwards.'} />
        <StatCard label="Awaiting Review" value={stats?.open_count ?? 0}
          icon={AlertTriangle} variant="warn"
          description="Reports no officer has assessed yet. They are in the queue, not ignored — nothing is lost by waiting here." />
        <StatCard label="People Reported" value={stats?.person_count ?? 0} icon={Users}
          description="How many different people these reports name. It is lower than the number of reports when the same person was reported more than once." />
        {/* A village leader is told how many of their reports were escalated,
            never which — the count is their own work, the attribution is not. */}
        <StatCard label="Already Known" value={stats?.known_subject_count ?? 0}
          icon={UserCheck} variant="danger"
          sub={stats?.known_subject_count ? 'Matched an existing file' : undefined}
          description="Reports naming someone a security service already holds a file on. You are told only that a file exists, never what is in it." />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" aria-hidden />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Name, file reference or what was reported…"
            aria-label="Search the community register"
            className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-9 pr-3 py-2
                       text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <select
          value={status}
          onChange={e => setStatus(e.target.value as StatusFilter)}
          aria-label="Filter by status"
          className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
        >
          {STATUS_FILTERS.map(s => (
            <option key={s} value={s}>{s === 'ALL' ? 'All statuses' : STATUS_LABEL[s] ?? s}</option>
          ))}
        </select>

        <select
          value={type}
          onChange={e => setType(e.target.value)}
          aria-label="Filter by what was reported"
          className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
        >
          <option value="">All categories</option>
          {types.map(t => (
            <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
          ))}
        </select>

        <label className="flex items-center gap-1.5 text-sm text-slate-400">
          <CalendarDays className="h-4 w-4 text-slate-500" aria-hidden />
          <input type="date" value={from} onChange={e => setFrom(e.target.value)}
            aria-label="Reported from"
            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-sm text-slate-100" />
          <span className="text-slate-600">→</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)}
            aria-label="Reported to"
            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-sm text-slate-100" />
        </label>

        {/* Escalation is a national-channel filter. The server ignores it for an
            own-reports caller, so offering it there would be a control that
            silently does nothing. */}
        {!ownOnly && (
          <button
            onClick={() => setEscalatedOnly(v => !v)}
            aria-pressed={escalatedOnly}
            className={clsx(
              'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm',
              escalatedOnly
                ? 'border-red-700 bg-red-950/60 text-red-300'
                : 'border-slate-700 bg-slate-800 text-slate-300',
            )}
          >
            {escalatedOnly ? <Check className="h-4 w-4" aria-hidden /> : <ShieldAlert className="h-4 w-4" aria-hidden />}
            Flagged subject
          </button>
        )}
      </div>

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
                <th className="text-left font-medium px-4 py-2">Reported</th>
                <th className="text-left font-medium px-4 py-2">Where</th>
                <th className="text-left font-medium px-4 py-2">Date</th>
                {!ownOnly && <th className="text-left font-medium px-4 py-2">Filed by</th>}
                {!ownOnly && <th className="text-left font-medium px-4 py-2">Flags</th>}
                <th className="text-left font-medium px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={ownOnly ? 5 : 7} className="px-4 py-8 text-center text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin inline" aria-hidden />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={ownOnly ? 5 : 7} className="px-4 py-8 text-center text-slate-500">
                  No community reports match these filters.
                </td></tr>
              ) : rows.map(r => (
                <tr key={r.id} className="border-t border-slate-800 hover:bg-slate-900/40 align-top">
                  <td className="px-4 py-2.5">
                    <p className="text-slate-100 font-medium">
                      {r.suspect_name ?? r.person_name ?? '—'}
                    </p>
                    <p className="text-[13px] text-slate-500 font-mono">
                      {r.ims_reference ?? ''}
                      {r.masked_national_id ? ` · ${r.masked_national_id}` : ''}
                    </p>
                    {r.matched_existing_record && (
                      <span className="inline-flex items-center gap-1 mt-1 rounded px-1.5 py-0.5
                                       text-[12px] font-semibold bg-amber-950 text-amber-400">
                        KNOWN SENTINEL SUBJECT
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="text-slate-200">{r.insecurity_type.replace(/_/g, ' ')}</p>
                    <p className="text-[13px] text-slate-500 max-w-md truncate">{r.description}</p>
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {r.village ?? r.location_description ?? '—'}
                    {r.district && (
                      <span className="block text-[13px] text-slate-500">{r.district}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-300 whitespace-nowrap">
                    {r.reported_at ? format(new Date(r.reported_at), 'dd MMM yyyy') : '—'}
                  </td>
                  {!ownOnly && (
                    <td className="px-4 py-2.5 text-slate-300">{r.reporter_name ?? '—'}</td>
                  )}
                  {!ownOnly && (
                    <td className="px-4 py-2.5">
                      {r.escalated ? (
                        <span className="inline-flex items-center gap-1 rounded px-2 py-0.5
                                         text-[13px] font-semibold bg-red-950 text-red-400">
                          <ShieldAlert className="h-3 w-3" aria-hidden />
                          {(r.escalation_reasons ?? []).length
                            ? (r.escalation_reasons ?? []).map(k => k.replace(/_/g, ' ')).join(' + ')
                            : 'FLAGGED'}
                        </span>
                      ) : <span className="text-slate-600">—</span>}
                    </td>
                  )}
                  <td className="px-4 py-2.5">
                    <span className={clsx('rounded px-2 py-0.5 text-[13px] font-semibold whitespace-nowrap',
                      STATUS_CLS[r.status] ?? 'bg-slate-800 text-slate-400')}>
                      {STATUS_LABEL[r.status] ?? r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-2 bg-slate-900/40 border-t border-slate-800">
          <p className="text-xs text-slate-500">
            {total} report{total === 1 ? '' : 's'}
          </p>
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
    </div>
  )
}

/** `to` is exclusive server-side; the operator means "including this day". */
function nextDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export default CommunityThreatRegister
