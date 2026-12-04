'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  suspectsApi, amendmentsApi, apiErrorMessage,
  type Amendment, type AmendmentRights,
} from '@/lib/api'
import Link from 'next/link'
import { SuspectDetailModal } from '@/components/shared/SuspectDetailModal'
import { AmendSuspectModal } from './AmendSuspectModal'
import { AddSuspectModal } from '@/components/shared/AddSuspectModal'
import { Button } from '@/components/shared/Button'
import { Tooltip } from '@/components/shared/Tooltip'
import { SUSPECT_STATUS, useGlossary, useThreatDescription } from '@/lib/glossary'
import { useAuth } from '@/hooks/useAuth'
import { hasPermission } from '@/lib/rbac'
import { useTranslation } from '@/components/shared/I18nProvider'
import {
  Search, Loader2, AlertTriangle, Pencil, Clock, ChevronLeft, ChevronRight,
  Eye, ShieldCheck, UserPlus,
} from 'lucide-react'
import { formatDistanceToNow, parseISO } from 'date-fns'
import toast from 'react-hot-toast'
import clsx from 'clsx'
import type { Suspect } from '@/types'

// ---------------------------------------------------------------------------
// The suspect register — the same screen in every institution.
//
// Three things it is deliberate about:
//
// 1. The table shows what an officer needs to identify a person and judge
//    urgency: name, reference, status, threat, who owns the file, when it was
//    last touched. Not database columns, and not a UUID.
//
// 2. The Amend control appears only where the server will honour it. Whether the
//    caller may amend a given file is asked of the server per row
//    (GET /suspects/{id}/amendments/rights) rather than guessed from the role,
//    so the button is never offered on a record the caller did not register.
//
// 3. A file with an amendment awaiting approval says so, on the row and in the
//    detail. Otherwise an officer whose correction is sitting in a queue sees
//    the old value and submits it again.
// ---------------------------------------------------------------------------

const PAGE_SIZE = 25

const STATUS_FILTERS = ['ALL', 'WANTED', 'ACTIVE', 'ARRESTED', 'IN_CUSTODY',
  'CONVICTED', 'RELEASED', 'INTERPOL_FLAGGED'] as const

const STATUS_BADGE: Record<string, string> = {
  WANTED: 'bg-red-950 text-red-400',
  ACTIVE: 'bg-amber-950 text-amber-400',
  ARRESTED: 'bg-orange-950 text-orange-400',
  IN_CUSTODY: 'bg-brand-900 text-brand-100',
  CONVICTED: 'bg-accent-900 text-accent-100',
  RELEASED: 'bg-slate-800 text-slate-400',
  DECEASED: 'bg-slate-800 text-slate-500',
  CLEARED: 'bg-slate-800 text-slate-400',
  INTERPOL_FLAGGED: 'bg-brand-900 text-brand-100',
}

interface Props {
  /** Institution route prefix, e.g. `/rib`. */
  base: string
}

