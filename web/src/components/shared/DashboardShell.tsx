'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { useTranslation } from './I18nProvider'
import { useIdleTimeout } from '@/hooks/useIdleTimeout'
import { IdleWarning } from './IdleWarning'
import { HelpBot } from './HelpBot'
import { IntrusionAlertBanner } from './IntrusionAlertBanner'
import { AppHeader } from './AppHeader'
import { AsyncButton, LinkIcon } from './AsyncButton'
import { usePageTracking } from '@/hooks/usePageTracking'
import { useGeoAudit } from '@/hooks/useGeoAudit'
import { usePolicyGate } from '@/hooks/usePolicyGate'
import { useCredentialGate } from '@/hooks/useCredentialGate'
import {
  LogOut, Bell, ChevronRight, X, AlertTriangle
} from 'lucide-react'
import clsx from 'clsx'
import type { LucideIcon } from 'lucide-react'
import type { TranslationKey } from '@/lib/i18n'

export interface NavItem {
  /**
   * A translation key, never a literal.
   *
   * This is what makes the sidebar translatable by construction: `TranslationKey`
   * only admits keys that exist in en/rw/fr, so an entry added in English alone
   * is a compile error rather than a screen that is half-translated at runtime.
   */
  labelKey: TranslationKey
  href: string
  icon: LucideIcon
}

interface Props {
  nav: NavItem[]
  children: React.ReactNode
  /**
   * The pill in the secondary bar.
   *
   * Defaults to describing unread alerts and linking to the institution's own
   * alerts page, which is what every institution shell wants. `labelKey` and
   * `href` are for the one caller that has something else to count — the
   * administration console's outstanding access requests — because a pill
   * reading "3 unread alerts" that lands on the alerts page when the three
   * things are locked-out officers is worse than no pill at all.
   *
   * `labelKey` is a `TranslationKey` for the same reason `NavItem.labelKey` is:
   * a badge added in English alone should not compile.
   */
  badge?: {
    count: number
    critical: boolean
    labelKey?: TranslationKey
    href?: string
  }
}

