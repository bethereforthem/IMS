'use client'
/**
 * DesertionRegister — one component, five institutions.
 *
 * Mandate 2a-2e: every armed and intelligence service records the officers who
 * left it without authority, into the one national register. The five dashboard
 * routes ((dashboard)/{rnp,rdf,rib,rcs,niss}/desertions) all render this,
 * parameterised by institution, so a fix or a new column lands everywhere at once
 * instead of five times with four of them forgotten.
 *
 * SCOPE IS SERVER-SIDE. `institution` here narrows what is asked for; it does not
 * decide what is permitted. NISS and RNP see every institution's records and
 * everyone else sees their own, enforced in SQL — see DesertionAccess.
 */
import { useState, useEffect, useCallback } from 'react'
import { desertionsApi, apiErrorMessage } from '@/lib/api'
import { StatCard } from '@/components/shared/StatCard'
import {
  UserX, ShieldAlert, Clock, Users, Search, Loader2, Plus,
  ChevronLeft, ChevronRight, AlertTriangle, Check,
} from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import type { ServiceDesertion, Institution } from '@/types'
import { AddDesertionModal } from '@/components/shared/AddDesertionModal'
import { InfoDot } from '@/components/shared/Tooltip'
import { useAuth } from '@/hooks/useAuth'
import { hasPermission } from '@/lib/rbac'

const PAGE_SIZE = 25

const STATUS_FILTERS = ['ALL', 'DESERTED', 'RETURNED', 'APPREHENDED', 'DECEASED', 'CLEARED'] as const
type StatusFilter = (typeof STATUS_FILTERS)[number]

const STATUS_CLS: Record<string, string> = {
  DESERTED:   'bg-red-950 text-red-400',
  RETURNED:   'bg-green-950 text-green-400',
  APPREHENDED:'bg-blue-950 text-blue-400',
  DECEASED:   'bg-slate-800 text-slate-500',
  CLEARED:    'bg-slate-800 text-slate-400',
}

export interface DesertionRegisterProps {
  /** The dashboard this is mounted on. Narrows the list; never widens access. */
  institution: Institution
  /** False for a role that may read the register but not write to it. */
  canWrite: boolean
}

