/**
 * theme.ts — the one place that decides which theme is active.
 *
 * Shared by three callers that cannot import React:
 *   1. the blocking <script> in app/layout.tsx (runs before first paint),
 *   2. ThemeProvider (runs on hydration and on every change),
 *   3. scripts/verify-theme.js (asserts the two agree).
 *
 * Keeping the resolution rules here is what stops the boot script and the
 * provider from disagreeing — a disagreement is exactly the flash of wrong
 * theme this feature exists to avoid.
 */

export type ThemeChoice = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_CHOICES: ThemeChoice[] = ['light', 'dark', 'system']

/**
 * Last theme resolved on this device, regardless of who was signed in.
 *
 * This is what the login screen and any signed-out page render with, so that
 * signing out does not throw the operator back to a different theme. It is
 * deliberately *not* the source of truth once a user is identified.
 */
export const DEVICE_THEME_KEY = 'ims.theme'

/** Per-account preference. Namespaced so two accounts on one device cannot read each other's. */
export const USER_KEY_PREFIX = 'ims.theme.u:'

export function userThemeKey(userId: string): string {
  return `${USER_KEY_PREFIX}${userId}`
}

export const AUTH_COOKIE = 'ims_access_token'

/** Fallback when nobody has expressed a preference yet. */
export const DEFAULT_CHOICE: ThemeChoice = 'dark'

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === 'light' || v === 'dark' || v === 'system'
}

/** Turn a stored choice into the class actually put on <html>. */
export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ResolvedTheme {
  if (choice === 'system') return prefersDark ? 'dark' : 'light'
  return choice
}

export function systemPrefersDark(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

// ─── Reading the signed-in user without React ────────────────────────────────

/**
 * Pull the user id straight out of the access-token cookie.
 *
 * The boot script has to know *whose* preference to load before React exists,
 * and the JWT is the only synchronously available identity on the page. The
 * payload is read, never trusted — the worst case for a forged cookie is that
 * the wrong colour scheme loads.
 */
export function userIdFromCookie(cookieString: string): string | null {
  const match = cookieString.match(new RegExp('(?:^|;\\s*)' + AUTH_COOKIE + '=([^;]*)'))
  if (!match) return null
  try {
    const payload = match[1].split('.')[1]
    if (!payload) return null
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    const claims = JSON.parse(json) as { user_id?: string; exp?: number }
    if (claims.exp && claims.exp * 1000 <= Date.now()) return null
    return claims.user_id ?? null
  } catch {
    return null
  }
}

// ─── Reading / writing the stored choice ─────────────────────────────────────

function readKey(key: string): ThemeChoice | null {
  try {
    const v = localStorage.getItem(key)
    return isThemeChoice(v) ? v : null
  } catch {
    return null // private mode / storage disabled
  }
}

/**
 * The stored choice for the current context.
 *
 * A signed-in user with no preference of their own resolves to the default
 * rather than inheriting whatever the previous account left on the device.
 */
export function readStoredChoice(userId: string | null): ThemeChoice {
  if (userId) return readKey(userThemeKey(userId)) ?? DEFAULT_CHOICE
  return readKey(DEVICE_THEME_KEY) ?? DEFAULT_CHOICE
}

export function writeStoredChoice(userId: string | null, choice: ThemeChoice): void {
  try {
    if (userId) localStorage.setItem(userThemeKey(userId), choice)
    // Mirrored to the device key so the next signed-out render (the login
    // screen straight after logout) already matches.
    localStorage.setItem(DEVICE_THEME_KEY, choice)
  } catch {
    /* storage disabled — the theme still applies for this page load */
  }
}

// ─── Applying it to the document ─────────────────────────────────────────────

export function applyTheme(resolved: ResolvedTheme): void {
  const el = document.documentElement
  el.classList.remove('light', 'dark')
  el.classList.add(resolved)
  el.style.colorScheme = resolved
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#020617' : '#f1f5f9')
}

// ─── Boot script ─────────────────────────────────────────────────────────────

/**
 * Serialised into <head> and executed synchronously, before the browser paints
 * anything. It repeats the logic above in plain ES5 rather than importing it,
 * because at this point in the document there is no module loader — and it has
 * to be inline, since even a same-origin <script src> would paint first.
 */
export const THEME_BOOT_SCRIPT = `
(function(){
  try {
    var uid = null;
    var m = document.cookie.match(/(?:^|;\\s*)${AUTH_COOKIE}=([^;]*)/);
    if (m) {
      try {
        var p = m[1].split('.')[1];
        if (p) {
          var c = JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/')));
          if (!c.exp || c.exp * 1000 > Date.now()) uid = c.user_id || null;
        }
      } catch (e) {}
    }
    var key = uid ? '${USER_KEY_PREFIX}' + uid : '${DEVICE_THEME_KEY}';
    var v = null;
    try { v = localStorage.getItem(key); } catch (e) {}
    if (v !== 'light' && v !== 'dark' && v !== 'system') v = '${DEFAULT_CHOICE}';
    var dark = v === 'system'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
      : v === 'dark';
    var t = dark ? 'dark' : 'light';
    var el = document.documentElement;
    el.classList.remove('light','dark');
    el.classList.add(t);
    el.style.colorScheme = t;
  } catch (e) {
    document.documentElement.classList.add('${DEFAULT_CHOICE === 'dark' ? 'dark' : 'light'}');
  }
})();
`.trim()
