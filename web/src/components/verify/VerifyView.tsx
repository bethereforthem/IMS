'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ShieldCheck, ShieldAlert, ShieldX, Loader2, Search } from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { PublicShell } from '@/components/landing/PublicShell'
import { PANEL_CLASS, EYEBROW_CLASS } from '@/components/landing/primitives'
import type { TranslationKey } from '@/lib/i18n'

// ---------------------------------------------------------------------------
// What the QR code on an exported PDF opens.
//
// Public on purpose: the person holding the paper — a court clerk, a partner
// agency — has no account. The backend answers only with what identifies the
// document (type, reference, issuer, time, fingerprint) and never its content,
// so nothing classified can be read through this page.
// ---------------------------------------------------------------------------

interface Verification {
  valid: boolean
  status: 'AUTHENTIC' | 'REVOKED'
  code: string
  doc_type: 'INVESTIGATION_REPORT' | 'INTEL_REPORT' | 'CUSTODY_RECORD'
  reference: string | null
  classification: string | null
  fingerprint: string
  issued_at: string
  issued_by_name: string | null
  issued_by_badge: string | null
  institution: string | null
  revoked_at: string | null
  revoked_reason: string | null
  scan_count: number
}

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'found'; v: Verification }
  | { kind: 'missing' }
  | { kind: 'error' }

const groupFp = (fp: string) => fp.replace(/(.{4})(?=.)/g, '$1 ')

export function VerifyView({ code }: { code?: string }) {
  const { t } = useTranslation()
  const router = useRouter()
  const [input, setInput] = useState(code ?? '')
  const [state, setState] = useState<State>(code ? { kind: 'loading' } : { kind: 'idle' })

  useEffect(() => {
    if (!code) return
    let live = true
    setState({ kind: 'loading' })
    fetch(`/api/v1/public/verify/${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then(async r => {
        if (!live) return
        if (r.status === 404) return setState({ kind: 'missing' })
        if (!r.ok) return setState({ kind: 'error' })
        setState({ kind: 'found', v: await r.json() })
      })
      .catch(() => live && setState({ kind: 'error' }))
    return () => { live = false }
  }, [code])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const c = input.trim().toUpperCase().replace(/\s+/g, '')
    if (c) router.push(`/verify/${encodeURIComponent(c)}`)
  }

  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-2xl px-4 py-12 sm:py-16">
        <p className={EYEBROW_CLASS}>{t('verify.eyebrow')}</p>
        <h1 className="mt-2 text-2xl font-bold text-white sm:text-3xl">{t('verify.title')}</h1>
        <p className="mt-3 text-sm text-slate-300">{t('verify.intro')}</p>

        {state.kind === 'loading' && (
          <div className={`${PANEL_CLASS} mt-8 flex items-center gap-3 rounded-xl p-6 text-slate-200`}>
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            {t('verify.checking')}
          </div>
        )}

        {state.kind === 'found' && <Result v={state.v} />}

        {state.kind === 'missing' && (
          <div className="mt-8 rounded-xl border border-red-500/50 bg-red-950/60 p-6">
            <div className="flex items-center gap-3 text-red-300">
              <ShieldX className="h-7 w-7" aria-hidden />
              <h2 className="text-xl font-bold">{t('verify.notFound')}</h2>
            </div>
            <p className="mt-3 text-sm text-red-100">{t('verify.notFoundBody')}</p>
            <p className="mt-2 font-mono text-xs text-red-200/80">{code}</p>
          </div>
        )}

        {state.kind === 'error' && (
          <div className="mt-8 rounded-xl border border-amber-500/50 bg-amber-950/60 p-6 text-sm text-amber-100">
            {t('verify.unavailable')}
          </div>
        )}

        <form onSubmit={submit} className={`${PANEL_CLASS} mt-8 rounded-xl p-5`}>
          <label htmlFor="verify-code" className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {state.kind === 'idle' ? t('verify.codeLabel') : t('verify.another')}
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="verify-code"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder={t('verify.codePlaceholder')}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-900/80 px-3 py-2 font-mono text-sm uppercase text-white placeholder:normal-case placeholder:text-slate-500 focus:border-green-500 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-500"
            >
              <Search className="h-4 w-4" aria-hidden />
              {t('verify.check')}
            </button>
          </div>
        </form>

        <p className="mt-6 text-xs text-slate-400">{t('verify.privacy')}</p>
      </div>
    </PublicShell>
  )
}

function Result({ v }: { v: Verification }) {
  const { t } = useTranslation()
  const ok = v.valid
  const fmt = (s: string | null) => (s ? new Date(s).toLocaleString() : '—')
  const rows: [TranslationKey, string][] = [
    ['verify.field.type', t(`verify.type.${v.doc_type}` as TranslationKey)],
    ['verify.field.reference', v.reference ?? '—'],
    ['verify.field.classification', v.classification?.replace(/_/g, ' ') ?? '—'],
    ['verify.field.issuedBy', [v.issued_by_name, v.issued_by_badge && `(${v.issued_by_badge})`].filter(Boolean).join(' ') || '—'],
    ['verify.field.institution', v.institution ?? '—'],
    ['verify.field.issuedAt', fmt(v.issued_at)],
    ['verify.field.scans', String(v.scan_count)],
  ]

  return (
    <div
      className={
        'mt-8 overflow-hidden rounded-xl border ' +
        (ok ? 'border-green-500/60 bg-green-950/60' : 'border-red-500/60 bg-red-950/60')
      }
    >
      <div className={'flex items-center gap-3 px-6 py-5 ' + (ok ? 'bg-green-600/20 text-green-300' : 'bg-red-600/20 text-red-300')}>
        {ok ? <ShieldCheck className="h-8 w-8" aria-hidden /> : <ShieldAlert className="h-8 w-8" aria-hidden />}
        <div>
          <h2 className="text-xl font-bold">{ok ? t('verify.authentic') : t('verify.revoked')}</h2>
          <p className="font-mono text-xs opacity-80">{v.code}</p>
        </div>
      </div>
      <div className="px-6 py-5">
        <p className="text-sm text-slate-100">{ok ? t('verify.authenticBody') : t('verify.revokedBody')}</p>
        {!ok && v.revoked_reason && (
          <p className="mt-2 text-sm text-red-200">{t('verify.revokedReason', { reason: v.revoked_reason })}</p>
        )}

        <div className="mt-5 rounded-lg border border-slate-600/60 bg-slate-950/70 p-4 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">{t('verify.field.fingerprint')}</p>
          <p className="mt-1 font-mono text-2xl font-bold tracking-widest text-white">{groupFp(v.fingerprint)}</p>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          {rows.map(([k, val]) => (
            <div key={k}>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t(k)}</dt>
              <dd className="text-sm text-slate-100">{val}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