export function DesertionRegister({ institution, canWrite }: DesertionRegisterProps) {
  // Someone entitled to record desertions, reading a register that is not their
  // own. The distinction the note below needs — "no button because it is not
  // yours" is a different message from "no button because you cannot do this".
  const { user } = useAuth()
  const visitingAnother = !!user
    && hasPermission(user.role, 'desertion:write')
    && user.institution !== institution

  const [rows, setRows] = useState<ServiceDesertion[]>([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<{
    open_count: number; armed_count: number
    total_count: number; longest_days_outstanding: number
  } | null>(null)

  const [status, setStatus] = useState<StatusFilter>('DESERTED')
  const [armedOnly, setArmedOnly] = useState(false)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, tiles] = await Promise.all([
        desertionsApi.list({
          institution,
          status: status === 'ALL' ? undefined : status,
          weapon_only: armedOnly || undefined,
          q: q.trim() || undefined,
          page,
          page_size: PAGE_SIZE,
        }),
        desertionsApi.stats(),
      ])
      setRows(list.data?.desertions ?? [])
      setTotal(list.data?.total ?? 0)
      setStats(tiles.data ?? null)
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not load the desertion register.'))
      setRows([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [institution, status, armedOnly, q, page])

  useEffect(() => { void load() }, [load])

  // Any filter change returns to the first page: staying on page 4 of a narrower
  // result set shows an empty table that reads as "no records".
  useEffect(() => { setPage(1) }, [status, armedOnly, q])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Desertion Register</h1>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Personnel who left their post without authorisation. Each row stays open until the person is accounted for. The armed column is the urgent one: it means a service firearm left with them."
            />
          </div>
          <p className="text-sm text-slate-400 mt-0.5">
            Officers who left service without authority · {institution}
          </p>
        </div>
        {canWrite && (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-red-900/60 hover:bg-red-900
                       border border-red-800 px-3 py-2 text-sm font-medium text-red-200"
          >
            <Plus className="h-4 w-4" aria-hidden /> Record Desertion
          </button>
        )}
        {/* Says why the button is absent for the one group who would expect it:
            NISS and RNP read every institution's register, so they arrive here
            holding desertion:write and find nothing to press. Silence would read
            as a fault. Only shown to that group — for everyone else the
            permission is simply not theirs and there is nothing to explain. */}
        {!canWrite && visitingAnother && (
          <p className="max-w-xs shrink-0 rounded-lg border border-slate-700/60 bg-slate-800/40
                        px-3 py-2 text-[13px] leading-snug text-slate-400">
            You can read {institution}&apos;s register, but only {institution} can add to
            it — a desertion is its own service&apos;s to declare.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Outstanding" value={stats?.open_count ?? 0} icon={UserX} variant="danger"
          description="Personnel who left their post and have not been accounted for. Each one is an open case until they return or are found." />
        {/* The single most operationally urgent number on this page. */}
        <StatCard label="Armed & Outstanding" value={stats?.armed_count ?? 0}
          icon={ShieldAlert} variant="danger"
          sub={stats?.armed_count ? 'Firearm still unaccounted for' : undefined}
          description="Of those outstanding, the ones whose weapon left with them. This is the most urgent figure on the page: a service firearm is unaccounted for." />
        <StatCard label="Longest Outstanding"
          value={stats ? `${stats.longest_days_outstanding} d` : '—'} icon={Clock} variant="warn"
          description="Days since the oldest unresolved case began. It shows how long the register has been carrying something, not how many cases there are." />
        <StatCard label="All Records" value={stats?.total_count ?? 0} icon={Users}
          description="Every desertion ever recorded, including those long since closed. It is the history of the register, not the current problem." />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" aria-hidden />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Name, file reference, service number or unit…"
            aria-label="Search the desertion register"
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
            <option key={s} value={s}>{s === 'ALL' ? 'All statuses' : s}</option>
          ))}
        </select>

        <button
          onClick={() => setArmedOnly(v => !v)}
          aria-pressed={armedOnly}
          className={clsx(
            'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm',
            armedOnly
              ? 'border-red-700 bg-red-950/60 text-red-300'
              : 'border-slate-700 bg-slate-800 text-slate-300',
          )}
        >
          {armedOnly ? <Check className="h-4 w-4" aria-hidden /> : <ShieldAlert className="h-4 w-4" aria-hidden />}
          Weapon outstanding
        </button>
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
                <th className="text-left font-medium px-4 py-2">Officer</th>
                <th className="text-left font-medium px-4 py-2">Service</th>
                <th className="text-left font-medium px-4 py-2">Unit</th>
                <th className="text-left font-medium px-4 py-2">Declared</th>
                <th className="text-left font-medium px-4 py-2">Outstanding</th>
                <th className="text-left font-medium px-4 py-2">Weapon</th>
                <th className="text-left font-medium px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin inline" aria-hidden />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No desertion records match these filters.
                </td></tr>
              ) : rows.map(d => (
                <tr key={d.id} className="border-t border-slate-800 hover:bg-slate-900/40">
                  <td className="px-4 py-2.5">
                    <p className="text-slate-100 font-medium">{d.suspect_name ?? '—'}</p>
                    <p className="text-[13px] text-slate-500 font-mono">{d.ims_reference ?? ''}</p>
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {d.service_rank ?? '—'}
                    <span className="block text-[13px] text-slate-500 font-mono">
                      {d.service_number ?? ''}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">{d.unit ?? '—'}</td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {d.declared_deserted_at
                      ? format(new Date(d.declared_deserted_at), 'dd MMM yyyy') : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {typeof d.days_outstanding === 'number' ? `${d.days_outstanding} d` : '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    {d.weapon_taken ? (
                      <span className="inline-flex items-center gap-1 rounded px-2 py-0.5
                                       text-[13px] font-semibold bg-red-950 text-red-400">
                        <ShieldAlert className="h-3 w-3" aria-hidden /> ARMED
                      </span>
                    ) : <span className="text-slate-600">—</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={clsx('rounded px-2 py-0.5 text-[13px] font-semibold',
                      STATUS_CLS[d.status] ?? 'bg-slate-800 text-slate-400')}>
                      {d.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-2 bg-slate-900/40 border-t border-slate-800">
          <p className="text-xs text-slate-500">
            {total} record{total === 1 ? '' : 's'}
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

      {adding && (
        <AddDesertionModal
          institution={institution}
          onClose={() => setAdding(false)}
          onSuccess={() => { setAdding(false); void load() }}
        />
      )}
    </div>
  )
}

export default DesertionRegister
