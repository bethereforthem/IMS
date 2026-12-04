'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from './I18nProvider'
import { LOCALES, LOCALE_NAMES, LOCALE_SHORT, type Locale } from '@/lib/i18n'
import { Globe, Check, ChevronDown } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Language control, in the header beside the theme toggle.
//
// Each language is listed in ITSELF — "Kinyarwanda", "Français" — never in
// English. Someone looking for their language scans for the word they use for
// it; a list reading "Rwandan / French" is useless to the person who most needs
// it. For the same reason the trigger shows the short code of the language
// currently active, so the control is legible without opening it.
// ---------------------------------------------------------------------------

interface Props {
  className?: string
  /**
   * `block` fills its container and shows the language in full — the Settings
   * layout. `compact` is the header pill. Same component either way: two
   * controls that drift apart is how one of them ends up doing the wrong thing.
   *
   * A third, glyph-only variant was tried for the public header and taken back
   * out. A globe with nothing beside it does not answer the question the
   * control exists to answer — which language am I reading? — and a visitor who
   * cannot read the page is exactly the person who will not go hunting through
   * an unlabelled icon to fix it. The public header now uses `compact`, the
   * same pill as the sign-in screen and the application header.
   */
  variant?: 'compact' | 'block'
}

export function LanguageSwitcher({ className, variant = 'compact' }: Props) {
  const { locale, setLocale, t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const choose = (next: Locale) => {
    setLocale(next)
    setOpen(false)
  }

  return (
    <div ref={ref} className={clsx('relative', className)}>
      <button
        onClick={() => setOpen(v => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('lang.change')}
        title={t('lang.current', { name: LOCALE_NAMES[locale] })}
        className={clsx(
          'flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 font-semibold text-slate-200 transition hover:border-slate-600 hover:text-white',
          variant === 'block'
            ? 'w-full justify-between px-3 py-2.5 text-sm'
            : 'px-2.5 py-1.5 text-xs',
        )}
      >
        <span className="flex items-center gap-2">
          <Globe className="h-4 w-4" />
          <span>{variant === 'block' ? LOCALE_NAMES[locale] : LOCALE_SHORT[locale]}</span>
        </span>
        <ChevronDown className={clsx('h-3 w-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={t('lang.label')}
          className={clsx(
            'absolute z-50 mt-1 overflow-hidden rounded-xl border border-slate-700 bg-slate-900 py-1 shadow-2xl',
            variant === 'block' ? 'left-0 right-0' : 'right-0 w-44',
          )}
        >
          {LOCALES.map(code => {
            const active = code === locale
            return (
              <li key={code}>
                <button
                  role="option"
                  aria-selected={active}
                  onClick={() => choose(code)}
                  // `lang` on the option so a screen reader pronounces each
                  // language name in that language rather than in the page's.
                  lang={code}
                  className={clsx(
                    'flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition',
                    active
                      ? 'bg-slate-800 font-semibold text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white',
                  )}
                >
                  <span className="w-6 shrink-0 font-mono text-[12px] text-slate-500">
                    {LOCALE_SHORT[code]}
                  </span>
                  <span className="flex-1">{LOCALE_NAMES[code]}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent-400" />}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
