'use client'

/**
 * The forced first-password screen.
 *
 * Reached only when the signed-in account still stands on a password an
 * administrator issued. That password is single-use on the server: it authenticated
 * the session that is reading this page and it will not authenticate another. So
 * this screen is not advice, it is the last step of enrolment — leaving without
 * finishing costs the holder an administrator reset.
 *
 * It sits in the (auth) group, beside /login and /agree, so it renders without the
 * dashboard chrome. There is nothing to navigate to from here on purpose: the only
 * two ways out are setting a password or signing out.
 */

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { KeyRound, ShieldAlert, Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { useAuth, dashboardRoute } from '@/hooks/useAuth'
import { authApi } from '@/lib/api'
import { getRefreshToken, setSessionCookies } from '@/lib/session'
import { useTranslation } from '@/components/shared/I18nProvider'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { ThemeToggle } from '@/components/shared/ThemeToggle'
import { errorMessage } from '@/lib/notify'

const INPUT =
  'w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 '
  + 'outline-none placeholder:text-slate-600 focus:border-brand-500'

export default function SetPasswordPage() {
  const { user, loading, logout } = useAuth()
  const { t } = useTranslation()
  const router = useRouter()

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  // Set once the change succeeds, and never cleared: the redirect below is a full
  // page load, and the form must not be usable in the gap before it lands.
  const [done, setDone] = useState(false)

  // Two redirects out, both of which must not fire while the auth state is still
  // hydrating — `user` is null on the first render for everyone.
  useEffect(() => {
    if (loading || done) return
    if (!user) {
      router.replace('/login')
    } else if (!user.must_change_password) {
      // Nothing to do here. Reached by typing the URL, or by coming back to a
      // tab left open from before the password was set.
      router.replace(dashboardRoute(user.role))
    }
  }, [loading, user, done, router])

  const canSubmit = current.length > 0 && next.length >= 8 && repeat.length > 0 && !done

  const submit = async () => {
    setMsg(null)
    // Both checked locally because the server sees neither: `repeat` never leaves
    // the browser, and a length rejection is worth saying before a round trip.
    if (next.length < 8) {
      setMsg({ tone: 'error', text: t('setPassword.tooShort') })
      return
    }
    if (next !== repeat) {
      setMsg({ tone: 'error', text: t('setPassword.mismatch') })
      return
    }

    try {
      await authApi.changePassword(current, next)
    } catch (e) {
      // The server's own words — "your current password is not correct", "that is
      // the temporary password every new account is issued with". Replacing them
      // with a generic failure would leave the holder guessing on the one screen
      // they cannot walk away from.
      setMsg({ tone: 'error', text: errorMessage(e, t('setPassword.submit')) })
      return
    }

    setDone(true)
    setMsg({ tone: 'ok', text: t('setPassword.done') })

    // The password is changed, but the access token in this browser was minted
    // before it and still carries must_change_password: true. Walking into the
    // dashboard on that token would bounce straight back here. Rotating the pair
    // first mints one that says false.
    const rt = getRefreshToken()
    if (rt) {
      try {
        const res = await authApi.refresh(rt)
        setSessionCookies(res.data.access_token, res.data.refresh_token)
        // Hard navigation, not router.push: useAuth reads the user out of the
        // cookie once, on mount, so the new claim only takes effect on a reload.
        window.location.href = dashboardRoute(res.data.user.role)
        return
      } catch {
        // Fall through — see below.
      }
    }
    // No usable refresh token, or the rotation failed. Signing out is the honest
    // outcome and costs nothing now: the password they just chose is their own,
    // reusable, and works at /login straight away.
    await logout()
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    )
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-md rounded-lg border border-slate-800 bg-slate-900 p-6">
        <div className="mb-1 flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-brand-500" />
          <h1 className="text-lg font-bold text-white">{t('setPassword.title')}</h1>
        </div>
        <p className="text-sm text-slate-400">{t('setPassword.subtitle')}</p>

        <p className="mt-4 text-xs leading-relaxed text-slate-400">{t('setPassword.why')}</p>

        <p className="mt-3 flex gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2
                      text-xs leading-snug text-amber-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t('setPassword.warning')}</span>
        </p>

        <div className="mt-5 grid gap-3">
          <label className="grid gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t('setPassword.currentPassword')}
            </span>
            <input type="password" className={INPUT} value={current} autoComplete="current-password"
                   disabled={done} onChange={e => setCurrent(e.target.value)} />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t('setPassword.newPassword')}
            </span>
            <input type="password" className={INPUT} value={next} autoComplete="new-password"
                   disabled={done} onChange={e => setNext(e.target.value)} />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t('setPassword.confirmPassword')}
            </span>
            <input type="password" className={INPUT} value={repeat} autoComplete="new-password"
                   disabled={done} onChange={e => setRepeat(e.target.value)} />
          </label>
          <p className="text-xs text-slate-500">{t('setPassword.rule')}</p>

          {msg && (
            <p className={clsx('rounded-md border px-3 py-2 text-xs leading-snug',
              msg.tone === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-300')}>
              {msg.text}
            </p>
          )}

          {/* AsyncButton derives its spinner from the returned promise — it must be
              returned, not voided, or the button never spins. */}
          <AsyncButton
            busyLabel={t('setPassword.working')}
            disabled={!canSubmit}
            onClick={() => submit()}
            className={clsx(
              'rounded-md px-4 py-2 text-sm font-semibold text-white transition',
              canSubmit ? 'bg-brand-600 hover:bg-brand-700' : 'cursor-not-allowed bg-slate-700 opacity-60')}
          >
            {t('setPassword.submit')}
          </AsyncButton>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
          <span className="text-xs text-slate-600">
            {t('setPassword.signedInAs', { name: user.full_name, badge: user.badge_number })}
          </span>
          <button type="button" onClick={() => { void logout() }}
                  className="text-xs text-slate-500 underline underline-offset-2 hover:text-slate-300">
            {t('setPassword.signOut')}
          </button>
        </div>
      </div>
    </div>
  )
}
