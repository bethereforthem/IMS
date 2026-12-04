'use client'
/**
 * Account delegation — the switch that lets an institution's leaders open their own
 * accounts, and the ceiling on what they may grant.
 *
 * TWO CEILINGS, AND THE LOWER ONE WINS. What is set here is the institution's cap.
 * Each leader is capped again by their own clearance, in AccountDelegationService.
 * Setting RNP to TOP_SECRET therefore does not promote its commander — it only stops
 * this table being the thing that holds them back. The panel says so on screen,
 * because a control whose effect is misread is worse than one that is missing.
 *
 * The administrator's own clearance caps what can be set here at all. An
 * administrator cleared to SECRET who could set a ceiling of TOP_SECRET would have
 * manufactured a TOP_SECRET account through a commander rather than directly.
 */
import { useEffect, useState, useCallback } from 'react'
import { adminPortalApi, apiErrorMessage, type InstitutionDelegation } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { notifySuccess, notifyError } from '@/lib/notify'
import { CLEARANCE_RANK } from '@/lib/rbac'
import {
  ShieldCheck, ShieldOff, Loader2, Info, KeyRound, Users2,
} from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { InfoDot } from '@/components/shared/Tooltip'

const INSTITUTION_NAME: Record<string, string> = {
  NISS: 'National Intelligence and Security Service',
  RNP:  'Rwanda National Police',
  RIB:  'Rwanda Investigation Bureau',
  RDF:  'Rwanda Defence Force',
  RCS:  'Rwanda Correctional Service',
}

const CLEARANCE_CLS: Record<string, string> = {
  UNCLASSIFIED: 'bg-slate-800 text-slate-400',
  CONFIDENTIAL: 'bg-blue-950 text-blue-400',
  SECRET:       'bg-amber-950 text-amber-400',
  TOP_SECRET:   'bg-red-950 text-red-400',
}

