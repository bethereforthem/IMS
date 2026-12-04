'use client'
/**
 * TeamAccounts — one component, five institutions.
 *
 * The screen a delegated institution leader uses to enrol their own members. The
 * five dashboard routes ((dashboard)/{niss,rnp,rib,rdf,rcs}/accounts) all render
 * this; only the institution differs.
 *
 * SCOPE IS SERVER-SIDE, TWICE OVER. `institution` here is used for wording, not
 * for access: `/admin/users` already returns only this leader's own service, and
 * every mutating call re-derives the same scope in AccountDelegationService. The
 * form's menus are built from `/admin/delegations/me` so they cannot offer a role
 * or a clearance the server would refuse — but that is courtesy to the user, not
 * the guard. Passing a different institution here changes nothing.
 *
 * THE CEILING. A leader may never grant a clearance above their own, and never
 * above the ceiling the system administrator set for their service. The lower of
 * the two wins and arrives here as `scope.max_grantable_clearance`.
 */
import { useState, useEffect, useCallback } from 'react'
import { adminPortalApi, apiErrorMessage, type AdminUser, type AdminScope } from '@/lib/api'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { notifySuccess, notifyError } from '@/lib/notify'
import {
  Users, UserPlus, Search, Loader2, ShieldOff, ShieldCheck, Lock, Unlock,
  Key, UserX, UserCheck, AlertTriangle, X, Info,
} from 'lucide-react'
import clsx from 'clsx'
import { formatDistanceToNow } from 'date-fns'
import type { Institution } from '@/types'
import { InfoDot } from '@/components/shared/Tooltip'

const CLEARANCE_CLS: Record<string, string> = {
  UNCLASSIFIED: 'bg-slate-800 text-slate-400',
  CONFIDENTIAL: 'bg-blue-950 text-blue-400',
  SECRET:       'bg-amber-950 text-amber-400',
  TOP_SECRET:   'bg-red-950 text-red-400',
}

const BLANK = {
  full_name: '', badge_number: '', email: '', phone: '',
  role: '', clearance_level: '', password: '',
}

export interface TeamAccountsProps {
  /** The dashboard this is mounted on. Used for wording; never for access. */
  institution: Institution
}

