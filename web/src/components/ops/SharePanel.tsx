'use client'
// ---------------------------------------------------------------------------
// Share a plan: named collaborators, invitations and share links with a key.
//
// A link is useless on its own: it needs the access key, a signed-in account,
// and the role and clearance for the plan. The key is shown once, here, right
// after the link is made; the server keeps only its hash.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import clsx from 'clsx'
import toast from 'react-hot-toast'
import { formatDistanceToNow } from 'date-fns'
import { Check, Copy, KeyRound, Link2, Loader2, LogOut, Search, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { apiErrorMessage } from '@/lib/api'
import { opsApi } from '@/lib/ops/api'
import type { Candidate, CollabRole, CreatedLink, Operation, Sharing } from '@/lib/ops/types'
import { Modal, ghostBtn, inputCls, labelCls, primaryBtn } from './dialogs'

type Tab = 'people' | 'links'

const EXPIRY_HOURS = [1, 24, 72, 168] as const

export function SharePanel({ op, access, selfId, onClose }: {
  op: Operation
  access: 'MEMBER' | CollabRole
  selfId: string | undefined
  onClose(): void
}) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('people')
  const [sharing, setSharing] = useState<Sharing | null>(null)
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    try {
      setSharing((await opsApi.sharing(op.id)).data)
      setError('')
    } catch (e) {
      setError(apiErrorMessage(e, t('ops.loadFailed')))
    }
  }, [op.id, t])
  useEffect(() => { void reload() }, [reload])

  /** Run a call that returns the new sharing state. */
  const run = useCallback(async (fn: () => Promise<{ data: Sharing }>, done?: string) => {
    try {
      setSharing((await fn()).data)
      if (done) toast.success(done)
      return true
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric')))
      return false
    }
  }, [t])

  const leave = async () => {
    if (!selfId) return
    if (!await confirm({ title: t('ops.share.leave'), message: t('ops.share.leaveConfirm'), tone: 'danger' })) return
    try {
      await opsApi.removeCollaborator(op.id, selfId)
      toast.success(t('ops.share.left'))
      router.push('/operations')
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric')))
    }
  }

  const manage = !!sharing?.can_manage
  const institutions = [op.lead_institution, ...op.participating_institutions].join(', ')

  return (
    <Modal title={t('ops.share.title', { name: op.code_name })} onClose={onClose} wide>
      <p className="mb-3 flex gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        <span>{t('ops.share.intro')} {t('ops.share.institutions', { list: institutions })}</span>
      </p>

      {manage && (
        <div className="mb-4 flex border-b border-slate-800">
          {([['people', Users, 'ops.share.tabPeople'], ['links', Link2, 'ops.share.tabLinks']] as const).map(([key, Icon, label]) => (
            <button key={key} type="button" onClick={() => setTab(key)}
              className={clsx('flex items-center gap-1.5 px-3 py-2 text-xs font-medium',
                tab === key ? 'border-b-2 border-blue-500 text-white' : 'text-slate-400 hover:text-slate-200')}>
              <Icon className="h-3.5 w-3.5" /> {t(label)}
            </button>
          ))}
        </div>
      )}

      {error && <p className="mb-3 text-sm text-red-300">{error}</p>}
      {!sharing && !error && (
        <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />{t('ops.loading')}</p>
      )}

      {sharing && tab === 'people' && (
        <div className="space-y-5">
          {manage && <InviteBox opId={op.id} onInvited={s => setSharing(s)} />}

          <section>
            <h3 className={labelCls}>{t('ops.share.collaborators')}</h3>
            {sharing.collaborators.length === 0 ? (
              <p className="text-sm text-slate-500">{t('ops.share.noCollaborators')}</p>
            ) : (
              <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800">
                {sharing.collaborators.map(c => (
                  <li key={c.user_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <Initials name={c.full_name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-100">
                        {c.full_name} <span className="text-xs text-slate-500">· {c.badge_number} · {c.institution}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {t(`ops.share.via.${c.via}`)}
                        {c.added_by_name && ` · ${t('ops.share.addedBy', { name: c.added_by_name })}`}
                        {' · '}{formatDistanceToNow(new Date(c.added_at), { addSuffix: true })}
                      </p>
                    </div>
                    {manage ? (
                      <>
                        <select value={c.role} aria-label={t('ops.link.role')}
                          onChange={e => void run(() => opsApi.setCollaboratorRole(op.id, c.user_id, e.target.value as CollabRole))}
                          className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200">
                          <option value="VIEWER">{t('ops.share.role.VIEWER')}</option>
                          <option value="EDITOR">{t('ops.share.role.EDITOR')}</option>
                        </select>
                        <button type="button" title={t('ops.share.remove')} aria-label={t('ops.share.remove')}
                          onClick={async () => {
                            if (await confirm({ title: t('ops.share.remove'), message: t('ops.share.removeConfirm', { name: c.full_name }), tone: 'danger' })) {
                              await run(() => opsApi.removeCollaborator(op.id, c.user_id) as Promise<{ data: Sharing }>)
                            }
                          }}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-950 hover:text-red-300">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">{t(`ops.share.role.${c.role}`)}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {manage && sharing.invitations.length > 0 && (
            <section>
              <h3 className={labelCls}>{t('ops.share.pending')}</h3>
              <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800">
                {sharing.invitations.map(i => (
                  <li key={i.id} className="flex items-center gap-2 px-3 py-2">
                    <Initials name={i.invitee_name} muted />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-300">
                        {i.invitee_name} <span className="text-xs text-slate-500">· {i.invitee_institution} · {t(`ops.share.role.${i.role}`)}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">{t('ops.share.expires', { when: formatDistanceToNow(new Date(i.expires_at), { addSuffix: true }) })}</p>
                    </div>
                    <button type="button" onClick={() => void run(() => opsApi.revokeInvitation(op.id, i.id))}
                      className="text-xs text-slate-400 hover:text-red-300">
                      {t('ops.share.withdraw')}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!manage && (
            <div className="space-y-3 text-xs text-slate-400">
              <p>{t('ops.share.manageOnly')}</p>
              {access !== 'MEMBER' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 px-3 py-2">
                  <span>{t('ops.share.yourAccess', { role: t(`ops.share.role.${access}`) })}</span>
                  <button type="button" onClick={() => void leave()} className="flex items-center gap-1 text-red-300 hover:text-red-200">
                    <LogOut className="h-3.5 w-3.5" /> {t('ops.share.leave')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {sharing && tab === 'links' && manage && (
        <LinksTab opId={op.id} sharing={sharing}
          onChange={setSharing}
          onRevoke={async id => {
            if (await confirm({ title: t('ops.link.revoke'), message: t('ops.link.revokeConfirm'), tone: 'danger' })) {
              await run(() => opsApi.revokeLink(op.id, id), t('ops.link.revoked'))
            }
          }} />
      )}
    </Modal>
  )
}

// ── Invite by name or badge ───────────────────────────────────────────────

function InviteBox({ opId, onInvited }: { opId: string; onInvited(s: Sharing): void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Candidate[] | null>(null)
  const [picked, setPicked] = useState<Candidate | null>(null)
  const [role, setRole] = useState<CollabRole>('VIEWER')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  // Debounced search; stale answers are dropped.
  useEffect(() => {
    if (picked || q.trim().length < 2) { setResults(null); return }
    let live = true
    const id = setTimeout(() => {
      opsApi.candidates(opId, q.trim())
        .then(r => { if (live) setResults(r.data) })
        .catch(() => { if (live) setResults([]) })
    }, 250)
    return () => { live = false; clearTimeout(id) }
  }, [q, opId, picked])

  const send = async () => {
    if (!picked) return
    setBusy(true)
    try {
      const { data } = await opsApi.invite(opId, { user_id: picked.user_id, role, message: message.trim() || undefined })
      onInvited(data)
      toast.success(t('ops.share.invited', { name: picked.full_name }))
      setPicked(null); setQ(''); setMessage(''); setRole('VIEWER')
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <h3 className={clsx(labelCls, 'flex items-center gap-1.5')}><UserPlus className="h-3.5 w-3.5" /> {t('ops.share.invite')}</h3>
      {!picked ? (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('ops.share.searchPlaceholder')}
            className={clsx(inputCls, 'pl-9')} aria-label={t('ops.share.searchPlaceholder')} />
          {results && (
            <ul className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-800 bg-slate-900">
              {results.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{t('ops.share.noResults')}</li>}
              {results.map(c => (
                <li key={c.user_id}>
                  <button type="button" disabled={!c.eligible}
                    onClick={() => { setPicked(c); setRole('VIEWER') }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent">
                    <Initials name={c.full_name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-slate-100">{c.full_name}</span>
                      <span className="block text-[11px] text-slate-500">
                        {c.badge_number} · {c.institution}
                        {c.reason && ` · ${t(`ops.share.reason.${c.reason}`)}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Initials name={picked.full_name} />
            <p className="flex-1 text-sm text-slate-100">
              {picked.full_name} <span className="text-xs text-slate-500">· {picked.badge_number} · {picked.institution}</span>
            </p>
            <button type="button" onClick={() => setPicked(null)} className="text-xs text-slate-400 hover:text-white">{t('ops.cancel')}</button>
          </div>
          <RolePicker value={role} onChange={setRole} editorAllowed={picked.can_edit} />
          <textarea value={message} onChange={e => setMessage(e.target.value)} rows={2} maxLength={500}
            placeholder={t('ops.share.messagePlaceholder')} className={inputCls} />
          <div className="flex justify-end">
            <button type="button" disabled={busy} onClick={() => void send()} className={primaryBtn}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t('ops.share.sendInvite')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function RolePicker({ value, onChange, editorAllowed = true }: {
  value: CollabRole; onChange(r: CollabRole): void; editorAllowed?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {(['VIEWER', 'EDITOR'] as const).map(r => {
        const disabled = r === 'EDITOR' && !editorAllowed
        return (
          <label key={r} className={clsx('flex cursor-pointer gap-2 rounded-lg border px-3 py-2 text-xs',
            value === r ? 'border-blue-500 bg-blue-950/40' : 'border-slate-700 hover:border-slate-500',
            disabled && 'cursor-not-allowed opacity-50')}>
            <input type="radio" name="collab-role" className="mt-0.5" checked={value === r} disabled={disabled}
              onChange={() => onChange(r)} />
            <span>
              <span className="block font-semibold text-slate-100">{t(`ops.share.role.${r}`)}</span>
              <span className="text-slate-400">{disabled ? t('ops.share.viewOnlyRole') : t(`ops.share.roleHelp.${r}`)}</span>
            </span>
          </label>
        )
      })}
    </div>
  )
}

// ── Share links ───────────────────────────────────────────────────────────

function LinksTab({ opId, sharing, onChange, onRevoke }: {
  opId: string; sharing: Sharing; onChange(s: Sharing): void; onRevoke(id: string): void
}) {
  const { t } = useTranslation()
  const [role, setRole] = useState<CollabRole>('VIEWER')
  const [label, setLabel] = useState('')
  const [hours, setHours] = useState<number>(24)
  const [maxUses, setMaxUses] = useState(5)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<CreatedLink | null>(null)

  const create = async () => {
    setBusy(true)
    try {
      const { data } = await opsApi.createLink(opId, { role, label: label.trim() || undefined, expires_in_hours: hours, max_uses: maxUses })
      setCreated(data)
      onChange({ ...sharing, links: [data.link, ...sharing.links] })
      setLabel('')
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric')))
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    const url = `${window.location.origin}/operations/join/${created.token}`
    return (
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-emerald-300"><Check className="h-4 w-4" />{t('ops.link.created')}</p>
        <p className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">{t('ops.link.onceWarning')}</p>
        <CopyField label={t('ops.link.url')} value={url} icon={Link2} />
        <CopyField label={t('ops.link.key')} value={created.key} icon={KeyRound} mono />
        <p className="text-xs text-slate-400">{t('ops.link.intro')}</p>
        <div className="flex justify-end">
          <button type="button" onClick={() => setCreated(null)} className={primaryBtn}>{t('ops.link.done')}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
        <p className="text-xs text-slate-400">{t('ops.link.intro')}</p>
        <div>
          <span className={labelCls}>{t('ops.link.role')}</span>
          <RolePicker value={role} onChange={setRole} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="sm:col-span-3">
            <span className={labelCls}>{t('ops.link.label')}</span>
            <input value={label} onChange={e => setLabel(e.target.value)} maxLength={80} className={inputCls}
              placeholder={t('ops.link.labelPlaceholder')} />
          </label>
          <label className="sm:col-span-2">
            <span className={labelCls}>{t('ops.link.expires')}</span>
            <select value={hours} onChange={e => setHours(Number(e.target.value))} className={inputCls}>
              {EXPIRY_HOURS.map(h => <option key={h} value={h}>{t(`ops.link.exp.${h}`)}</option>)}
            </select>
          </label>
          <label>
            <span className={labelCls}>{t('ops.link.maxUses')}</span>
            <input type="number" min={1} max={100} value={maxUses}
              onChange={e => setMaxUses(Math.min(100, Math.max(1, Number(e.target.value) || 1)))} className={inputCls} />
          </label>
        </div>
        <div className="flex justify-end">
          <button type="button" disabled={busy} onClick={() => void create()} className={clsx(primaryBtn, 'flex items-center gap-1.5')}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} {t('ops.link.create')}
          </button>
        </div>
      </section>

      <section>
        <h3 className={labelCls}>{t('ops.link.active')}</h3>
        {sharing.links.length === 0 ? (
          <p className="text-sm text-slate-500">{t('ops.link.none')}</p>
        ) : (
          <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800">
            {sharing.links.map(l => {
              const locked = l.locked_until && new Date(l.locked_until) > new Date()
              return (
                <li key={l.id} className="flex items-center gap-2 px-3 py-2">
                  <Link2 className="h-4 w-4 shrink-0 text-slate-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-200">
                      {l.label || t(`ops.share.role.${l.role}`)}
                      {l.label && <span className="text-xs text-slate-500"> · {t(`ops.share.role.${l.role}`)}</span>}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {t('ops.link.uses', { used: l.use_count, max: l.max_uses })}
                      {' · '}{t('ops.share.expires', { when: formatDistanceToNow(new Date(l.expires_at), { addSuffix: true }) })}
                      {' · '}{l.created_by_name}
                      {locked && <span className="text-amber-400"> · {t('ops.link.locked')}</span>}
                    </p>
                  </div>
                  <button type="button" onClick={() => onRevoke(l.id)} className="text-xs text-slate-400 hover:text-red-300">
                    {t('ops.link.revoke')}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function CopyField({ label, value, icon: Icon, mono = false }: {
  label: string; value: string; icon: typeof Link2; mono?: boolean
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard blocked: the field stays selectable */ }
  }
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Icon className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input readOnly value={value} onFocus={e => e.target.select()}
            className={clsx(inputCls, 'pl-9', mono && 'font-mono text-base tracking-widest')} />
        </div>
        <button type="button" onClick={() => void copy()} className={clsx(ghostBtn, 'flex items-center gap-1.5')}>
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
          {copied ? t('ops.link.copied') : t('ops.link.copy')}
        </button>
      </div>
    </div>
  )
}

/** A round badge with someone's initials; used in the share panel and the live strip. */
export function Initials({ name, muted = false, color }: { name: string; muted?: boolean; color?: string }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('')
  return (
    <span title={name}
      className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold',
        muted ? 'bg-slate-800 text-slate-400' : 'text-white', !color && !muted && 'bg-blue-700')}
      style={color && !muted ? { background: color } : undefined}>
      {letters || '?'}
    </span>
  )
}

/** A stable colour per person, so their cursor and badge match. */
export function peerColor(id: string): string {
  const palette = ['#f97316', '#22c55e', '#a855f7', '#06b6d4', '#ec4899', '#eab308', '#14b8a6', '#f43f5e']
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return palette[Math.abs(h) % palette.length]
}
