// ---------------------------------------------------------------------------
// The three languages this system speaks.
//
// English is the source language: every key is authored in `en` first, and the
// other two are typed against it, so a key cannot exist in one language and not
// the others (see dictionary.ts — the contract is enforced by the compiler, not
// by a linting pass someone can skip).
//
// Persistence deliberately mirrors lib/theme.ts, down to the key shape and the
// boot script. Two preference systems that behave differently is one more thing
// for an operator to learn, and language has the same requirement theme does:
// it must be applied before first paint, or the interface visibly changes
// language a moment after it loads.
// ---------------------------------------------------------------------------

export const LOCALES = ['en', 'rw', 'fr'] as const
export type Locale = (typeof LOCALES)[number]

/** English is primary — it is the fallback whenever a translation is absent. */
export const DEFAULT_LOCALE: Locale = 'en'

/**
 * Each language named in itself.
 *
 * A speaker looking for their language scans for the word they use for it, not
 * for its English name — so the switcher shows "Kinyarwanda" and "Français",
 * never "Rwandan" or "French".
 */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  rw: 'Kinyarwanda',
  fr: 'Français',
}

/** Short label for the header control, where there is no room for the full name. */
export const LOCALE_SHORT: Record<Locale, string> = {
  en: 'EN',
  rw: 'RW',
  fr: 'FR',
}

/**
 * The BCP 47 tag written to `<html lang>`.
 *
 * This is not cosmetic: it drives screen-reader pronunciation, spellcheck and
 * the browser's own translate prompt. `rw` is the correct ISO 639-1 code for
 * Kinyarwanda.
 */
export const HTML_LANG: Record<Locale, string> = {
  en: 'en',
  rw: 'rw',
  fr: 'fr',
}

/** Locale used for dates and numbers. */
export const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-RW',
  rw: 'rw-RW',
  fr: 'fr-RW',
}

export const DEVICE_LOCALE_KEY = 'ims.lang'
export const USER_LOCALE_PREFIX = 'ims.lang.u:'
export const AUTH_COOKIE = 'ims_access_token'

export function userLocaleKey(userId: string): string {
  return `${USER_LOCALE_PREFIX}${userId}`
}

export function isLocale(v: unknown): v is Locale {
  return typeof v === 'string' && (LOCALES as readonly string[]).includes(v)
}

/**
 * Whose preference to load, read from the access token already in the cookie.
 *
 * The payload is read, never trusted — the worst case for a forged cookie is
 * that the interface loads in the wrong language. Same reasoning as the theme
 * system, which reads the same cookie for the same purpose.
 */
export function userIdFromCookie(cookieString: string): string | null {
  const match = cookieString.match(new RegExp('(?:^|;\\s*)' + AUTH_COOKIE + '=([^;]*)'))
  if (!match) return null
  try {
    const payload = match[1].split('.')[1]
    if (!payload) return null
    const claims = JSON.parse(
      atob(payload.replace(/-/g, '+').replace(/_/g, '/')),
    ) as { user_id?: string; exp?: number }
    if (claims.exp && claims.exp * 1000 <= Date.now()) return null
    return claims.user_id ?? null
  } catch {
    return null
  }
}

function readKey(key: string): Locale | null {
  try {
    const v = localStorage.getItem(key)
    return isLocale(v) ? v : null
  } catch {
    return null // private mode / storage disabled
  }
}

/**
 * The stored language for the current context.
 *
 * A signed-in user with no preference of their own gets English rather than
 * inheriting whatever the previous account left on this device — the same rule
 * the theme system follows, and for the same reason: one operator's preference
 * must not silently become another's.
 */
export function readStoredLocale(userId: string | null): Locale {
  if (userId) return readKey(userLocaleKey(userId)) ?? DEFAULT_LOCALE
  return readKey(DEVICE_LOCALE_KEY) ?? DEFAULT_LOCALE
}

export function writeStoredLocale(userId: string | null, locale: Locale): void {
  try {
    if (userId) localStorage.setItem(userLocaleKey(userId), locale)
    // Mirrored to the device key so the login screen straight after sign-out
    // already speaks the language the operator was just using.
    localStorage.setItem(DEVICE_LOCALE_KEY, locale)
  } catch {
    /* storage disabled — the choice still applies for this page load */
  }
}

/**
 * Sets `<html lang>` before React hydrates.
 *
 * Without this the document claims to be English until the provider mounts,
 * which is long enough for a screen reader to start pronouncing Kinyarwanda
 * with English phonetics.
 */
export const LOCALE_BOOT_SCRIPT = `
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
    var key = uid ? '${USER_LOCALE_PREFIX}' + uid : '${DEVICE_LOCALE_KEY}';
    var v = null;
    try { v = localStorage.getItem(key); } catch (e) {}
    if (v !== 'en' && v !== 'rw' && v !== 'fr') v = '${DEFAULT_LOCALE}';
    document.documentElement.setAttribute('lang', v);
  } catch (e) {
    document.documentElement.setAttribute('lang', '${DEFAULT_LOCALE}');
  }
})();
`.trim()