export function TeamAccounts({ institution }: TeamAccountsProps) {
  const confirm = useConfirm()

  const [scope, setScope] = useState<AdminScope | null>(null)
  /** Set when the server refuses the scope call — almost always "not delegated". */
  const [denied, setDenied] = useState('')
  const [rows, setRows] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [working, setWorking] = useState(false)
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState(BLANK)

  const load = useCallback(async () => {
    setLoading(true)
    setDenied('')
    try {
      // The scope call is first and is allowed to fail loudly: if delegation is
      // switched off, there is no useful version of this page and saying so plainly
      // beats an empty table that looks like "you have no officers".
      const s = await adminPortalApi.myScope()
      setScope(s.data)
      setDraft(d => ({
        ...d,
        role: d.role || s.data.assignable_roles[0] || '',
        clearance_level: d.clearance_level || s.data.grantable_clearances[0] || '',
      }))
      const list = await adminPortalApi.listUsers()
      setRows(list.data?.users ?? [])
    } catch (e) {
      setDenied(apiErrorMessage(e, 'Account administration is not available for your account.'))
      setScope(null)
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setWorking(true)
    try {
      await fn()
      notifySuccess(ok)
      await load()
    } catch (e) {
      notifyError(e, apiErrorMessage(e, 'The action could not be completed'))
    } finally {
      setWorking(false)
    }
  }

  const submit = async () => {
    if (!scope) return
    const ok = await confirm({
      title: 'Open this account?',
      message: 'They will be asked to accept the system policies at first sign-in. '
        + 'Communicate the password to them yourself — it is never shown again.',
      details: [
        `${draft.full_name} · ${draft.badge_number}`,
        `Role: ${draft.role}`,
        `Clearance: ${draft.clearance_level}`,
      ],
      confirmLabel: 'Create account',
    })
    if (!ok) return
    await act(
      () => adminPortalApi.createUser({
        full_name: draft.full_name.trim(),
        badge_number: draft.badge_number.trim(),
        email: draft.email.trim(),
        phone: draft.phone.trim() || undefined,
        role: draft.role,
        clearance_level: draft.clearance_level,
        password: draft.password,
      }),
      `Account opened for ${draft.full_name.trim()}`,
    )
    setDraft({ ...BLANK, role: scope.assignable_roles[0] ?? '', clearance_level: scope.grantable_clearances[0] ?? '' })
    setCreating(false)
  }

  const complete = draft.full_name.trim() && draft.badge_number.trim()
    && draft.email.trim() && draft.role && draft.clearance_level
    && draft.password.length >= 8

  // ── Delegation switched off, or no administration at all ──────────────────
  if (!loading && denied) {
    return (
      <div className="max-w-2xl">
        <div className="rounded-xl border border-amber-800/50 bg-amber-950/30 p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-400">
            <ShieldOff className="h-5 w-5 shrink-0" />
            <h2 className="text-base font-semibold">Account administration is not enabled</h2>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed">{denied}</p>
          <p className="text-sm text-slate-400 leading-relaxed">
            Opening accounts for {institution} members is delegated by a system
            administrator, one service at a time. Ask them to enable it for {institution}
            and to set the highest clearance you may assign. Until then, accounts for your
            service are opened centrally.
          </p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-slate-400 text-sm py-12">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading accounts…
      </div>
    )
  }

  const filtered = rows.filter(u => !q
    || u.full_name.toLowerCase().includes(q.toLowerCase())
    || u.badge_number.toLowerCase().includes(q.toLowerCase())
    || u.role.toLowerCase().includes(q.toLowerCase()))

  return (
    <div className="space-y-5">

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <Users className="h-5 w-5 text-slate-400" /> Team Accounts
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Accounts for {institution} members. You may assign up to{' '}
            <span className="font-semibold text-slate-200">{scope?.max_grantable_clearance}</span>.
          </p>
        </div>
        <button
          onClick={() => setCreating(c => !c)}
          className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500"
        >
          {creating ? <><X className="h-4 w-4" /> Cancel</> : <><UserPlus className="h-4 w-4" /> New account</>}
        </button>
      </div>

      {/* The ceiling, stated rather than merely enforced. An administrator who is
          surprised by a refusal was not told the rule beforehand. */}
      <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-400">
        <Info className="h-4 w-4 shrink-0 mt-0.5 text-slate-500" />
        <p className="leading-relaxed">
          Your own clearance is <span className="text-slate-200">{scope?.actor_clearance}</span> and
          the ceiling set for {institution} caps you at{' '}
          <span className="text-slate-200">{scope?.max_grantable_clearance}</span>. Nobody grants
          access above their own level, so an account you open can never see more than you do.
          Accounts cleared above you are listed but cannot be changed.
        </p>
      </div>

      {/* Create */}
      {creating && scope && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-white">Open an account</h2>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Creates a working account for a member of your service. They will be asked to accept the system policies the first time they sign in. You can never grant a clearance higher than your own."
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name">
              <input className={INPUT} value={draft.full_name}
                     onChange={e => setDraft({ ...draft, full_name: e.target.value })} />
            </Field>
            <Field label="Badge number">
              <input className={INPUT} value={draft.badge_number}
                     onChange={e => setDraft({ ...draft, badge_number: e.target.value })} />
            </Field>
            <Field label="Email">
              <input className={INPUT} type="email" value={draft.email}
                     onChange={e => setDraft({ ...draft, email: e.target.value })} />
            </Field>
            <Field label="Phone (optional)">
              <input className={INPUT} value={draft.phone}
                     onChange={e => setDraft({ ...draft, phone: e.target.value })} />
            </Field>
            <Field label="Role">
              {/* Only this institution's roles, minus the estate-reaching ones —
                  the list comes from the server, not from a table typed in here. */}
              <select className={INPUT} value={draft.role}
                      onChange={e => setDraft({ ...draft, role: e.target.value })}>
                {scope.assignable_roles.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </Field>
            <Field label="Clearance">
              <select className={INPUT} value={draft.clearance_level}
                      onChange={e => setDraft({ ...draft, clearance_level: e.target.value })}>
                {scope.grantable_clearances.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Initial password (min 8 characters)">
              <input className={INPUT} type="text" value={draft.password}
                     onChange={e => setDraft({ ...draft, password: e.target.value })} />
            </Field>
          </div>
          {/* The promise is returned rather than discarded with `void`, which is
              what lets the button spin for the whole confirm-then-create-then-
              reload sequence instead of only the network call in the middle. */}
          <AsyncButton
            disabled={!complete}
            pending={working}
            onClick={submit}
            busyLabel="Opening the account…"
            className={clsx(
              'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold',
              complete && !working
                ? 'bg-brand-600 text-white hover:bg-brand-500'
                : 'cursor-not-allowed bg-slate-800 text-slate-500',
            )}
          >
            <UserPlus className="h-4 w-4" />
            Create account
          </AsyncButton>
        </div>
      )}

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <input
          value={q} onChange={e => setQ(e.target.value)}
          placeholder="Name, badge or role"
          className="w-full rounded-lg border border-slate-700 bg-slate-800 py-2 pl-9 pr-3 text-sm text-slate-100 outline-none"
        />
      </div>

      {/* Accounts */}
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Officer</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Clearance</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last sign-in</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {filtered.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                No accounts match.
              </td></tr>
            )}
            {filtered.map(u => {
              // Server-supplied. Older responses omit it; treat a missing flag as
              // manageable and let the server refuse — never the other way round,
              // which would silently disable the page against a stale backend.
              const manageable = u.manageable !== false
              return (
                <tr key={u.id} className={clsx('hover:bg-slate-900/50', !manageable && 'opacity-60')}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-100">{u.full_name}</div>
                    <div className="text-xs text-slate-500">{u.badge_number}</div>
                    {u.created_by_name && (
                      <div className="text-xs text-slate-600">Enrolled by {u.created_by_name}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{u.role}</td>
                  <td className="px-4 py-3">
                    <span className={clsx('rounded px-2 py-0.5 text-xs font-medium',
                      CLEARANCE_CLS[u.clearance_level] ?? 'bg-slate-800 text-slate-400')}>
                      {u.clearance_level}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {!u.active
                      ? <span className="text-xs text-slate-500">Disabled</span>
                      : u.locked
                        ? <span className="text-xs text-amber-400">Locked</span>
                        : <span className="text-xs text-green-500">Active</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {u.last_login_at
                      ? formatDistanceToNow(new Date(u.last_login_at), { addSuffix: true })
                      : 'Never'}
                  </td>
                  <td className="px-4 py-3">
                    {manageable ? (
                      <div className="flex justify-end gap-1">
                        <IconButton
                          title={u.active ? 'Disable account' : 'Enable account'}
                          disabled={working}
                          onClick={() => act(
                            () => adminPortalApi.updateUser(u.id, { active: !u.active }),
                            u.active ? `${u.full_name} disabled` : `${u.full_name} enabled`)}
                        >
                          {u.active ? <UserX className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                        </IconButton>
                        {u.locked && (
                          <IconButton
                            title="Unlock account" disabled={working}
                            onClick={() => act(
                              () => adminPortalApi.updateUser(u.id, { locked: false }),
                              `${u.full_name} unlocked`)}
                          >
                            <Unlock className="h-4 w-4" />
                          </IconButton>
                        )}
                        {!u.locked && (
                          <IconButton
                            title="Lock account" disabled={working}
                            onClick={() => act(
                              () => adminPortalApi.updateUser(u.id, { locked: true }),
                              `${u.full_name} locked`)}
                          >
                            <Lock className="h-4 w-4" />
                          </IconButton>
                        )}
                        <IconButton
                          title="Reset password" disabled={working}
                          onClick={async () => {
                            const pwd = window.prompt(
                              `New password for ${u.full_name} (min 8 characters).\n`
                              + 'Every live session of theirs is ended immediately.')
                            if (!pwd) return
                            if (pwd.length < 8) {
                              notifyError(null, 'Password must be at least 8 characters')
                              return
                            }
                            await act(() => adminPortalApi.resetCredentials(u.id, pwd),
                              `Password reset for ${u.full_name}`)
                          }}
                        >
                          <Key className="h-4 w-4" />
                        </IconButton>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1.5 text-xs text-slate-500">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {u.unmanageable_reason ?? 'Outside your reach'}
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="flex items-center gap-1.5 text-xs text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5" />
        Every action here is written to the audit log against your badge number.
      </p>
    </div>
  )
}

const INPUT =
  'w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-slate-100 outline-none'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      {children}
    </label>
  )
}

// `onClick` returns `unknown` rather than `void` on purpose: that is what lets a
// caller hand back the promise from `act()`, which is what puts the spinner on
// the one icon that was pressed instead of on all four at once.
function IconButton(
  { title, onClick, disabled, children }:
  { title: string; onClick: () => unknown; disabled?: boolean; children: React.ReactNode },
) {
  return (
    <AsyncButton
      title={title} aria-label={title} onClick={onClick} disabled={disabled}
      busyLabel={title}
      className="rounded-md border border-slate-700 p-1.5 text-slate-400 hover:border-slate-600 hover:text-slate-200 disabled:opacity-40"
    >
      {children}
    </AsyncButton>
  )
}
