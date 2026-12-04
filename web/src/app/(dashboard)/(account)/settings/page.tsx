'use client'

/**
 * Settings — the preferences a user genuinely controls.
 *
 * Language, appearance, and their own password. The page reports whether the
 * appearance choice is stored on the server or only on this device:
 * `user_preferences_migration.sql` may not be applied, in which case the API
 * returns `persisted: false` and the theme lives in localStorage. Saying so is
 * the difference between "my settings did not follow me to another machine"
 * being a bug report and being expected.
 *
 * The password section is first, and it is the reason this page has a purpose
 * on day one: every account is opened with a shared temporary password that is
 * e-mailed to its holder, and the welcome letter sends them <strong>here</strong>
 * to replace it. If this section is hard to find, that instruction fails and the
 * temporary password stays in use.
 */

import { useEffect, useState } from 'react'
import { Globe, KeyRound, Monitor, Moon, Palette, Sun } from 'lucide-react'
import clsx from 'clsx'
import { authApi, preferencesApi } from '@/lib/api'
import { useTheme } from '@/components/shared/ThemeProvider'
import { useTranslation } from '@/components/shared/I18nProvider'
import { LanguageSwitcher } from '@/components/shared/LanguageSwitcher'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { errorMessage, notifySuccess } from '@/lib/notify'

const OPTIONS = [
  { value: 'light',  label: 'Light',  icon: Sun,     hint: 'Bright surfaces, dark text' },
  { value: 'dark',   label: 'Dark',   icon: Moon,    hint: 'The operations-room default' },
  { value: 'system', label: 'System', icon: Monitor, hint: 'Follow this device' },
] as const

const INPUT =
  'w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 '
  + 'outline-none placeholder:text-slate-600 focus:border-brand-500'

