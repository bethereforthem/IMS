import type { Metadata } from 'next'
import './theme-tokens.css'
import './globals.css'
import { AuthProvider } from '@/components/shared/AuthProvider'
import { ThemeProvider } from '@/components/shared/ThemeProvider'
import { ThemedToaster } from '@/components/shared/ThemedToaster'
import { I18nProvider } from '@/components/shared/I18nProvider'
import { ConfirmProvider } from '@/components/shared/ConfirmProvider'
import { THEME_BOOT_SCRIPT } from '@/lib/theme'
import { LOCALE_BOOT_SCRIPT } from '@/lib/i18n'

export const metadata: Metadata = {
  title: {
    // The tab reads just the name. A browser tab is narrow enough that a
    // descriptor after it is truncated to noise, and the name alone is what an
    // operator scans for across a row of open tabs.
    default: 'Sentinel',
    template: '%s · Sentinel',
  },
  description: 'Sentinel — National Intelligence Platform. Restricted access, authorized personnel only.',
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // `dark` is the server-rendered default and matches DEFAULT_CHOICE. The
    // boot script below replaces it before the first paint when the operator
    // has chosen otherwise, so it is only what a JS-less client would see.
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        {/* Must run before anything paints, and before React — otherwise a
            dark-mode user sees a white flash on every navigation that
            re-renders the document. Inline for the same reason: an external
            script would be fetched after first paint. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {/* Sets <html lang> before paint, for the same reason: otherwise the
            document claims to be English until React mounts, which is long
            enough for a screen reader to start reading Kinyarwanda with
            English phonetics. */}
        <script dangerouslySetInnerHTML={{ __html: LOCALE_BOOT_SCRIPT }} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="shortcut icon" href="/icon.svg" />
        {/* Kept in sync with the active theme by applyTheme(). */}
        <meta name="theme-color" content="#020617" />
      </head>
      <body className="bg-slate-950 text-slate-200 antialiased">
        <AuthProvider>
          {/* Inside AuthProvider: the language is a per-account preference and
              the provider reads the signed-in user to load the right one. */}
          <I18nProvider>
            <ThemeProvider>
              {/* Inside I18nProvider and ThemeProvider: the confirmation dialog
                  translates its own buttons and is painted in the active theme. */}
              <ConfirmProvider>
                {children}
              </ConfirmProvider>
              <ThemedToaster />
            </ThemeProvider>
          </I18nProvider>
        </AuthProvider>
      </body>
    </html>
  )
}
