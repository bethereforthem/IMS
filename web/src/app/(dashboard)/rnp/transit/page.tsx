'use client'
/**
 * RNP movement register (mandate 2a).
 *
 * The "when they are going" half of the system goal. Table, filters and detail
 * drawer over the recorded journeys, plus a map view of the same rows.
 *
 * The map is toggled with CSS, never unmounted: conditional rendering would
 * reset the operator's pan and zoom every time they switched back — the same
 * reason the intel workspace keeps its views mounted.
 */
import { useState, useEffect, useCallback } from 'react'
import dynamic from 'next/dynamic'
import { useAuth } from '@/hooks/useAuth'
import { transitApi, apiErrorMessage } from '@/lib/api'
import { hasPermission } from '@/lib/rbac'
import { StatCard } from '@/components/shared/StatCard'
import { AddTransitModal } from '@/components/shared/AddTransitModal'
import {
  Route, ShieldAlert, Navigation, Search, Loader2, Plus, MapPin, Table2,
  ChevronLeft, ChevronRight, AlertTriangle, X,
} from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import type { TransitRecord } from '@/types'
import { InfoDot, Tooltip } from '@/components/shared/Tooltip'
import { TRANSIT_STATUS, useGlossary } from '@/lib/glossary'

// Leaflet touches `window` on import, so the map must not be server-rendered.
const TransitMap = dynamic(() => import('./_TransitMap'), {
  ssr: false,
  loading: () => (
    <div className="h-[420px] rounded-xl border border-slate-800 grid place-items-center">
      <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
    </div>
  ),
})

const PAGE_SIZE = 25
const STATUSES = ['ALL', 'PLANNED', 'IN_TRANSIT', 'ARRIVED', 'ABORTED'] as const
type StatusFilter = (typeof STATUSES)[number]

const STATUS_CLS: Record<string, string> = {
  PLANNED:    'bg-blue-950 text-blue-400',
  IN_TRANSIT: 'bg-amber-950 text-amber-400',
  ARRIVED:    'bg-green-950 text-green-400',
  ABORTED:    'bg-slate-800 text-slate-500',
}