export function SuspectRegister({ base }: Props) {
  const describe = useGlossary()
  const { user } = useAuth()
  const { t } = useTranslation()
  const [rows, setRows] = useState<Suspect[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<string>('ALL')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [viewing, setViewing] = useState<string | null>(null)
  const [amending, setAmending] = useState<Suspect | null>(null)
  const [adding, setAdding] = useState(false)

  // Who may file a new record. Asked of the same permission the server enforces
  // on POST /suspects, so the control is not offered to a role whose submission
  // would come back 403. Six roles hold it; the rest read the register only.
  const canAdd = hasPermission(user?.role ?? '', 'suspects:write')

  // INTERPOL files foreign subjects and has its own intake at /interpol/register:
  // passport-driven, and it deliberately bypasses the Rwandan address validator.
  // Sending that desk to the standard modal would put it in front of a
  // province/district/sector chain that a foreign address cannot satisfy, so the
  // button routes there instead of opening the modal.
  const intakeHref = base === '/interpol' ? `${base}/register` : null
  /** Per-row: may this caller amend it, and is one already open. */
  const [rights, setRights] = useState<Record<string, AmendmentRights>>({})
  const [myOpen, setMyOpen] = useState<Amendment[]>([])

  const load = useCallback(() => {
    setLoading(true)
    suspectsApi.list({
      page, page_size: PAGE_SIZE,
      status: status === 'ALL' ? undefined : status,
      name: query.trim() || undefined,
    })
      .then(r => {
        setRows(r.data?.suspects ?? [])
        setTotal(r.data?.total ?? 0)
        setError(null)
      })
      .catch(e => setError(apiErrorMessage(e, t('suspects.loadFailed'))))
      .finally(() => setLoading(false))
  }, [page, status, query])

  useEffect(() => { load() }, [load])

  // My own outstanding proposals — so a row can say "you have one pending" even
  // before its per-row rights come back.
  const loadMine = useCallback(() => {
    amendmentsApi.mine()
      .then(r => setMyOpen((r.data ?? []).filter(a => a.status === 'PENDING')))
      .catch(() => setMyOpen([]))
  }, [])
  useEffect(() => { loadMine() }, [loadMine])

  // Rights are asked per visible row. Cheap (one indexed lookup each) and it
  // keeps the client from ever deciding who owns a file.
  useEffect(() => {
    let cancelled = false
    if (rows.length === 0) return
    Promise.all(rows.map(s =>
      amendmentsApi.rights(s.id)
        .then(r => [s.id, r.data] as const)
        .catch(() => null)
    )).then(pairs => {
      if (cancelled) return
      const next: Record<string, AmendmentRights> = {}
      for (const p of pairs) if (p) next[p[0]] = p[1]
      setRights(next)
    })
    return () => { cancelled = true }
  }, [rows])

  const pendingBySuspect = useMemo(() => {
    const m = new Set(myOpen.map(a => a.suspect_id))
    return m
  }, [myOpen])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">{t('suspects.title')}</h1>
          <p className="mt-0.5 text-sm text-slate-400">
            {t('suspects.subtitle', { count: total, clearance: user?.clearance_level ?? '' })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {myOpen.length > 0 && (
            <span className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300">
              <Clock className="h-3.5 w-3.5 text-accent-400" />
              {t('suspects.myPending', { count: myOpen.length })}
            </span>
          )}
          {canAdd && (
            intakeHref
              ? <Link href={intakeHref}><Button icon={UserPlus}>{t('suspects.add')}</Button></Link>
              : <Button icon={UserPlus} onClick={() => setAdding(true)}>{t('suspects.add')}</Button>
          )}
        </div>
      </header>

      {/* Filters — one row above the table. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={e => { setPage(1); setQuery(e.target.value) }}
            placeholder={t('suspects.searchPlaceholder')}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 py-2 pl-9 pr-3 text-sm text-slate-200 placeholder:text-slate-600 focus:border-accent-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {STATUS_FILTERS.map(s => (
            <button
              key={s}
              onClick={() => { setPage(1); setStatus(s) }}
              className={clsx(
                'rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors',
                status === s
                  ? 'on-accent bg-accent-500 text-white'
                  : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-white',
              )}
            >
              {s === 'ALL' ? t('suspects.filterAll') : s.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-900 bg-red-950/40 p-4">
          <p className="flex items-center gap-2 text-sm text-red-300">
            <AlertTriangle className="h-4 w-4" /> {error}
          </p>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/50">
                <Th>{t('suspects.colName')}</Th>
                <Th>{t('suspects.colReference')}</Th>
                <Th>{t('suspects.colStatus')}</Th>
                <Th>{t('suspects.colThreat')}</Th>
                <Th>{t('suspects.colHeldBy')}</Th>
                <Th>{t('suspects.colClassification')}</Th>
                <Th>{t('suspects.colUpdated')}</Th>
                <Th className="text-right">{t('suspects.colActions')}</Th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 && (
                <tr><td colSpan={8} className="p-8 text-center text-sm text-slate-500">
                  <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> {t('state.loading')}
                </td></tr>
              )}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={8} className="p-8 text-center text-sm italic text-slate-600">
                  {t('suspects.noneMatch')}
                </td></tr>
              )}
              {rows.map(s => {
                const right = rights[s.id]
                const hasOpen = pendingBySuspect.has(s.id) || !!right?.pending_request_id
                return (
                  <tr key={s.id} className="border-b border-slate-800/60 transition-colors last:border-0 hover:bg-slate-800/40">
                    <Td>
                      <button
                        onClick={() => setViewing(s.id)}
                        className="text-left font-semibold text-white hover:text-accent-300"
                      >
                        {s.full_name}
                      </button>
                      {hasOpen && (
                        <span className="ml-2 inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold uppercase text-accent-300">
                          <Clock className="h-2.5 w-2.5" /> {t('suspects.amendmentPending')}
                        </span>
                      )}
                    </Td>
                    <Td className="font-mono text-[13px] text-slate-400">{s.ims_reference}</Td>
                    <Td>
                      <Tooltip content={describe(SUSPECT_STATUS, s.status)}>
                        <span className={clsx('rounded px-1.5 py-0.5 text-[12px] font-bold uppercase cursor-help',
                          STATUS_BADGE[s.status] ?? 'bg-slate-800 text-slate-400')}>
                          {String(s.status).replace(/_/g, ' ')}
                        </span>
                      </Tooltip>
                    </Td>
                    <Td><ThreatDots level={Number(s.threat_level ?? 0)}
                                  label={t('suspects.threatLevel', { level: Number(s.threat_level ?? 0) })} /></Td>
                    <Td className="text-slate-300">{extra(s).institution ?? '—'}</Td>
                    <Td className="text-slate-400">
                      {(extra(s).classification ?? '').replace(/_/g, ' ') || '—'}
                    </Td>
                    <Td className="whitespace-nowrap text-slate-500">{relative(s.updated_at)}</Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" icon={Eye} onClick={() => setViewing(s.id)}>
                          {t('action.view')}
                        </Button>
                        {right?.editable && (
                          <Button variant="primary" size="sm" icon={Pencil}
                                  onClick={() => setAmending(s)}>
                            {t('suspects.amend')}
                          </Button>
                        )}
                      </div>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-800 px-4 py-2.5">
            <p className="text-xs text-slate-500">{t('state.page', { page, total: pages })}</p>
            <div className="flex gap-1">
              <Button variant="subtle" size="sm" icon={ChevronLeft}
                      disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('action.previous')}</Button>
              <Button variant="subtle" size="sm"
                      disabled={page >= pages} onClick={() => setPage(p => p + 1)}>
                {t('action.next')} <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* A note on where amendments go, for the officers who can raise them. */}
      {Object.values(rights).some(r => r.editable) && (
        <p className="flex items-start gap-1.5 text-xs text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t('suspects.amendNotice')}
        </p>
      )}

      {viewing && (
        <SuspectDetailModal suspectId={viewing} onClose={() => setViewing(null)} />
      )}
      {amending && (
        <AmendSuspectModal
          suspect={amending}
          onClose={() => setAmending(null)}
          onSubmitted={() => { load(); loadMine() }}
        />
      )}
      {adding && (
        // The modal supports "save and add another", so it closes itself only
        // when the officer is done. Reload on close rather than per save, or the
        // table would refetch under them between entries.
        <AddSuspectModal
          onClose={() => { setAdding(false); load() }}
          onSuccess={() => { setAdding(false); load() }}
        />
      )}
    </div>
  )
}

/**
 * Fields GET /suspects returns that the `Suspect` interface does not declare.
 *
 * The response is richer than the type: it carries the owning institution under
 * either name depending on the route, and the record's classification. Read
 * through `unknown` rather than widening `Suspect`, which dozens of other
 * callers depend on.
 */
function extra(s: Suspect): { institution?: string; classification?: string } {
  const r = s as unknown as Record<string, unknown>
  const institution = r.institution_classification ?? r.owning_institution
  const classification = r.clearance_level ?? r.clearance_required
  return {
    institution: institution == null ? undefined : String(institution),
    classification: classification == null ? undefined : String(classification),
  }
}

// Five dots and nothing else is the most opaque thing on this table: it does not
// even say what is being measured, let alone that the answer is "how to approach
// this person safely" rather than "how guilty they are".
function ThreatDots({ level, label }: { level: number; label: string }) {
  const threat = useThreatDescription()
  return (
    <Tooltip content={threat(level)}>
      <span className="flex gap-0.5 cursor-help" aria-label={label}>
        {[1, 2, 3, 4, 5].map(i => (
          <span key={i} className={clsx('h-1.5 w-1.5 rounded-full',
            i <= level ? (level >= 4 ? 'bg-red-500' : 'bg-accent-500') : 'bg-slate-700')} />
        ))}
      </span>
    </Tooltip>
  )
}

function Th({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <th className={clsx('px-3 py-2.5 text-[12px] font-bold uppercase tracking-wider text-slate-500', className)}>
      {children}
    </th>
  )
}

function Td({ children, className }: { children: React.ReactNode; className?: string }) {
  return <td className={clsx('px-3 py-2.5 text-xs', className)}>{children}</td>
}

function relative(iso?: string | null): string {
  if (!iso) return '—'
  try { return formatDistanceToNow(parseISO(iso), { addSuffix: true }) } catch { return '—' }
}
