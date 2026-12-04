'use client'

import { useEffect, useState, useCallback } from 'react'
import { adminPortalApi, type AdminUser } from '@/lib/api'
import { TEMPORARY_PASSWORD } from '@/lib/credentials'
import { formatDistanceToNow } from 'date-fns'
import { Users, Unlock, UserX, UserCheck, Key, Search, UserPlus, X, ShieldCheck } from 'lucide-react'
import { useConfirm, type ConfirmOptions } from '@/components/shared/ConfirmProvider'
import { useTranslation } from '@/components/shared/I18nProvider'
import { notifySuccess, notifyError } from '@/lib/notify'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { InfoDot } from '@/components/shared/Tooltip'

const ROLE_COLOR: Record<string, string> = {
  SYSTEM_ADMIN:       '#a78bfa',
  NISS_DIRECTOR:      '#818cf8',
  NISS_OFFICER:       '#6366f1',
  RNP_COMMANDER:      '#3b82f6',
  RNP_DETECTIVE:      '#60a5fa',
  RNP_PATROL:         '#93c5fd',
  RDF_COMMANDER:      '#22c55e',
  RDF_BORDER_OFFICER: '#86efac',
  RIB_INVESTIGATOR:   '#e11d48',
  RIB_ANALYST:        '#fb7185',
  RCS_SUPERINTENDENT: 'rgb(var(--c-slate-500))',
  RCS_OFFICER:        'rgb(var(--c-slate-400))',
  VILLAGE_LEADER:     '#f59e0b',
  SIEM_ANALYST:       '#f97316',
}

const ALL_ROLES = [...Object.keys(ROLE_COLOR), 'INTERPOL_OFFICER']

/** Weakest first — the same order the backend offers in Rbac.CLEARANCE_ORDER. */
const CLEARANCES = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']

/**
 * Which service a role belongs to. Mirrors `institutionForRole` on both the Java
 * and TS sides — the institution is not a free choice, it follows the role, and
 * showing it as derived rather than as a second dropdown is what stops an
 * administrator from filing an RNP commander under NISS and getting a 400 back.
 */
function institutionFor(role: string): string {
  if (role.startsWith('NISS') || role === 'SIEM_ANALYST' || role === 'SYSTEM_ADMIN') return 'NISS'
  if (role.startsWith('RNP')) return 'RNP'
  if (role.startsWith('RIB')) return 'RIB'
  if (role.startsWith('RDF')) return 'RDF'
  if (role.startsWith('RCS')) return 'RCS'
  if (role === 'VILLAGE_LEADER') return 'VILLAGE_LEADER'
  if (role === 'INTERPOL_OFFICER') return 'INTERNATIONAL'
  return 'SYSTEM'
}

const FIELD: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box',
  background: 'rgb(var(--c-slate-800))', border: '1px solid rgb(var(--c-slate-700))',
  color: 'rgb(var(--c-slate-100))', borderRadius: '6px', padding: '7px 9px',
  fontSize: '14px', outline: 'none',
}

const LABEL: React.CSSProperties = {
  fontSize: '12px', fontWeight: 700, color: 'rgb(var(--c-slate-500))',
  textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '5px', display: 'block',
}

const BLANK_DRAFT = {
  full_name: '', badge_number: '', email: '', phone: '',
  role: 'RNP_PATROL', clearance_level: 'UNCLASSIFIED',
}

