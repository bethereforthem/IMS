'use client'
import {
  createContext, useContext, useCallback, useEffect, useMemo, useRef, useState,
} from 'react'
import { useAuth } from '@/hooks/useAuth'
import { preferencesApi } from '@/lib/api'
import {
  applyTheme, readStoredChoice, writeStoredChoice, resolveTheme,
  systemPrefersDark, isThemeChoice, DEFAULT_CHOICE,
  userThemeKey, DEVICE_THEME_KEY, userIdFromCookie,
  type ThemeChoice, type ResolvedTheme,
} from '@/lib/theme'

interface ThemeState {
  /** What the user picked — may be 'system'. */
  choice: ThemeChoice
  /** What is actually on screen. */
  theme: ResolvedTheme
  setTheme: (choice: ThemeChoice) => void
  /** Cycles light → dark → system. */
  cycleTheme: () => void
  /** False until the client has reconciled storage, so SSR markup can stay neutral. */
  ready: boolean
}

const ThemeContext = createContext<ThemeState>({
  choice: DEFAULT_CHOICE,
  theme: 'dark',
  setTheme: () => {},
  cycleTheme: () => {},
  ready: false,
})

export function useTheme() {
  return useContext(ThemeContext)
}

/**
 * Cross-fade the document for the duration of a theme switch.
 *
 * Without this every element re-paints on its own, which on a dense dashboard
 * reads as the page tearing. The class is removed again so the transition never
 * applies to ordinary hover/focus work.
 */
function withTransition(fn: () => void) {
  const root = document.documentElement
  root.classList.add('theme-transition')
  fn()
  window.setTimeout(() => root.classList.remove('theme-transition'), 220)
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()

  /**
   * Identity is read from the access-token cookie rather than from `user`,
   * for two reasons: the boot script reads the very same cookie, so the two
   * can never disagree about whose preference to load; and the JWT's id claim
   * is `user_id`, which the client-side AuthUser type does not model.
   * `user` is still the trigger — it is what changes on sign-in and sign-out.
   *
   * Derived inside the load effect rather than in its own effect, so the id and
   * the preference are established in one pass. Two passes would resolve the
   * device theme first and the account's a tick later — the exact flicker this
   * component exists to prevent.
   */
  const [userId, setUserId] = useState<string | null>(null)

  const [choice, setChoiceState] = useState<ThemeChoice>(DEFAULT_CHOICE)
  const [theme, setResolved] = useState<ResolvedTheme>('dark')
  const [ready, setReady] = useState(false)

  /** Identity whose preference is currently loaded, so account switches re-read. */
  const loadedFor = useRef<string | null | undefined>(undefined)

  const commit = useCallback((next: ThemeChoice, animate: boolean) => {
    const resolved = resolveTheme(next, systemPrefersDark())
    const apply = () => applyTheme(resolved)
    if (animate) withTransition(apply)
    else apply()
    setChoiceState(next)
    setResolved(resolved)
  }, [])

  // ── Load the right preference, and reload it whenever the account changes ──
  //
  // The blocking script in <head> has already painted the correct theme for
  // this user, so on a normal page load this pass confirms rather than changes
  // it. It does real work after a sign-in, when the identity on the page goes
  // from null to a user id.
  useEffect(() => {
    if (loading) return

    const uid = user ? userIdFromCookie(document.cookie) : null
    if (loadedFor.current === uid) return
    const isSwitch = loadedFor.current !== undefined
    loadedFor.current = uid
    setUserId(uid)

    const local = readStoredChoice(uid)
    commit(local, isSwitch)
    setReady(true)

    if (!uid) return
    const userId = uid

    // The account's stored preference, so a user who set dark on their desk
    // machine gets dark on a machine they have never signed into. Local wins on
    // a fresh device only when the server has nothing recorded.
    let cancelled = false
    preferencesApi.get()
      .then(({ data }) => {
        if (cancelled || !isThemeChoice(data?.theme)) return
        if (data.theme === local) return
        writeStoredChoice(userId, data.theme)
        commit(data.theme, true)
      })
      .catch(() => { /* offline or migration not applied — localStorage stands */ })

    return () => { cancelled = true }
  }, [user, loading, commit])

  // ── Follow the OS while the choice is 'system' ────────────────────────────
  useEffect(() => {
    if (choice !== 'system' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => commit('system', true)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [choice, commit])

  // ── Keep other tabs of the same account in step ───────────────────────────
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !isThemeChoice(e.newValue)) return
      const mine = userId ? userThemeKey(userId) : DEVICE_THEME_KEY
      if (e.key !== mine) return
      commit(e.newValue, true)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [userId, commit])

  const setTheme = useCallback((next: ThemeChoice) => {
    writeStoredChoice(userId, next)
    commit(next, true)
    // Fire-and-forget: the theme is already applied and already durable in
    // localStorage, so a failed write here costs cross-device sync and nothing
    // the operator can see.
    if (userId) preferencesApi.update({ theme: next }).catch(() => {})
  }, [userId, commit])

  const cycleTheme = useCallback(() => {
    const order: ThemeChoice[] = ['light', 'dark', 'system']
    setTheme(order[(order.indexOf(choice) + 1) % order.length])
  }, [choice, setTheme])

  const value = useMemo(
    () => ({ choice, theme, setTheme, cycleTheme, ready }),
    [choice, theme, setTheme, cycleTheme, ready]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