export function DashboardShell({ nav, children, badge }: Props) {
  // `user` is no longer shown in the sidebar, but the intrusion banner below is
  // still gated on the role.
  const { user, logout } = useAuth()
  const { t } = useTranslation()
  const pathname         = usePathname()
  const router           = useRouter()
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const hasBadge = !!badge && badge.count > 0
  // The alert pill links where the header's bell links: each institution owns
  // its own alerts page, so this is derived from the nav rather than hardcoded.
  // A badge that names its own destination overrides it.
  const alertsHref = badge?.href
    ?? nav.find(n => /\/alerts$/.test(n.href))?.href ?? nav[0]?.href ?? '/'

  // ── Exactly one entry is highlighted ──────────────────────────────────────
  //
  // The rule is "longest matching href wins", and it is computed once across the
  // whole nav rather than per item. Testing each item on its own — `pathname
  // === href || pathname.startsWith(href + '/')` — lights up every ANCESTOR as
  // well: on `/rib/suspects` the Dashboard entry `/rib` also matches, and on
  // `/rib/suspects/approvals` so do both Dashboard and Suspects. The operator
  // then sees two or three green entries and cannot tell which page they are on.
  //
  // Comparing whole segments matters too: a plain `startsWith` would let
  // `/rnp/case` match `/rnp/cases`, highlighting a sibling that is not an
  // ancestor at all.
  const activeHref = useMemo(() => {
    let best: string | null = null
    for (const item of nav) {
      const matches = pathname === item.href || pathname.startsWith(item.href + '/')
      if (matches && (best === null || item.href.length > best.length)) {
        best = item.href
      }
    }
    return best
  }, [nav, pathname])

  const handleLogout = async () => {
    await logout()
    router.push('/login')
  }

  // ── Idle session timeout ──────────────────────────────────────────────────
  const { warn, secondsLeft, keepAlive } = useIdleTimeout(handleLogout)

  // Track page visits for admin monitoring
  usePageTracking()
  // Attach GPS coords to all Axios requests for audit logging
  useGeoAudit()
  // Redirect to /set-password while the account still holds an administrator-issued
  // password. Ordered before the policy gate: securing the account comes first.
  useCredentialGate()
  // Redirect to /agree if user hasn't accepted current policies
  usePolicyGate()

  return (
    // Column, not row: the global header spans the full window ABOVE the
    // sidebar so the national symbol sits on the true left edge of the screen
    // and the institution crest on the true right edge.
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950">

      {/* ── Idle warning modal ── */}
      {warn && (
        <IdleWarning
          secondsLeft={secondsLeft}
          onKeepAlive={keepAlive}
          onLogout={handleLogout}
        />
      )}

      {/* ── Global header — identical for every user of every institution ── */}
      <AppHeader onOpenSidebar={() => setSidebarOpen(true)} />

      <div className="flex flex-1 overflow-hidden">

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar — same structure and styling for every institution; only the
          accent strip and the nav items differ. Below `lg` the sidebar is a
          fixed overlay, so `top-24` must match AppHeader's height at those
          breakpoints (h-24); at `lg` it becomes static and the offset no longer
          applies. Change one and you must change the other. */}
      <aside className={clsx(
        'fixed inset-y-0 top-24 left-0 z-30 flex w-64 flex-col border-r border-slate-800 bg-slate-900 transition-transform lg:static lg:top-0 lg:translate-x-0',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      )}>
        {/* The sidebar opens straight onto the navigation.

            It used to carry two blocks above the nav: the institution's name, and
            the operator's name, badge and clearance. Both are gone. Every one of
            those facts is already in the global header — the crest names the
            service, and the profile menu holds the person — so the sidebar was
            restating identity to someone who has not changed since they signed
            in, in the most valuable space on the screen. What remains is what the
            column is for: where to go next.

            The close control survives on its own row because it is the only way
            to dismiss the overlay below `lg`. It is `lg:hidden`, so on a desktop
            the nav genuinely starts at the top of the column. */}
        <div className="flex justify-end px-3 py-2 lg:hidden">
          <button className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                  aria-label={t('action.close')}
                  onClick={() => setSidebarOpen(false)}>
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto px-3 pb-3 pt-2 lg:pt-3">
          {nav.map(item => {
            const active = item.href === activeHref
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={clsx(
                  'mb-1 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  // The active entry is the one place dark green appears in the
                  // sidebar, which is what makes "where am I" answerable at a
                  // glance without a second accent colour competing with it.
                  active
                    ? 'on-accent bg-accent-500 text-white'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-white'
                )}
              >
                {/* The icon becomes a spinner while the next page is being
                    fetched. Navigation is the most-used control in the whole
                    application and it used to give no sign it had registered
                    the click at all, which on a slow link reads as a dead nav. */}
                <LinkIcon icon={item.icon} className="h-4 w-4 shrink-0" />
                {t(item.labelKey)}
                {active && <ChevronRight className="ml-auto h-3 w-3 text-white/70" />}
              </Link>
            )
          })}
        </nav>

        {/* Session indicator + Logout */}
        <div className="border-t border-slate-800 p-3 space-y-1">
          {/* Session status. Two mono labels on one 256px row: at the larger type
              scale the English pair alone already reached the full width and wrapped
              into the sign-out button below, and the Kinyarwanda and French strings
              are longer still. So the row is pinned to one line — the countdown is
              never allowed to shrink or wrap (it is the part that matters), and the
              status label truncates instead. */}
          <div className="flex items-center gap-2 px-3 py-1.5">
            <div className="h-1.5 w-1.5 shrink-0 rounded-full bg-green-500 animate-pulse" />
            <p className="min-w-0 truncate text-[12px] text-slate-600 font-mono">{t('nav.sessionActive')}</p>
            <span className="ml-auto shrink-0 whitespace-nowrap text-[12px] text-slate-700 font-mono">{t('nav.timeout', { minutes: 5 })}</span>
          </div>
          <AsyncButton
            onClick={handleLogout}
            busyLabel={t('header.signOut')}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-400 transition hover:bg-red-950/60 hover:text-red-400"
          >
            <LogOut className="h-4 w-4" />
            {t('header.signOut')}
          </AsyncButton>
        </div>
      </aside>

      {/* Main */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Secondary bar — the per-page alert badge, and only that.
            The old topbar's controls (theme, identity) moved into AppHeader,
            which every institution shares.

            The cross-application search box that used to fill this strip is
            gone. Every screen that holds records — suspects, cases, warrants,
            inmates, the audit log — carries its own search bound to the columns
            of the thing being looked at, and a second, vaguer box sitting above
            all of them was one search too many.

            With nothing else in it the strip collapses when there is no badge,
            rather than holding 44px of empty chrome above every page. */}
        {hasBadge && (
          <div className="flex h-11 shrink-0 items-center justify-end border-b border-slate-800 bg-slate-900/60 px-4">
            <Link
              href={alertsHref}
              className={clsx(
                'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition hover:brightness-125',
                badge!.critical ? 'bg-red-950 text-red-400' : 'bg-amber-950 text-amber-400'
              )}
            >
              {badge!.critical ? <AlertTriangle className="h-3 w-3" /> : <Bell className="h-3 w-3" />}
              {badge!.labelKey
                ? t(badge!.labelKey, { count: badge!.count })
                : badge!.count === 1
                  ? t('alerts.countOne')
                  : t('alerts.count', { count: badge!.count })}
            </Link>
          </div>
        )}

        {/* Content */}
        <main className="flex-1 overflow-y-auto">
          {/* Alert banners — appear at the top of page content.
              The SOS and offline-agent banners were removed with the officer-rescue
              subsystem (P08). The banner slot itself stays: IntrusionAlertBanner uses
              it, and so will anything else that needs to interrupt an operator. */}
          <div className="px-4 lg:px-6 pt-4 lg:pt-6">
            {user?.role === 'SYSTEM_ADMIN' && <IntrusionAlertBanner />}
          </div>
          <div className="px-4 lg:px-6 pb-4 lg:pb-6">
            {children}
          </div>
        </main>
      </div>

      {/* The help assistant rides above every dashboard page rather than living
          on one: the question it answers is "how do I…", which people ask from
          wherever they happen to be stuck. It is also on the sign-in screen,
          where the person who most needs it is not signed in yet. */}
      <HelpBot />

      </div>
    </div>
  )
}