export default function SettingsPage() {
  // `choice` is what the user picked ('system' stays 'system'); `theme` is what
  // that resolved to. The active state must follow the choice, or selecting
  // System would light up Light or Dark instead.
  const { choice, setTheme } = useTheme()
  const { t } = useTranslation()
  const [persisted, setPersisted] = useState<boolean | null>(null)

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  // One slot, two tones. A failed attempt and a successful one are never both
  // true, and keeping them in separate state let a stale error sit under a
  // success message.
  const [pwdMsg, setPwdMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const canSubmit = current.length > 0 && next.length >= 8 && repeat.length > 0

  const changePassword = async () => {
    setPwdMsg(null)
    // Checked here as well as on the server, because these two produce a better
    // message locally than a 400 can: the server never sees `repeat` at all.
    if (next.length < 8) {
      setPwdMsg({ tone: 'error', text: t('settings.passwordTooShort') })
      return
    }
    if (next !== repeat) {
      setPwdMsg({ tone: 'error', text: t('settings.passwordMismatch') })
      return
    }
    try {
      await authApi.changePassword(current, next)
      setCurrent(''); setNext(''); setRepeat('')
      setPwdMsg({ tone: 'ok', text: t('settings.passwordChanged') })
      notifySuccess(t('settings.passwordChanged'))
    } catch (e) {
      // The server's own words: "your current password is not correct", "that is
      // the temporary password every new account is issued with". A generic
      // failure here would leave the user guessing which rule they broke.
      setPwdMsg({ tone: 'error', text: errorMessage(e, t('settings.passwordSubmit')) })
    }
  }

  useEffect(() => {
    let cancelled = false
    preferencesApi.get()
      .then(res => { if (!cancelled) setPersisted(res.data.persisted) })
      // A failed lookup means we do not know where the preference lives; it
      // must not be reported as "synced".
      .catch(() => { if (!cancelled) setPersisted(null) })
    return () => { cancelled = true }
  }, [])

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="text-xl font-bold text-white">{t('settings.title')}</h1>
        <p className="text-sm text-slate-400">{t('settings.subtitle')}</p>
      </header>

      {/* First on the page, deliberately — see the file comment. */}
      <section className="rounded-lg border border-slate-800 bg-slate-900 p-4">
        <div className="mb-1 flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-white">{t('settings.password')}</h2>
        </div>
        <p className="mb-4 text-xs leading-snug text-slate-500">{t('settings.passwordHint')}</p>

        <div className="grid max-w-md gap-3">
          <label className="grid gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t('settings.currentPassword')}
            </span>
            <input type="password" className={INPUT} value={current} autoComplete="current-password"
                   onChange={e => setCurrent(e.target.value)} />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t('settings.newPassword')}
            </span>
            <input type="password" className={INPUT} value={next} autoComplete="new-password"
                   onChange={e => setNext(e.target.value)} />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t('settings.confirmPassword')}
            </span>
            <input type="password" className={INPUT} value={repeat} autoComplete="new-password"
                   onChange={e => setRepeat(e.target.value)} />
          </label>
          <p className="text-xs text-slate-500">{t('settings.passwordRule')}</p>

          {pwdMsg && (
            <p className={clsx('rounded-md border px-3 py-2 text-xs leading-snug',
              pwdMsg.tone === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-300')}>
              {pwdMsg.text}
            </p>
          )}

          <div>
            {/* AsyncButton derives its own spinner from the returned promise —
                it must be returned, not voided, or the button never spins. */}
            <AsyncButton
              busyLabel={t('settings.passwordWorking')}
              disabled={!canSubmit}
              onClick={() => changePassword()}
              className={clsx(
                'rounded-md px-4 py-2 text-sm font-semibold text-white transition',
                canSubmit ? 'bg-brand-600 hover:bg-brand-700' : 'cursor-not-allowed bg-slate-700 opacity-60')}
            >
              {t('settings.passwordSubmit')}
            </AsyncButton>
          </div>

          <p className="text-xs text-slate-500">{t('settings.passwordNotified')}</p>
        </div>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-900 p-4">
        <div className="mb-1 flex items-center gap-2">
          <Globe className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-white">{t('settings.language')}</h2>
        </div>
        <p className="mb-3 text-xs leading-snug text-slate-500">{t('settings.languageHint')}</p>
        {/* The same control as the header, in its block layout — one component,
            so the two can never behave differently. */}
        <div className="max-w-sm">
          <LanguageSwitcher variant="block" />
        </div>
        <p className="mt-3 text-xs text-slate-500">{t('settings.languageSaved')}</p>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-900 p-4">
        <div className="mb-4 flex items-center gap-2">
          <Palette className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-white">{t('settings.appearance')}</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {OPTIONS.map(opt => {
            const active = choice === opt.value
            return (
              <button
                key={opt.value}
                onClick={() => setTheme(opt.value)}
                aria-pressed={active}
                className={clsx(
                  'flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition',
                  active
                    ? 'border-brand-500 bg-slate-800'
                    : 'border-slate-800 bg-slate-950 hover:border-slate-700 hover:bg-slate-800/60',
                )}
              >
                <span className="flex items-center gap-2">
                  {/* `text-white` and not a brand step: the brand scale is a
                      fixed accent defined only at 50/100/500/600/700/900, and
                      its 500 (#00438B) is too dark to read on the selected
                      card's surface in dark mode. `white` is tokenised, so it
                      resolves to dark ink in light mode — correct in both. */}
                  <opt.icon className={clsx('h-4 w-4', active ? 'text-white' : 'text-slate-500')} />
                  <span className={clsx('text-sm font-medium', active ? 'text-white' : 'text-slate-300')}>
                    {opt.label}
                  </span>
                </span>
                <span className="text-[13px] text-slate-500">{opt.hint}</span>
              </button>
            )
          })}
        </div>

        <p className="mt-4 text-xs text-slate-500">
          {persisted === true
            ? 'Saved to your account — this choice follows you to any device you sign in from.'
            : persisted === false
              ? 'Saved on this device only. Server-side preference storage is not enabled yet, so this choice will not follow you to another machine.'
              : 'Saved on this device. Could not reach the preference service to confirm whether it also synced to your account.'}
        </p>
      </section>
    </div>
  )
}
