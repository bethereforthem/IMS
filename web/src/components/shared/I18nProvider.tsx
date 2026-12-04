'use client'

import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
} from 'react'
import { useAuth } from '@/hooks/useAuth'
import {
  translate, readStoredLocale, writeStoredLocale, userIdFromCookie,
  DEFAULT_LOCALE, HTML_LANG, INTL_LOCALE, isLocale,
  type Locale, type TranslationKey, type TranslateValues,
} from '@/lib/i18n'

// ---------------------------------------------------------------------------
// Language for the whole application.
//
// Deliberately shaped like ThemeProvider, because it solves the same problem in
// the same place: a per-account preference that must be applied before first
// paint, must not leak between accounts on a shared device, and must survive a
// reload. Reusing that shape means there is one thing to understand, not two.
//
// `ready` exists for the same reason it does there: the server renders in the
// default language, and the client reconciles storage on mount. Components that
// must not flash the wrong language can wait on it.
// ---------------------------------------------------------------------------

interface I18nState {
  locale: Locale
  setLocale: (locale: Locale) => void
  /** Translate a key. The primary API — `const { t } = useTranslation()`. */
  t: (key: TranslationKey, values?: TranslateValues) => string
  /** BCP 47 tag for Intl.DateTimeFormat / NumberFormat. */
  intlLocale: string
  /** False until storage has been reconciled on the client. */
  ready: boolean
}

const I18nContext = createContext<I18nState>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: (key, values) => translate(DEFAULT_LOCALE, key, values),
  intlLocale: INTL_LOCALE[DEFAULT_LOCALE],
  ready: false,
})

/**
 * The hook every component uses.
 *
 * Named `useTranslation` to match the convention any React developer already
 * knows from i18next, so the authoring experience is the familiar one even
 * though the implementation is local.
 */
export function useTranslation() {
  return useContext(I18nContext)
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE)
  const [ready, setReady] = useState(false)

  // Identity comes from the cookie rather than `user`, so the correct language
  // is in place on the very first client render instead of one render after
  // useAuth resolves. `user` below then re-reconciles if the account changes.
  useEffect(() => {
    const uid = userIdFromCookie(document.cookie)
    setLocaleState(readStoredLocale(uid))
    setReady(true)
  }, [])

  // Signing in as someone else must load THEIR language, not keep the previous
  // operator's. Same rule the theme system follows.
  useEffect(() => {
    if (!ready) return
    setLocaleState(readStoredLocale(user?.id ?? userIdFromCookie(document.cookie)))
  }, [user?.id, ready])

  // `<html lang>` drives screen-reader pronunciation and the browser's own
  // translate prompt, so it has to track the choice, not just the boot script.
  useEffect(() => {
    document.documentElement.setAttribute('lang', HTML_LANG[locale])
  }, [locale])

  // Another tab changing the language should not leave this one stale.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !e.key.startsWith('ims.lang')) return
      if (isLocale(e.newValue)) setLocaleState(e.newValue)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
    writeStoredLocale(user?.id ?? userIdFromCookie(document.cookie), next)
  }, [user?.id])

  const value = useMemo<I18nState>(() => ({
    locale,
    setLocale,
    t: (key, values) => translate(locale, key, values),
    intlLocale: INTL_LOCALE[locale],
    ready,
  }), [locale, setLocale, ready])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
