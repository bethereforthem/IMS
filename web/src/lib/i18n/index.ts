export { en, type TranslationKey } from './en'
export { rw } from './rw'
export { fr } from './fr'
export {
  LOCALES, DEFAULT_LOCALE, LOCALE_NAMES, LOCALE_SHORT, HTML_LANG, INTL_LOCALE,
  LOCALE_BOOT_SCRIPT, DEVICE_LOCALE_KEY, USER_LOCALE_PREFIX,
  isLocale, userLocaleKey, userIdFromCookie, readStoredLocale, writeStoredLocale,
  type Locale,
} from './locales'

import { en, type TranslationKey } from './en'
import { rw } from './rw'
import { fr } from './fr'
import { DEFAULT_LOCALE, type Locale } from './locales'

/** Every dictionary, by locale. `en` is the source and the fallback. */
export const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  en,
  rw,
  fr,
}

export type TranslateValues = Record<string, string | number>

/**
 * Resolve one key.
 *
 * <p>Falls back to English when a translation is missing, and to the key itself
 * when even English has nothing — a visible key like `suspects.colName` on the
 * screen is a bug report. Rendering an empty string instead would hide it.
 *
 * <p>Interpolation is `{name}`. Placeholders left unfilled are kept verbatim
 * rather than blanked, for the same reason.
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  values?: TranslateValues,
): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE]
  const template = dict[key] ?? DICTIONARIES[DEFAULT_LOCALE][key] ?? key
  if (!values) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole)
}
