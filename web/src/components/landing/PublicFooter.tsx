'use client'

import Link from 'next/link'
import clsx from 'clsx'
import { Wordmark } from '@/components/shared/Wordmark'
import { useTranslation } from '@/components/shared/I18nProvider'
import { SYSTEM_DESCRIPTOR, SYSTEM_OWNER } from '@/lib/branding'

// ---------------------------------------------------------------------------
// The public footer.
//
// It carries the same two destinations the header does and nothing else — a
// footer sitemap of eight anchors back into the page above it is filler. What
// it adds is the part a government platform's footer is actually for: who owns
// the system, and the standing notice that everything done inside it is logged.
// ---------------------------------------------------------------------------

const FOOTER_LINK_CLASS =
  'rounded text-sm font-medium text-slate-300 underline-offset-4 transition-colors ' +
  'hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70'

export function PublicFooter() {
  const { t } = useTranslation()

  return (
    <footer className="border-t border-green-500/20 bg-slate-950/80 backdrop-blur-md">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">

          <div>
            <Wordmark size="sm" tagline={SYSTEM_DESCRIPTOR} className="text-white" />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-400">
              {t('site.footerBlurb')}
            </p>
          </div>

          <nav aria-label={t('site.footerNavLabel')} className="flex flex-col gap-3">
            <Link href="/support" className={FOOTER_LINK_CLASS}>{t('site.supportCenter')}</Link>
            <Link href="/login" className={FOOTER_LINK_CLASS}>{t('site.login')}</Link>
          </nav>
        </div>

        <div className={clsx(
          'mt-8 flex flex-col gap-3 border-t border-slate-800 pt-6',
          'sm:flex-row sm:items-center sm:justify-between',
        )}>
          <p className="text-xs text-slate-500">
            © {new Date().getFullYear()} {SYSTEM_OWNER}
          </p>
          {/* The same sentence the sign-in screen ends on, and true on every
              page of the system: there is no anonymous action inside it. */}
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-slate-500">
            {t('login.legalNotice')}
          </p>
        </div>
      </div>
    </footer>
  )
}
