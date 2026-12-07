'use client'
// ---------------------------------------------------------------------------
// Join an operation plan from a share link.
//
// The page says nothing about the plan, not even its name, until the access key
// is accepted: the link alone is not meant to reveal anything. The layout has
// already made sure the visitor is signed in and may read operation plans.
// ---------------------------------------------------------------------------
import { useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { apiErrorMessage } from '@/lib/api'
import { opsApi } from '@/lib/ops/api'
import { clearReturnTo } from '@/lib/returnTo'
import { inputCls, primaryBtn } from '@/components/ops/dialogs'

export default function JoinOperationPage() {
  const { t } = useTranslation()
  const router = useRouter()
  const { token } = useParams<{ token: string }>()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  // We made it here signed in; the remembered link has done its job.
  useEffect(() => { clearReturnTo(); inputRef.current?.focus() }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!key.trim()) return
    setBusy(true)
    setError('')
    try {
      const { data } = await opsApi.join(token, key)
      toast.success(t('ops.join.joined'))
      router.replace(`/operations/${data.operation_id}`)
    } catch (err) {
      setError(apiErrorMessage(err, t('ops.saveFailedGeneric')))
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto mt-10 max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-950 text-blue-300">
          <KeyRound className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-base font-bold text-white">{t('ops.join.title')}</h1>
          <p className="text-xs text-slate-400">{t('ops.join.intro')}</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-400">{t('ops.join.key')}</span>
          <input
            ref={inputRef}
            value={key}
            onChange={e => setKey(e.target.value.toUpperCase())}
            autoComplete="off"
            spellCheck={false}
            maxLength={20}
            placeholder="XXXX-XXXX-XXXX"
            className={`${inputCls} font-mono text-lg tracking-widest`}
          />
        </label>
        {error && <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">{error}</p>}
        <button type="submit" disabled={busy || !key.trim()} className={`${primaryBtn} flex w-full items-center justify-center gap-2`}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? t('ops.join.joining') : t('ops.join.submit')}
        </button>
      </form>

      <p className="mt-4 flex gap-2 text-[11px] text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" /> {t('ops.join.security')}
      </p>
      <Link href="/operations" className="mt-3 inline-block text-xs text-blue-400 hover:underline">{t('ops.back')}</Link>
    </div>
  )
}