export default function TransitPage() {
  const describe = useGlossary()
  const { user } = useAuth()
  const canWrite = !!user && hasPermission(user.role, 'transit:write')

  const [rows, setRows] = useState<TransitRecord[]>([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<{
    today_count: number; high_risk_count: number; in_transit_count: number
    top_destinations: { district: string; journeys: number }[]
  } | null>(null)

  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [adverseOnly, setAdverseOnly] = useState(false)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [view, setView] = useState<'table' | 'map'>('table')
  const [selected, setSelected] = useState<TransitRecord | null>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, tiles] = await Promise.all([
        transitApi.list({
          status: status === 'ALL' ? undefined : status,
          adverse_only: adverseOnly || undefined,
          q: q.trim() || undefined,
          page,
          page_size: PAGE_SIZE,
        }),
        transitApi.stats(),
      ])
      setRows(list.data?.transits ?? [])
      setTotal(list.data?.total ?? 0)
      setStats(tiles.data ?? null)
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not load the movement register.'))
      setRows([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [status, adverseOnly, q, page])

  useEffect(() => { void load() }, [load])
  useEffect(() => { setPage(1) }, [status, adverseOnly, q])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Movement Register</h1>
            <InfoDot
              side="bottom"
              label="What this page shows"
              content="Journeys that have been logged: who is travelling, where they are going, and when they set off. A journey stays &quot;in transit&quot; until someone records the arrival, so some entries here are simply arrivals nobody has closed off."
            />
          </div>
          <p className="text-sm text-slate-400 mt-0.5">
            Persons in transit — where they are going, and when
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-slate-700 overflow-hidden">
            <button onClick={() => setView('table')}
              aria-pressed={view === 'table'}
              className={clsx('px-3 py-2 text-sm inline-flex items-center gap-1.5',
                view === 'table' ? 'bg-slate-700 text-white' : 'bg-slate-800 text-slate-400')}>
              <Table2 className="h-4 w-4" aria-hidden /> Table
            </button>
            <button onClick={() => setView('map')}
              aria-pressed={view === 'map'}
              className={clsx('px-3 py-2 text-sm inline-flex items-center gap-1.5',
                view === 'map' ? 'bg-slate-700 text-white' : 'bg-slate-800 text-slate-400')}>
              <MapPin className="h-4 w-4" aria-hidden /> Map
            </button>
          </div>
          {canWrite && (
            <button onClick={() => setAdding(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-900/60 hover:bg-blue-900
                         border border-blue-800 px-3 py-2 text-sm font-medium text-blue-100">
              <Plus className="h-4 w-4" aria-hidden /> Record Transit
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Departures Today" value={stats?.today_count ?? 0} icon={Route}
          description="Journeys that were logged as setting off today, wherever they were headed and whether or not they have arrived." />
        <StatCard label="High-Risk Active" value={stats?.high_risk_count ?? 0}
          icon={ShieldAlert} variant="danger"
          sub={stats?.high_risk_count ? 'Subject carries an adverse record' : undefined}
          description="Journeys under way where the traveller has something on file. Treat it as a reason to check, not as grounds to stop somebody." />
        <StatCard label="In Transit Now" value={stats?.in_transit_count ?? 0}
          icon={Navigation} variant="warn"
          description="Journeys that have set off and not yet been logged as arrived. Some of these are simply arrivals nobody has recorded." />
        <StatCard label="Top Destination"
          value={stats?.top_destinations?.[0]?.district ?? '—'} icon={MapPin}
          sub={stats?.top_destinations?.[0]
            ? `${stats.top_destinations[0].journeys} journeys in 30 days` : undefined}
          description="The district most journeys have gone to over the last thirty days. It shows where movement is concentrated, not where any problem is." />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" aria-hidden />
          <input value={q} onChange={e => setQ(e.target.value)}
            placeholder="Name, file reference, vehicle plate or carrier…"
            aria-label="Search the movement register"
            className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-9 pr-3 py-2
                       text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500" />
        </div>
        <select value={status} onChange={e => setStatus(e.target.value as StatusFilter)}
          aria-label="Filter by status"
          className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100">
          {STATUSES.map(s => <option key={s} value={s}>{s === 'ALL' ? 'All statuses' : s}</option>)}
        </select>
        <button onClick={() => setAdverseOnly(v => !v)} aria-pressed={adverseOnly}
          className={clsx('inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm',
            adverseOnly ? 'border-red-700 bg-red-950/60 text-red-300'
                        : 'border-slate-700 bg-slate-800 text-slate-300')}>
          <ShieldAlert className="h-4 w-4" aria-hidden /> Adverse record only
        </button>
      </div>

      {error && (
        <p className="flex items-center gap-2 text-sm text-red-400">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {error}
        </p>
      )}

      {/* Both views stay mounted; only visibility changes. Unmounting the map
          would discard the operator's pan and zoom on every toggle. */}
      <div className={view === 'map' ? undefined : 'hidden'}>
        <TransitMap transits={rows} selected={selected} />
      </div>

      <div className={clsx('rounded-xl border border-slate-800 overflow-hidden',
        view === 'table' ? undefined : 'hidden')}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/60 text-slate-400">
              <tr>
                <th className="text-left font-medium px-4 py-2">Subject</th>
                <th className="text-left font-medium px-4 py-2">From</th>
                <th className="text-left font-medium px-4 py-2">To</th>
                <th className="text-left font-medium px-4 py-2">Departure</th>
                <th className="text-left font-medium px-4 py-2">Mode</th>
                <th className="text-left font-medium px-4 py-2">Risk</th>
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
                  No journeys match these filters.
                </td></tr>
              ) : rows.map(t => (
                <tr key={t.id}
                  onClick={() => setSelected(t)}
                  className={clsx('border-t border-slate-800 cursor-pointer hover:bg-slate-900/40',
                    t.adverse_record_found && 'bg-red-950/10')}>
                  <td className="px-4 py-2.5">
                    <p className="text-slate-100 font-medium">{t.suspect_name ?? '—'}</p>
                    <p className="text-[13px] text-slate-500 font-mono">{t.ims_reference ?? ''}</p>
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">{t.origin_district ?? '—'}</td>
                  <td className="px-4 py-2.5 text-slate-300">{t.destination_district ?? '—'}</td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {t.departure_at ? format(new Date(t.departure_at), 'dd MMM HH:mm') : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {t.mode_of_travel ?? '—'}
                    {t.vehicle_plate && (
                      <span className="block text-[13px] text-slate-500 font-mono">{t.vehicle_plate}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {t.adverse_record_found ? (
                      <span className="inline-flex items-center gap-1 rounded px-2 py-0.5
                                       text-[13px] font-semibold bg-red-950 text-red-400">
                        <ShieldAlert className="h-3 w-3" aria-hidden /> ADVERSE
                      </span>
                    ) : (
                      <span className="text-slate-600">{t.risk_assessment ?? '—'}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <Tooltip content={describe(TRANSIT_STATUS, t.status)}>
                      <span className={clsx('rounded px-2 py-0.5 text-[13px] font-semibold cursor-help',
                        STATUS_CLS[t.status] ?? 'bg-slate-800 text-slate-400')}>
                        {t.status}
                      </span>
                    </Tooltip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-2 bg-slate-900/40 border-t border-slate-800">
          <p className="text-xs text-slate-500">{total} journey{total === 1 ? '' : 's'}</p>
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

      {selected && <TransitDetail transit={selected} onClose={() => setSelected(null)} />}

      {adding && (
        <AddTransitModal
          onClose={() => setAdding(false)}
          onSuccess={() => { setAdding(false); void load() }}
        />
      )}
    </div>
  )
}

/** Detail drawer. */
function TransitDetail({ transit, onClose }: { transit: TransitRecord; onClose: () => void }) {
  const rows: [string, string][] = [
    ['Subject', transit.suspect_name ?? '—'],
    ['IMS reference', transit.ims_reference ?? '—'],
    ['Registry status', transit.suspect_status ?? '—'],
    ['Origin', [transit.origin_district, transit.origin_sector].filter(Boolean).join(' · ') || '—'],
    ['Destination', [transit.destination_district, transit.destination_sector].filter(Boolean).join(' · ') || '—'],
    ['Mode', transit.mode_of_travel ?? '—'],
    ['Carrier', transit.carrier_name ?? '—'],
    ['Vehicle', transit.vehicle_plate ?? '—'],
    ['Departure', transit.departure_at ? format(new Date(transit.departure_at), 'dd MMM yyyy HH:mm') : '—'],
    ['Expected arrival', transit.expected_arrival_at
      ? format(new Date(transit.expected_arrival_at), 'dd MMM yyyy HH:mm') : '—'],
    ['Actual arrival', transit.actual_arrival_at
      ? format(new Date(transit.actual_arrival_at), 'dd MMM yyyy HH:mm') : '—'],
    ['Purpose', transit.purpose ?? '—'],
    ['Risk notes', transit.risk_notes ?? '—'],
  ]

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <aside onClick={e => e.stopPropagation()}
        className="w-full max-w-md h-full bg-slate-900 border-l border-slate-700 overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-sm font-bold text-white">Journey Detail</h2>
          <button onClick={onClose} aria-label="Close"
            className="text-slate-500 hover:text-slate-300">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {transit.adverse_record_found && (
          <div className="m-5 rounded-lg border border-red-800 bg-red-950/40 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-red-300">
              <ShieldAlert className="h-4 w-4" aria-hidden /> Adverse record at time of recording
            </p>
            <p className="text-[13px] text-red-300/70 mt-1">
              A CRITICAL alert was raised to the destination district command.
            </p>
          </div>
        )}

        <dl className="p-5 space-y-3">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[13px] uppercase tracking-wide text-slate-500">{label}</dt>
              <dd className="text-sm text-slate-200">{value}</dd>
            </div>
          ))}
        </dl>
      </aside>
    </div>
  )
}
