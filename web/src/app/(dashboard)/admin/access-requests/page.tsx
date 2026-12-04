'use client'
/**
 * Access requests — the queue behind the sign-in screen's "Forgotten your password?".
 *
 * THE WHOLE SCREEN IS UNTRUSTED INPUT. Every name, institution, badge, address and
 * phone number here was typed by somebody the system could not identify, from a form
 * that anyone on the internet can reach. The layout is built around that one fact:
 * what the requester claimed and what the server established are drawn as two
 * separate blocks, in different weights, so an administrator skimming at speed
 * cannot mistake the first for the second.
 *
 * NOTHING ON THIS PAGE RESETS A PASSWORD. "Mark handled" records that a human dealt
 * with the person; the credential is reset from User Management, which is a separate
 * screen and a separately audited act. Keeping them apart is what lets "I rang the
 * number and it was not them" be recorded as what it is instead of being filed as a
 * success — and stops this queue from ever implying a credential change that never
 * happened. The notice beside the buttons says so, because the two live close enough
 * together to be confused once.
 *
 * The three risk banners are the point of the screen. `badge_on_record` and
 * `email_matches_file` are the only two things on the row the requester could
 * neither fabricate nor observe, so they are what an administrator should decide on:
 * a real badge quoted alongside an address that is not the one on file is what an
 * account takeover attempt looks like, and it must not read as routine.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  KeyRound, ShieldAlert, ShieldCheck, ShieldX, Loader2, RefreshCw,
  Phone, Mail, Building2, UserRound, Clock, ExternalLink, Check, X,
} from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import { adminPortalApi, apiErrorMessage, type PasswordResetRequestRow } from '@/lib/api'
import { useTranslation } from '@/components/shared/I18nProvider'
import { notifySuccess, notifyError } from '@/lib/notify'
import { AsyncButton } from '@/components/shared/AsyncButton'

const STATUS_CLS: Record<string, string> = {
  PENDING:   'bg-amber-950 text-amber-400',
  HANDLED:   'bg-emerald-950 text-emerald-400',
  DISMISSED: 'bg-slate-800 text-slate-400',
}

function when(iso: string): string {
  try {
    return format(new Date(iso), 'd MMM yyyy HH:mm')
  } catch {
    return iso
  }
}

export default function AccessRequestsPage() {
  const { t } = useTranslation()

  const [rows, setRows] = useState<PasswordResetRequestRow[]>([])
  const [pending, setPending] = useState(0)
  const [includeReviewed, setIncludeReviewed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const r = await adminPortalApi.listPasswordResetRequests(includeReviewed)
      setRows(r.data.requests ?? [])
      setPending(r.data.pending ?? 0)
    } catch (e) {
      setError(apiErrorMessage(e, t('accessRequests.loadFailed')))
    } finally {
      setLoading(false)
    }
  }, [includeReviewed, t])

  useEffect(() => { void load() }, [load])

  const review = async (row: PasswordResetRequestRow, status: 'HANDLED' | 'DISMISSED') => {
    try {
      await adminPortalApi.reviewPasswordResetRequest(row.id, status, notes[row.id])
      notifySuccess(t(status === 'HANDLED'
        ? 'accessRequests.handledToast'
        : 'accessRequests.dismissedToast'))
      setNotes(n => { const next = { ...n }; delete next[row.id]; return next })
      await load()
    } catch (e) {
      notifyError(apiErrorMessage(e, t('accessRequests.reviewFailed')))
    }
  }

  return (
    <div className="space-y-5">

      {/* ── Header ── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-white">
            <KeyRound className="h-5 w-5 text-green-500" aria-hidden />
            {t('accessRequests.title')}
          </h1>
          <p className="mt-1 text-sm text-slate-400">{t('accessRequests.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2">
          {pending > 0 && (
            <span className="rounded-full bg-amber-950 px-3 py-1 text-xs font-bold text-amber-400">
              {t('accessRequests.pendingCount', { count: pending })}
            </span>
          )}
          <button
            type="button"
            onClick={() => setIncludeReviewed(v => !v)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            {t(includeReviewed ? 'accessRequests.hideReviewed' : 'accessRequests.showReviewed')}
          </button>
          <AsyncButton
            onClick={() => load()}
            busyLabel={t('accessRequests.loading')}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {t('accessRequests.refresh')}
          </AsyncButton>
        </div>
      </div>

      {/* ── The standing warning ──
          Above the data, not below it, and it does not scroll away with a row.
          An administrator who forgets once that this is all self-reported is the
          failure the whole mechanism exists to prevent. */}
      <p className="flex gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-300">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{t('accessRequests.trustWarning')}</span>
      </p>

      {error && (
        <p className="rounded-lg border border-red-500/40 bg-red-950/25 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
          <span className="text-sm">{t('accessRequests.loading')}</span>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-slate-900 py-16 text-center">
          <p className="text-sm font-semibold text-slate-300">{t('accessRequests.empty')}</p>
          <p className="mt-1 text-xs text-slate-500">{t('accessRequests.emptyHint')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {rows.map(row => (
            <RequestCard
              key={row.id}
              row={row}
              note={notes[row.id] ?? ''}
              onNote={v => setNotes(n => ({ ...n, [row.id]: v }))}
              onReview={status => review(row, status)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function RequestCard({ row, note, onNote, onReview }: {
  row: PasswordResetRequestRow
  note: string
  onNote: (value: string) => void
  onReview: (status: 'HANDLED' | 'DISMISSED') => Promise<void>
}) {
  const { t } = useTranslation()

  // The verdict, chosen from the two server findings and nothing else. Ordered
  // worst-first so the dangerous case cannot be reached by falling through.
  const risk = !row.badge_on_record ? 'no-badge'
    : !row.email_matches_file ? 'mismatch'
    : 'ok'

  const RISK = {
    'no-badge': {
      cls: 'border-red-500/40 bg-red-950/25 text-red-300',
      Icon: ShieldX,
      text: t('accessRequests.riskNoBadge'),
    },
    'mismatch': {
      cls: 'border-red-500/40 bg-red-950/25 text-red-300',
      Icon: ShieldAlert,
      text: t('accessRequests.riskEmailMismatch'),
    },
    'ok': {
      cls: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      Icon: ShieldCheck,
      text: t('accessRequests.riskOk'),
    },
  }[risk]

  const isPending = row.status === 'PENDING'

  return (
    <div className={clsx(
      'rounded-lg border bg-slate-900',
      risk === 'ok' ? 'border-slate-800' : 'border-red-900/50',
    )}>

      {/* Row header — status, badge claimed, when */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className={clsx('rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide',
            STATUS_CLS[row.status] ?? STATUS_CLS.DISMISSED)}>
            {t(row.status === 'PENDING' ? 'accessRequests.statusPending'
              : row.status === 'HANDLED' ? 'accessRequests.statusHandled'
              : 'accessRequests.statusDismissed')}
          </span>
          <span className="font-mono text-sm font-bold tracking-wide text-white">
            {row.badge_number}
          </span>
        </div>
        <span className="flex items-center gap-1.5 text-xs text-slate-500">
          <Clock className="h-3.5 w-3.5" aria-hidden />
          {t('accessRequests.requestedAt', { when: when(row.requested_at) })}
          {row.ip_address && ` · ${t('accessRequests.fromAddress', { ip: row.ip_address })}`}
        </span>
      </div>

      {/* The verdict, before the data it is a verdict about. */}
      <div className="px-4 pt-3">
        <p className={clsx('flex gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed', RISK.cls)}>
          <RISK.Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{RISK.text}</span>
        </p>
      </div>

      <div className="grid gap-4 px-4 py-4 md:grid-cols-2">

        {/* ── What the server found ──
            Drawn first and in the stronger weight, because it is the only part
            of this card that is evidence. */}
        <div>
          <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-green-400">
            {t('accessRequests.findings')}
          </h3>
          <ul className="space-y-1.5 text-sm">
            <li className={clsx('flex items-center gap-2',
              row.badge_on_record ? 'text-slate-200' : 'text-red-300')}>
              {row.badge_on_record
                ? <Check className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                : <X className="h-4 w-4 shrink-0 text-red-500" aria-hidden />}
              {t(row.badge_on_record
                ? 'accessRequests.badgeOnRecord'
                : 'accessRequests.badgeMissing')}
            </li>
            {row.badge_on_record && (
              <li className={clsx('flex items-center gap-2',
                row.email_matches_file ? 'text-slate-200' : 'text-red-300')}>
                {row.email_matches_file
                  ? <Check className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                  : <X className="h-4 w-4 shrink-0 text-red-500" aria-hidden />}
                {t(row.email_matches_file
                  ? 'accessRequests.emailMatches'
                  : 'accessRequests.emailMismatch')}
              </li>
            )}
            {row.account_name && (
              <li className="text-slate-400">
                {t('accessRequests.accountName', { name: row.account_name })}
              </li>
            )}
          </ul>

          {row.matched_user_id && (
            <Link
              href={`/admin/users?focus=${row.matched_user_id}`}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-green-400 underline underline-offset-4 hover:text-green-300"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              {t('accessRequests.openAccount')}
            </Link>
          )}
        </div>

        {/* ── What they typed ──
            Muted on purpose. It is a claim, and it should not look like a record. */}
        <div>
          <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">
            {t('accessRequests.claimed')}
          </h3>
          <ul className="space-y-1.5 text-sm text-slate-400">
            <li className="flex items-start gap-2">
              <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden />
              <span className="break-words">{row.full_name}</span>
            </li>
            <li className="flex items-start gap-2">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden />
              <span className="break-words">{row.institution}</span>
            </li>
            <li className="flex items-start gap-2">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden />
              <span className="break-all">{row.email}</span>
            </li>
            {/* The number the administrator is meant to ring, so it is the one
                claimed value drawn at full strength. */}
            <li className="flex items-start gap-2 text-slate-200">
              <Phone className="mt-0.5 h-4 w-4 shrink-0 text-green-500" aria-hidden />
              <a href={`tel:${row.phone.replace(/[^\d+]/g, '')}`}
                 className="font-mono tracking-wide underline underline-offset-4 hover:text-green-300">
                {row.phone}
              </a>
            </li>
          </ul>
        </div>
      </div>

      {/* ── Disposition ── */}
      {isPending ? (
        <div className="border-t border-slate-800 px-4 py-3">
          <input
            value={note}
            onChange={e => onNote(e.target.value)}
            placeholder={t('accessRequests.notePlaceholder')}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-green-500 focus:outline-none"
          />
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <AsyncButton
              onClick={() => onReview('HANDLED')}
              busyLabel={t('accessRequests.markHandled')}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-950/60 px-3 py-1.5 text-xs font-bold text-emerald-300 transition hover:bg-emerald-900/60"
            >
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t('accessRequests.markHandled')}
            </AsyncButton>
            <AsyncButton
              onClick={() => onReview('DISMISSED')}
              busyLabel={t('accessRequests.dismiss')}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              {t('accessRequests.dismiss')}
            </AsyncButton>
            {/* Stated next to the buttons, not in a tooltip: the control that
                really does reset a credential is one screen away. */}
            <span className="text-[11px] leading-snug text-slate-500">
              {t('accessRequests.noResetNotice')}
            </span>
          </div>
        </div>
      ) : (
        <div className="border-t border-slate-800 px-4 py-2.5 text-xs text-slate-500">
          {row.reviewed_by_name && row.reviewed_at && (
            <span>{t('accessRequests.reviewedBy', {
              name: row.reviewed_by_name, when: when(row.reviewed_at),
            })}</span>
          )}
          {row.review_note && <p className="mt-1 text-slate-400">{row.review_note}</p>}
        </div>
      )}
    </div>
  )
}
