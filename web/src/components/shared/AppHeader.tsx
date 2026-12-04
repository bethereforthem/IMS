'use client'

/**
 * The global application header. Identical for every user of every institution.
 *
 * Layout, left to right:
 *
 *   [Rwanda coat of arms]  [system name + contact]  [bell] [lang] [theme] [profile]  [institution crest]
 *
 * The two crests are pinned to the outer edges of the window, which is why this
 * spans the full width ABOVE the sidebar rather than sitting beside it. The
 * national symbol is on the left for everyone; only the right-hand crest and
 * the alerts link vary by institution.
 *
 * Everything institution-specific comes from `lib/branding.ts`, so the header
 * itself has no per-institution branches and cannot drift between them.
 */

import Link from 'next/link'
import { Menu } from 'lucide-react'
import clsx from 'clsx'
import { useAuth, dashboardRoute } from '@/hooks/useAuth'
import {
  CONTACT_CHANNELS, RWANDA_SYMBOL, SYSTEM_NAME, SYSTEM_OWNER,
  hasContactInfo, institutionBrand,
} from '@/lib/branding'
import { LogoMark } from './LogoMark'
import { Wordmark } from './Wordmark'
import { NotificationBell } from './NotificationBell'
import { ProfileMenu } from './ProfileMenu'
import { ThemeToggle } from './ThemeToggle'
import { LanguageSwitcher } from './LanguageSwitcher'

/**
 * Each institution owns its own alerts page, but the path is always the dashboard
 * route plus `/alerts` — so it is derived rather than listed. The hand-written map
 * that used to be here had no entry for a newly added institution, which sent that
 * role's notification bell to its dashboard instead of to its alerts.
 */
function alertsRouteFor(home: string): string {
  return home === '/' || home === '/login' ? home : `${home}/alerts`
}

export function AppHeader({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const { user } = useAuth()
  const brand = institutionBrand(user?.institution)
  // One accent for every institution — the service is named by its crest and its
  // label, never by tinting the chrome.
  const accent = 'bg-brand-500'
  const home = user ? dashboardRoute(user.role) : '/'
  const alertsHref = alertsRouteFor(home)

  return (
    // Height steps up with the viewport so the crests get real presence on a
    // desktop without eating a fifth of a phone screen. If this changes, the
    // sidebar's `top-*` offset in DashboardShell must change with it — below
    // `lg` the sidebar is a fixed overlay that has to clear the header.
    <header className="z-40 flex h-24 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-900 px-3 sm:px-4 lg:h-28 lg:gap-4 lg:px-6">

      {/* Sidebar toggle — mobile only. Sits before the crest so the crest keeps
          its position on the left edge at every breakpoint. */}
      <button
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white lg:hidden"
        onClick={onOpenSidebar}
        aria-label="Open navigation menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* ── Left: the national symbol, for every institution ── */}
      <Link href={home} className="flex shrink-0 items-center gap-3" aria-label={`${SYSTEM_NAME} home`}>
        <LogoMark
          src={RWANDA_SYMBOL}
          alt={`Coat of arms of the ${SYSTEM_OWNER}`}
          fallback="RW"
          className="h-14 w-14 sm:h-16 sm:w-16 lg:h-20 lg:w-20"
          accentClassName="bg-brand-500"
        />
      </Link>

      {/* ── Centre: system name, owner, and the contact slot ──
          `min-w-0` lets this column be the one that shrinks; without it the
          crests get squeezed off the edges on a narrow window. */}
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center px-1 text-center">
        {/* `w-full` is load-bearing. The column is `items-center`, which
            shrink-wraps each child to its own content width — so a `truncate`
            child sized itself to its full 261px of nowrap text inside a 39px
            parent and overflowed symmetrically across both crests, with nothing
            for `overflow:hidden` to clip. Constrained to the parent, it
            truncates as intended and `text-center` still centres it. */}
        {/* The name as a logotype — tracked letterforms, no emblem. The header
            already carries two real marks, the national coat of arms on the left
            and the institution's own crest on the right; a third invented one in
            the middle competes with both and earns nothing. */}
        <span className="flex w-full items-center justify-center text-white">
          <Wordmark size="sm" />
        </span>
        {/* The owner line names the state, not the service. The institution used
            to be appended here as well, which — together with the caption that
            used to sit beside the crest — spelled the same thing out twice in a
            header that already shows the crest itself. */}
        <p className="mt-0.5 w-full truncate text-[13px] leading-tight text-slate-400 lg:text-sm">
          {SYSTEM_OWNER}
        </p>

        {/* Rendered only once real contact details are filled into
            lib/branding.ts. Empty by design — see the note there. */}
        {hasContactInfo() && (
          <p className="mt-0.5 hidden w-full truncate text-[12px] leading-tight text-slate-500 md:block">
            {CONTACT_CHANNELS.map((c, i) => (
              <span key={c.label}>
                {i > 0 && <span className="mx-1.5 text-slate-700">·</span>}
                <span className="text-slate-600">{c.label}:</span>{' '}
                {c.href
                  ? <a href={c.href} className="text-slate-400 transition hover:text-white">{c.value}</a>
                  : <span className="text-slate-400">{c.value}</span>}
              </span>
            ))}
          </p>
        )}
      </div>

      {/* ── Right: controls, then the institution crest on the outer edge ── */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* No search field here. It was the widest control in the header and the
            header already carries two enlarged crests; search now lives only in
            the strip below (DashboardShell), which is where the mobile one
            always was. */}
        {user && <NotificationBell href={alertsHref} />}
        {/* Language sits beside the theme control: both are "how this
            interface presents itself to me", and an operator looking for
            one will look for the other in the same place. */}
        <LanguageSwitcher className="shrink-0" />
        <ThemeToggle variant="compact" className="shrink-0" />
        <ProfileMenu />
      </div>

      {/* The crest stands alone — no name, no "Institution" caption beside it.
          The artwork is the identification, and an officer knows their own
          service's crest on sight; spelling it out next to the mark only
          repeated what the mark already said. The name still reaches assistive
          technology through `alt`, and remains available in the profile menu,
          so nothing is actually lost by removing the visible label.
          `brand.short` stays as the fallback for an institution with no crest
          published yet — that case has no artwork to speak for itself. */}
      <div className="ml-1 flex shrink-0 items-center border-l border-slate-800 pl-2 sm:pl-3">
        <LogoMark
          src={brand.logo}
          alt={`${brand.name} crest`}
          fallback={brand.short}
          className={clsx('h-14 w-14 sm:h-16 sm:w-16 lg:h-20 lg:w-20', !brand.logo && 'text-xs')}
          accentClassName={accent}
        />
      </div>
    </header>
  )
}