export default function AccountDelegationPage() {
  const { user } = useAuth()
  const confirm = useConfirm()

  const [rows, setRows] = useState<InstitutionDelegation[]>([])
  const [levels, setLevels] = useState<string[]>([])
  const [leaderRoles, setLeaderRoles] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const r = await adminPortalApi.listDelegations()
      setRows(r.data.delegations ?? [])
      setLevels(r.data.clearance_levels ?? [])
      setLeaderRoles(r.data.leader_roles ?? [])
    } catch (e) {
      setError(apiErrorMessage(e, 'Could not load delegations'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const save = async (
    institution: string,
    data: { enabled?: boolean; max_clearance?: string },
    ok: string,
  ) => {
    setWorking(institution)
    try {
      await adminPortalApi.updateDelegation(institution, data)
      notifySuccess(ok)
      await load()
    } catch (e) {
      notifyError(e, apiErrorMessage(e, 'The change could not be saved'))
    } finally {
      setWorking('')
    }
  }

  const toggle = async (row: InstitutionDelegation) => {
    if (!row.enabled) {
      const ok = await confirm({
        title: `Let ${row.institution} leaders open accounts?`,
        message: 'Their commanders will be able to enrol members of their own service, '
          + 'assign roles within it, and reset those members’ passwords. They cannot '
          + 'reach any other institution, cannot create administrator accounts, and cannot '
          + 'grant a clearance above their own.',
        details: [
          `Ceiling for ${row.institution}: ${row.max_clearance}`,
          'Every account they open is logged against their badge number.',
        ],
        confirmLabel: 'Enable delegation',
      })
      if (!ok) return
    }
    await save(row.institution, { enabled: !row.enabled },
      row.enabled
        ? `Delegation withdrawn from ${row.institution}`
        : `Delegation granted to ${row.institution}`)
  }

  // What this administrator may set. Mirrors the server, which refuses anything above
  // the caller's own clearance — this only keeps the menu honest.
  const ownRank = CLEARANCE_RANK[user?.clearance_level ?? ''] ?? 0
  const settable = levels.filter(l => (CLEARANCE_RANK[l] ?? 0) <= ownRank)

  return (
    <div className="space-y-5">

      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-white">
          <Users2 className="h-5 w-5 text-slate-400" /> Account Delegation
          <InfoDot
            side="bottom"
            label="What this shows"
            content="One row per institution, saying whether its leader may open accounts for their own members and the highest clearance they may grant. Switching a row off does not close existing accounts; it stops new ones being opened."
          />
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Let a service&rsquo;s leaders open accounts for their own members, without giving
          them this console.
        </p>
      </div>

      {/* The rule, before the switches. */}
      <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-400">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
        <div className="space-y-1.5 leading-relaxed">
          <p>
            <span className="font-semibold text-slate-300">Two ceilings apply, and the lower
            wins.</span> What you set here caps the institution. Each leader is capped again
            by their own clearance, so raising a ceiling never promotes anybody — it only
            stops this setting being what holds them back.
          </p>
          <p>
            You are cleared to <span className="text-slate-200">{user?.clearance_level}</span>,
            so that is the highest ceiling you may set. Nobody delegates access above their
            own level.
          </p>
          {leaderRoles.length > 0 && (
            <p>
              Delegation reaches these ranks:{' '}
              <span className="text-slate-300">{leaderRoles.join(', ')}</span>. Administrator
              and estate-wide roles can never be created by a delegate.
            </p>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading delegations…
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map(row => (
            <div
              key={row.institution}
              className={clsx(
                'rounded-xl border p-4 transition-colors',
                row.enabled
                  ? 'border-green-800/60 bg-green-950/20'
                  : 'border-slate-800 bg-slate-900/50',
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {row.enabled
                      ? <ShieldCheck className="h-4 w-4 shrink-0 text-green-500" />
                      : <ShieldOff className="h-4 w-4 shrink-0 text-slate-500" />}
                    <span className="font-semibold text-slate-100">{row.institution}</span>
                    <span className="truncate text-xs text-slate-500">
                      {INSTITUTION_NAME[row.institution] ?? ''}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {row.enabled
                      ? 'Leaders of this service may open accounts for its members.'
                      : 'Accounts for this service are opened centrally.'}
                  </p>
                  {row.enabled && row.granted_by_name && row.granted_at && (
                    <p className="mt-1 text-xs text-slate-600">
                      Granted by {row.granted_by_name}
                      {row.granted_by_badge ? ` · ${row.granted_by_badge}` : ''} ·{' '}
                      {format(new Date(row.granted_at), 'd MMM yyyy')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {/* Ceiling. Editable whether or not delegation is on, so it can be
                      set correctly before the door is opened rather than after. */}
                  <label className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                    <span className="text-xs uppercase tracking-wide text-slate-500">Ceiling</span>
                    <select
                      value={row.max_clearance}
                      disabled={working === row.institution}
                      onChange={e => void save(
                        row.institution, { max_clearance: e.target.value },
                        `${row.institution} ceiling set to ${e.target.value}`)}
                      className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-100 outline-none disabled:opacity-50"
                    >
                      {settable.map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                  </label>

                  <span className={clsx('rounded px-2 py-0.5 text-xs font-medium',
                    CLEARANCE_CLS[row.max_clearance] ?? 'bg-slate-800 text-slate-400')}>
                    {row.max_clearance}
                  </span>

                  <AsyncButton busyLabel="Applying…"
                    onClick={() => toggle(row)}
                    disabled={working === row.institution}
                    className={clsx(
                      'rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50',
                      row.enabled
                        ? 'border border-slate-700 text-slate-300 hover:border-slate-600'
                        : 'bg-brand-600 text-white hover:bg-brand-500',
                    )}
                  >
                    {working === row.institution
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : row.enabled ? 'Withdraw' : 'Enable'}
                  </AsyncButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-slate-500">
        Withdrawing a delegation takes effect on the next request a leader makes, not when
        their token expires — a leader mid-session stops immediately. Accounts they already
        opened are unaffected.
      </p>
    </div>
  )
}
