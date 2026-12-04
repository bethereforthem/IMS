'use client'

import { useTheme } from '@/components/shared/ThemeProvider'
import { useTranslation } from '@/components/shared/I18nProvider'
import { CyberBackdrop } from '@/components/shared/CyberBackdrop'
import { PublicHeader } from './PublicHeader'
import { PublicFooter } from './PublicFooter'

// ---------------------------------------------------------------------------
// The frame both public pages sit in: backdrop, header, content, footer.
//
// The backdrop is the sign-in screen's, unchanged — the front door and the door
// it opens should not look like two different buildings. It is `fixed`, so it
// holds still while a long page scrolls over it, and everything above it
// declares a z-index of 10 or more (the backdrop occupies 1 to 3).
//
// The page itself is transparent. `bg-slate-950` on the outer element is only
// what shows before the video decodes, and matches the body colour so there is
// no flash between them.
// ---------------------------------------------------------------------------

export function PublicShell({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme()
  const { t } = useTranslation()

  return (
    <div className="relative min-h-[100dvh] bg-slate-950">
      <CyberBackdrop theme={theme} />

      {/* Keyboard users land here first. The header is three controls, but the
          page below it is long, and tabbing through it to reach the content is
          the kind of thing that only gets noticed when someone has to do it. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:border focus:border-green-500 focus:bg-slate-950 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        {t('site.skipToContent')}
      </a>

      <div className="relative flex min-h-[100dvh] flex-col" style={{ zIndex: 10 }}>
        <PublicHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <PublicFooter />
      </div>
    </div>
  )
}