export default function AdminUsersPage() {
  const confirm = useConfirm()
  // Only the credential-delivery copy on this page is translated. The rest is
  // still English-only; new copy goes through t() so the untranslated surface
  // measured by scripts/extract-i18n.js can only shrink.
  const { t } = useTranslation()
  const [users,   setUsers]   = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [search,  setSearch]  = useState('')
  const [selected, setSelected] = useState<AdminUser | null>(null)
  const [roleEdit,  setRoleEdit]  = useState('')
  const [clearanceEdit, setClearanceEdit] = useState('')
  const [newPwd,    setNewPwd]    = useState('')
  const [working,   setWorking]   = useState(false)
  const [msg,       setMsg]       = useState('')
  const [creating,  setCreating]  = useState(false)
  const [draft,     setDraft]     = useState(BLANK_DRAFT)
  // Three outcomes, not two. "Created, but the e-mail did not go out" is neither
  // a success nor a failure: the account exists and the administrator now has a
  // job to do. The tone is carried explicitly rather than sniffed from the text —
  // the messages are translated, so a prefix check would only work in English.
  const [createMsg, setCreateMsg] =
    useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null)

  const load = useCallback(async (): Promise<AdminUser[]> => {
    setLoading(true)
    try {
      const r = await adminPortalApi.listUsers()
      const list = r.data?.users ?? []
      setUsers(list)
      return list
    } catch (e) {
      console.error(e)
      return []
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const filtered = users.filter(u =>
    !search ||
    u.full_name.toLowerCase().includes(search.toLowerCase()) ||
    u.badge_number.toLowerCase().includes(search.toLowerCase()) ||
    u.role.toLowerCase().includes(search.toLowerCase()) ||
    u.institution.toLowerCase().includes(search.toLowerCase())
  )

  /**
   * `detail` lets an action refine its success message with something the
   * server reported back — e.g. how many sessions were actually terminated.
   */
  const act = async (
    fn: () => Promise<unknown>,
    successMsg: string,
    detail?: (result: number) => string,
    ask?: ConfirmOptions,
  ) => {
    if (ask && !await confirm(ask)) return
    setWorking(true); setMsg('')
    try {
      const result = await fn()
      const done = detail && typeof result === 'number' ? detail(result) : successMsg
      setMsg(done)
      notifySuccess(done)
      // Re-point `selected` at the refreshed record. It used to keep the
      // snapshot taken when the row was clicked, so after disabling a user the
      // panel still showed them as active and left the wrong buttons enabled.
      const refreshed = await load()
      setSelected(prev => (prev ? refreshed.find(u => u.id === prev.id) ?? prev : prev))
    } catch (e: unknown) {
      // Axios reports "Request failed with status code 403" — surface what the
      // server actually said instead.
      const detail = (e as { response?: { data?: { error?: string; message?: string } } })?.response?.data
      setMsg(`Error: ${detail?.error ?? detail?.message ?? (e instanceof Error ? e.message : 'Unknown error')}`)
      notifyError(e, 'The action could not be completed')
    } finally {
      setWorking(false)
    }
  }

  const submitDraft = async () => {
    if (!await confirm({
      title: 'Open this account?',
      message: 'Their temporary password is e-mailed to the address below, together '
        + 'with their badge number and instructions to replace it. They will hold '
        + 'everything the role and clearance allow.',
      details: [
        `${draft.full_name.trim()} · ${draft.badge_number.trim()}`,
        `Credentials go to: ${draft.email.trim()}`,
        `Role: ${draft.role} · Institution: ${institutionFor(draft.role)}`,
        `Clearance: ${draft.clearance_level}`,
      ],
      confirmLabel: 'Create account',
    })) return

    setWorking(true); setCreateMsg(null)
    try {
      const r = await adminPortalApi.createUser({
        full_name: draft.full_name.trim(),
        badge_number: draft.badge_number.trim(),
        email: draft.email.trim(),
        phone: draft.phone.trim() || undefined,
        role: draft.role,
        clearance_level: draft.clearance_level,
        institution: institutionFor(draft.role),
      })
      const { user, email, email_sent, credential_source } = r.data
      // The failure that matters here is not "the account was not created" — it
      // was — but "nobody told the operator their password". That reads as a
      // warning, not as an error, and it names the password so the administrator
      // can pass it on now rather than hunting for it. Two separate sentences
      // rather than one with an interpolated fragment: a sentence assembled from
      // translated pieces cannot be reordered, and these three languages do.
      const vars = {
        name: user.full_name, badge: user.badge_number, email,
        password: TEMPORARY_PASSWORD,
      }
      setCreateMsg(email_sent
        ? { tone: 'ok', text: t('adminUsers.createdEmailed', vars) }
        : {
          tone: 'warn',
          text: t(credential_source === 'SYSTEM_DEFAULT'
            ? 'adminUsers.createdNotEmailed'
            : 'adminUsers.createdNotEmailedOwn', vars),
        })
      notifySuccess(`Account opened for ${user.full_name} (${user.badge_number}).`)
      setDraft(BLANK_DRAFT)
      await load()
    } catch (e: unknown) {
      const d = (e as { response?: { data?: { error?: string; message?: string } } })?.response?.data
      setCreateMsg({
        tone: 'error',
        text: d?.error ?? d?.message ?? (e instanceof Error ? e.message : 'Unknown error'),
      })
      notifyError(e, 'Could not open the account')
    } finally {
      setWorking(false)
    }
  }

  const draftReady =
    draft.full_name.trim().length > 1 &&
    draft.badge_number.trim().length > 1 &&
    /.+@.+\..+/.test(draft.email.trim())

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
        <Users style={{ width: 22, height: 22, color: '#3b82f6' }} />
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h1 style={{ fontSize: '20px', fontWeight: 800, color: 'rgb(var(--c-slate-100))', margin: 0 }}>User Management</h1>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Every account in the system. Select a row to enable or disable it, unlock it after failed sign-ins, or reset its password. Disabling an account signs the person out of every device immediately."
            />
          </div>
          <p style={{ fontSize: '14px', color: 'rgb(var(--c-slate-500))', margin: 0 }}>{users.length} total users</p>
        </div>
        <button
          onClick={() => { setCreating(c => !c); setCreateMsg(null) }}
          style={{
            display: 'flex', alignItems: 'center', gap: '6px',
            background: creating ? 'rgb(var(--c-slate-800))' : '#0F6B44',
            color: '#ffffff', border: '1px solid ' + (creating ? 'rgb(var(--c-slate-700))' : '#0F6B44'),
            borderRadius: '8px', padding: '8px 14px', fontSize: '14px', fontWeight: 700, cursor: 'pointer',
          }}
        >
          {creating ? <X style={{ width: 14, height: 14 }} /> : <UserPlus style={{ width: 14, height: 14 }} />}
          {creating ? 'Cancel' : 'New user'}
        </button>
      </div>

      {/* ── Create account ──────────────────────────────────────────────
          Institution is shown, not chosen: it is derived from the role, the
          same way the server derives it. Offering it as a second dropdown
          would let an administrator pick a pairing the server then rejects. */}
      {creating && (
        <div style={{
          background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))',
          borderRadius: '10px', padding: '16px', marginBottom: '16px',
        }}>
          <div style={{ fontSize: '15px', fontWeight: 800, color: 'rgb(var(--c-slate-100))', marginBottom: '14px' }}>
            Open a new account
          </div>

          {/* Amber for the "created, but not delivered" case: green would hide the
              job the administrator still has to do, and red would suggest the
              account needs creating again. */}
          {createMsg && (() => {
            const skin = {
              error: { bg: '#450a0a', fg: '#fca5a5', edge: '#ef4444' },
              warn:  { bg: '#451a03', fg: '#fde68a', edge: '#f59e0b' },
              ok:    { bg: '#052e16', fg: '#6ee7b7', edge: '#22c55e' },
            }[createMsg.tone]
            return (
              <div style={{
                background: skin.bg, color: skin.fg, border: `1px solid ${skin.edge}33`,
                borderRadius: '6px', padding: '9px 12px', fontSize: '14px', marginBottom: '14px',
                lineHeight: 1.5,
              }}>{createMsg.text}</div>
            )
          })()}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
            <div>
              <label style={LABEL}>Full name</label>
              <input style={FIELD} value={draft.full_name} autoComplete="off"
                     onChange={e => setDraft({ ...draft, full_name: e.target.value })}
                     placeholder="Inspecteur Jean Uwimana" />
            </div>
            <div>
              <label style={LABEL}>Badge number</label>
              <input style={FIELD} value={draft.badge_number} autoComplete="off"
                     onChange={e => setDraft({ ...draft, badge_number: e.target.value })}
                     placeholder="RNP-PAT-014" />
            </div>
            {/* The email is not a contact detail here — it is how the operator
                receives the credentials that let them in at all. Labelled so
                that a typo reads as a locked-out colleague, not a stale record. */}
            <div>
              <label style={LABEL}>{t('adminUsers.emailLabel')}</label>
              <input style={FIELD} value={draft.email} type="email" autoComplete="off"
                     onChange={e => setDraft({ ...draft, email: e.target.value })}
                     placeholder="j.uwimana@rnp.gov.rw" />
            </div>
            <div>
              <label style={LABEL}>Phone (optional)</label>
              <input style={FIELD} value={draft.phone} autoComplete="off"
                     onChange={e => setDraft({ ...draft, phone: e.target.value })}
                     placeholder="+250788000000" />
            </div>
            <div>
              <label style={LABEL}>Role</label>
              <select style={FIELD} value={draft.role}
                      onChange={e => setDraft({ ...draft, role: e.target.value })}>
                {ALL_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label style={LABEL}>Clearance level</label>
              <select style={FIELD} value={draft.clearance_level}
                      onChange={e => setDraft({ ...draft, clearance_level: e.target.value })}>
                {CLEARANCES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label style={LABEL}>Institution</label>
              <div style={{ ...FIELD, background: 'rgb(var(--c-slate-900))', color: 'rgb(var(--c-slate-400))' }}>
                {institutionFor(draft.role)}
                <span style={{ fontSize: '12px', color: 'rgb(var(--c-slate-600))', marginLeft: '8px' }}>
                  set by the role
                </span>
              </div>
            </div>
            {/* No password box. The server issues the standard temporary one and
                mails it; an administrator choosing a password here meant either
                inventing something weak or conveying it over chat. Shown rather
                than hidden so nobody is left wondering what the operator will
                type — and so it can be read out if the mail bounces. */}
            <div>
              <label style={LABEL}>{t('adminUsers.initialPassword')}</label>
              <div style={{ ...FIELD, background: 'rgb(var(--c-slate-900))', color: 'rgb(var(--c-slate-400))' }}>
                {TEMPORARY_PASSWORD}
                <span style={{ fontSize: '12px', color: 'rgb(var(--c-slate-600))', marginLeft: '8px' }}>
                  {t('adminUsers.initialPasswordValue')}
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '14px' }}>
            <AsyncButton busyLabel="Opening the account…"
              disabled={working || !draftReady}
              onClick={submitDraft}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                background: '#0F6B44', color: '#ffffff', border: 'none',
                borderRadius: '6px', padding: '8px 16px', fontSize: '14px', fontWeight: 700,
                cursor: (working || !draftReady) ? 'not-allowed' : 'pointer',
                opacity: (working || !draftReady) ? 0.5 : 1,
              }}
            >
              <UserPlus style={{ width: 14, height: 14 }} /> Create account
            </AsyncButton>
            <span style={{ fontSize: '13px', color: 'rgb(var(--c-slate-600))' }}>
              {t('adminUsers.createHint')}
            </span>
          </div>
        </div>
      )}

      {/* Search */}
      <div style={{ position: 'relative', marginBottom: '16px' }}>
        <Search style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', width: 15, height: 15, color: 'rgb(var(--c-slate-500))' }} />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search by name, badge, role, institution…"
          style={{
            width: '100%', boxSizing: 'border-box',
            background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))',
            borderRadius: '8px', padding: '8px 12px 8px 32px',
            color: 'rgb(var(--c-slate-100))', fontSize: '15px', outline: 'none',
          }}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: selected ? '1fr 380px' : '1fr', gap: '16px' }}>

        {/* User table */}
        <div style={{ background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', overflow: 'hidden' }}>
          {loading ? (
            <div style={{ padding: '40px', textAlign: 'center', color: 'rgb(var(--c-slate-500))' }}>Loading users…</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: 'rgb(var(--c-slate-800))' }}>
                  {['User', 'Institution', 'Role', 'Clearance', 'Status', 'Last Login', ''].map(h => (
                    <th key={h} style={{ padding: '10px 12px', textAlign: 'left', fontSize: '12px', fontWeight: 800, color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(u => (
                  <tr
                    key={u.id}
                    onClick={() => {
                      setSelected(u); setRoleEdit(u.role)
                      setClearanceEdit(u.clearance_level); setNewPwd(''); setMsg('')
                    }}
                    style={{
                      borderTop: '1px solid rgb(var(--c-slate-800))', cursor: 'pointer',
                      background: selected?.id === u.id ? 'rgb(var(--c-slate-800))' : 'transparent',
                    }}
                  >
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ fontSize: '15px', fontWeight: 600, color: 'rgb(var(--c-slate-100))' }}>{u.full_name}</div>
                      <div style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>{u.badge_number}</div>
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: '14px', color: 'rgb(var(--c-slate-400))' }}>{u.institution}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{
                        background: (ROLE_COLOR[u.role] ?? 'rgb(var(--c-slate-500))') + '22',
                        color: ROLE_COLOR[u.role] ?? 'rgb(var(--c-slate-500))',
                        fontSize: '12px', fontWeight: 700,
                        padding: '2px 7px', borderRadius: '4px',
                      }}>{u.role}</span>
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: '13px', fontWeight: 700, color: 'rgb(var(--c-slate-400))' }}>
                      {u.clearance_level}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{
                        background: !u.active ? '#450a0a' : u.locked ? '#451a03' : '#052e16',
                        color: !u.active ? '#fca5a5' : u.locked ? '#fde68a' : '#6ee7b7',
                        fontSize: '12px', fontWeight: 700, padding: '2px 7px', borderRadius: '4px',
                      }}>
                        {!u.active ? 'DISABLED' : u.locked ? 'LOCKED' : 'ACTIVE'}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: '13px', color: 'rgb(var(--c-slate-500))' }}>
                      {u.last_login_at ? formatDistanceToNow(new Date(u.last_login_at), { addSuffix: true }) : 'Never'}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ fontSize: '13px', color: '#3b82f6' }}>Manage →</span>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ padding: '32px', textAlign: 'center', color: 'rgb(var(--c-slate-500))', fontSize: '15px' }}>
                      No users found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* User detail panel */}
        {selected && (
          <div style={{ background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', padding: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '16px' }}>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 800, color: 'rgb(var(--c-slate-100))' }}>{selected.full_name}</div>
                <div style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))' }}>{selected.badge_number} · {selected.institution}</div>
                {/* Where a credential reset would land. Worth a line of its own —
                    it is the only thing on this panel that decides whether the
                    person actually receives the password being set for them. */}
                <div style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))', wordBreak: 'break-all' }}>{selected.email}</div>
              </div>
              <button onClick={() => setSelected(null)} style={{ background: 'none', border: 'none', color: 'rgb(var(--c-slate-500))', cursor: 'pointer', fontSize: '18px' }}>×</button>
            </div>

            {msg && (
              <div style={{
                background: msg.startsWith('Error') ? '#450a0a' : '#052e16',
                color: msg.startsWith('Error') ? '#fca5a5' : '#6ee7b7',
                border: `1px solid ${msg.startsWith('Error') ? '#ef4444' : '#22c55e'}33`,
                borderRadius: '6px', padding: '8px 12px', fontSize: '14px', marginBottom: '12px',
              }}>{msg}</div>
            )}

            {/* Enable / Disable */}
            <div style={{ marginBottom: '12px' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Account Status</div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <AsyncButton busyLabel="Disabling…"
                  disabled={working || !selected.active}
                  onClick={() => act(
                    async () => {
                      const r = await adminPortalApi.updateUser(selected.id, { active: false })
                      return r.data?.sessions_revoked ?? 0
                    },
                    'User disabled',
                    n => `User disabled · ${n} live session${n === 1 ? '' : 's'} terminated`,
                    {
                      title: `Disable ${selected.full_name}?`,
                      message: 'They are signed out of every device immediately and cannot '
                        + 'sign in again until the account is re-enabled.',
                      confirmLabel: 'Disable',
                      tone: 'danger',
                    },
                  )}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '5px',
                    background: '#450a0a', color: '#fca5a5', border: '1px solid #ef444433',
                    borderRadius: '5px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer',
                    opacity: (!selected.active || working) ? 0.5 : 1,
                  }}
                >
                  <UserX style={{ width: 12, height: 12 }} /> Disable
                </AsyncButton>
                <AsyncButton busyLabel="Enabling…"
                  disabled={working || selected.active}
                  onClick={() => act(
                    () => adminPortalApi.updateUser(selected.id, { active: true }),
                    'User enabled',
                    undefined,
                    {
                      title: `Enable ${selected.full_name}?`,
                      message: 'The account can sign in again with its existing password.',
                      confirmLabel: 'Enable',
                    },
                  )}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '5px',
                    background: '#052e16', color: '#6ee7b7', border: '1px solid #22c55e33',
                    borderRadius: '5px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer',
                    opacity: (selected.active || working) ? 0.5 : 1,
                  }}
                >
                  <UserCheck style={{ width: 12, height: 12 }} /> Enable
                </AsyncButton>
                <AsyncButton busyLabel="Unlocking…"
                  disabled={working || selected.locked}
                  onClick={() => act(
                    () => adminPortalApi.updateUser(selected.id, { locked: false }),
                    'User unlocked',
                    undefined,
                    {
                      title: `Unlock ${selected.full_name}?`,
                      message: 'The lock raised by repeated failed sign-ins is cleared.',
                      confirmLabel: 'Unlock',
                    },
                  )}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '5px',
                    background: 'rgb(var(--c-slate-800))', color: '#93c5fd', border: '1px solid #3b82f633',
                    borderRadius: '5px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer',
                    opacity: (!selected.locked || working) ? 0.5 : 1,
                  }}
                >
                  <Unlock style={{ width: 12, height: 12 }} /> Unlock
                </AsyncButton>
              </div>
            </div>

            {/* Role and clearance.
                One control, one Apply: they are a single decision about what this
                account may do and what it may see, and both ride inside the token,
                so both are applied by the same session-revoking call. */}
            <div style={{ marginBottom: '12px' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Role &amp; Clearance</div>
              <select
                value={roleEdit}
                onChange={e => setRoleEdit(e.target.value)}
                style={{ ...FIELD, borderRadius: '5px', padding: '6px 8px', marginBottom: '6px' }}
              >
                {ALL_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
              <div style={{ display: 'flex', gap: '8px' }}>
                <select
                  value={clearanceEdit}
                  onChange={e => setClearanceEdit(e.target.value)}
                  style={{ ...FIELD, flex: 1, borderRadius: '5px', padding: '6px 8px' }}
                >
                  {CLEARANCES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <AsyncButton busyLabel="Applying…"
                  disabled={working || (roleEdit === selected.role && clearanceEdit === selected.clearance_level)}
                  onClick={() => act(
                    async () => {
                      const r = await adminPortalApi.changeAccess(selected.id, {
                        role: roleEdit, clearance_level: clearanceEdit,
                      })
                      return r.data?.unchanged ? -1 : (r.data?.sessions_revoked ?? 0)
                    },
                    'Access updated',
                    n => n < 0
                      ? 'Already set to those values — no change made'
                      : `Now ${roleEdit} · ${clearanceEdit} — ${n} live session${n === 1 ? '' : 's'} terminated`,
                    {
                      title: `Change what ${selected.full_name} may do?`,
                      message: 'Live sessions are terminated so the change applies at once '
                        + 'rather than whenever their token happens to expire.',
                      details: [
                        `Role: ${selected.role} → ${roleEdit}`,
                        `Clearance: ${selected.clearance_level} → ${clearanceEdit}`,
                        `Institution: ${selected.institution} → ${institutionFor(roleEdit)}`,
                      ],
                      confirmLabel: 'Apply',
                    },
                  )}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '5px',
                    background: 'rgb(var(--c-slate-800))', color: '#93c5fd', border: '1px solid #3b82f633',
                    borderRadius: '5px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer',
                    opacity: (roleEdit === selected.role && clearanceEdit === selected.clearance_level) || working ? 0.5 : 1,
                  }}
                >
                  <ShieldCheck style={{ width: 12, height: 12 }} /> Apply
                </AsyncButton>
              </div>
              {roleEdit !== selected.role && (
                <p style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))', margin: '6px 0 0' }}>
                  Institution moves to <strong style={{ color: 'rgb(var(--c-slate-300))' }}>{institutionFor(roleEdit)}</strong> with the role.
                </p>
              )}
            </div>

            {/* Password reset */}
            <div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Reset Credentials</div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="password"
                  value={newPwd}
                  onChange={e => setNewPwd(e.target.value)}
                  placeholder={t('adminUsers.resetPlaceholder')}
                  style={{
                    flex: 1, background: 'rgb(var(--c-slate-800))', border: '1px solid rgb(var(--c-slate-700))',
                    color: 'rgb(var(--c-slate-100))', borderRadius: '5px', padding: '6px 8px', fontSize: '14px',
                    outline: 'none',
                  }}
                />
                {/* Enabled with the box empty: blank now means "issue the standard
                    temporary password", which is the common case and the one an
                    administrator should not have to invent a password for. */}
                <AsyncButton busyLabel="Applying…"
                  disabled={working || (newPwd.length > 0 && newPwd.length < 8)}
                  onClick={() => act(
                    async () => {
                      const r = await adminPortalApi.resetCredentials(selected.id, newPwd || undefined)
                      setNewPwd('')
                      return r.data?.email_sent ? 1 : 0
                    },
                    'Password reset & sessions revoked',
                    n => n
                      ? `Password reset · sessions revoked · the new one was e-mailed to ${selected.email}`
                      : t('adminUsers.resetNoEmail'),
                    {
                      title: `Reset the password for ${selected.full_name}?`,
                      message: 'Their current password stops working immediately and every live '
                        + 'session is revoked. The new one is e-mailed to them.',
                      details: [
                        t(newPwd ? 'adminUsers.resetSendsTyped' : 'adminUsers.resetSendsTemporary'),
                        `Sent to: ${selected.email}`,
                      ],
                      confirmLabel: 'Reset password',
                      tone: 'danger',
                    },
                  )}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '5px',
                    background: '#451a03', color: '#fde68a', border: '1px solid #f59e0b33',
                    borderRadius: '5px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer',
                    opacity: (newPwd.length > 0 && newPwd.length < 8) || working ? 0.5 : 1,
                  }}
                >
                  <Key style={{ width: 12, height: 12 }} /> Reset
                </AsyncButton>
              </div>
            </div>

            {/* Stats */}
            <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid rgb(var(--c-slate-800))', display: 'flex', gap: '16px' }}>
              <div>
                <div style={{ fontSize: '11px', color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px' }}>MFA Failures</div>
                <div style={{ fontSize: '20px', fontWeight: 800, color: selected.mfa_failures > 3 ? '#ef4444' : 'rgb(var(--c-slate-500))' }}>{selected.mfa_failures}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Member Since</div>
                <div style={{ fontSize: '14px', color: 'rgb(var(--c-slate-400))', marginTop: '4px' }}>
                  {formatDistanceToNow(new Date(selected.created_at), { addSuffix: true })}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
