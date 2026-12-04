'use client'
import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import clsx from 'clsx'
import { ArrowRight, LifeBuoy, ShieldAlert, ChevronDown } from 'lucide-react'
import { useAuth, dashboardRoute } from '@/hooks/useAuth'
import { useTranslation } from '@/components/shared/I18nProvider'
import { Wordmark } from '@/components/shared/Wordmark'
import { PublicShell } from '@/components/landing/PublicShell'
import { Reveal } from '@/components/landing/Reveal'
import { PANEL_CLASS, EYEBROW_CLASS, Section, SectionHeading, InfoCard } from '@/components/landing/primitives'
import { SYSTEM_DESCRIPTOR, SYSTEM_OWNER, institutionBrand } from '@/lib/branding'
import { CAPABILITIES, ASSURANCES, FLOW, FACTS, SERVICES, OVERVIEW } from '@/lib/site'
import type { TranslationKey } from '@/lib/i18n'

// ---------------------------------------------------------------------------
// The front door.
//
// This route used to be a redirect: anyone arriving at `/` was sent straight to
// `/login`, so the system had no public face at all. It now explains itself
// first — what Sentinel is, what it does, who runs it, and how it is kept
// accountable — and every way forward from here is the same single link to the
// existing sign-in page.
//
// TWO RULES THIS PAGE IS BUILT AROUND.
//
// 1. There is no sign-in form on this page, and there must never be one. Both
//    the header's Login button and every "Access Sentinel" call to action are
//    links to /login, which owns the form, the backend health probe, the failure
//    classification and the session handoff. A second copy of any of that is a
//    second authentication path to keep correct, and the one that is wrong will
//    be the one nobody is testing.
//
// 2. A signed-in operator is not shown marketing. The redirect this file used to
//    perform is kept for them: if there is a valid session, the page sends them
//    to their own dashboard exactly as before, so no existing link into `/`
//    changes behaviour for anyone who is already inside the system.
//
// The sections below carry `id`s and are deliberately NOT listed in the header.
// See PublicHeader for why the navigation is three controls and no more.
// ---------------------------------------------------------------------------

/** The real sidebar vocabulary, borrowed for the interface preview. */
const PREVIEW_NAV: readonly TranslationKey[] = [
  'nav.dashboard', 'nav.suspects', 'nav.cases', 'nav.alerts', 'nav.auditLog',
]

export default function Home() {
  const { user, loading } = useAuth()
  const { t } = useTranslation()
  const router = useRouter()

  // Signed in — the front page is not for them. Same destination this route has
  // always sent operators to; only the anonymous case changed.
  useEffect(() => {
    if (!loading && user) router.replace(dashboardRoute(user.role))
  }, [user, loading, router])

  // The spinner is kept from the original stub, but it now waits on `user`
  // rather than on `loading`. Gating it on `loading` — which is true on the
  // server and for the first client render — meant the public front page
  // shipped no content at all: the HTML was a spinner, and everything a visitor
  // came to read waited on hydration. Anyone with a session still gets the
  // spinner, from the moment the cookie is read until the dashboard arrives.
  if (user) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
      </div>
    )
  }

  return (
    <PublicShell>

      {/* ── Hero ───────────────────────────────────────────────────────────
          The text sits on a panel rather than straight on the backdrop. That
          is not decoration: measured against the animation, unpanelled body
          text bottomed out near 1:1 in light mode as the video moved under it,
          and no text colour can fix a background that is still moving. */}
      <Section id="hero" className="pt-12 sm:pt-16">
        <Reveal>
          {/* No "Restricted · Authorized Personnel Only" badge here. That warning
              belongs on the sign-in screen, where someone is about to present
              credentials; on a public front page it is the first thing a visitor
              reads, and it turns an explanation of what the system is into a
              notice that they are not welcome to read it. The standing audit
              line at the foot of this panel, and the closing section further
              down, say what actually applies to a member of the public. */}
          <div className={clsx(PANEL_CLASS, 'mx-auto max-w-3xl rounded-2xl p-7 text-center sm:p-10')}>
            <p className={clsx(EYEBROW_CLASS, 'mb-4')}>{SYSTEM_OWNER}</p>

            <h1 className="text-3xl font-black leading-[1.1] tracking-tight text-white sm:text-5xl">
              {t('site.heroTitle')}
            </h1>

            <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-slate-200 sm:text-lg">
              {t('site.heroLead')}
            </p>

            {/* Both buttons leave this page. The primary one goes exactly where
                the header's Login goes — there is one way in. */}
            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Link
                href="/login"
                className={clsx(
                  'group inline-flex items-center justify-center gap-2.5 border border-green-500 bg-green-600 px-6 py-3.5',
                  'text-base font-black uppercase tracking-[0.14em] text-black transition-all duration-150',
                  'hover:-translate-y-px hover:border-green-300 hover:bg-green-400 active:translate-y-0 active:scale-[0.99]',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
                )}
                style={{ boxShadow: '0 0 24px rgba(34,197,94,0.35)' }}
              >
                {t('site.heroCta')}
                <ArrowRight className="h-5 w-5 transition-transform duration-200 motion-safe:group-hover:translate-x-1" />
              </Link>

              <Link
                href="/support"
                className={clsx(
                  'inline-flex items-center justify-center gap-2.5 border border-green-500/40 px-6 py-3.5',
                  'text-base font-bold uppercase tracking-[0.1em] text-white transition-colors',
                  'hover:border-green-400 hover:bg-green-500/10',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70',
                )}
              >
                <LifeBuoy className="h-5 w-5" />
                {t('site.supportCenter')}
              </Link>
            </div>

            <p className="mt-6 font-mono text-xs tracking-wide text-slate-300">
              {t('login.legalNotice')}
            </p>
          </div>
        </Reveal>

        {/* A quiet cue that there is more below, and a real link for anyone who
            would rather jump than scroll. */}
        <div className="mt-10 flex justify-center">
          <a
            href="#overview"
            className="group flex flex-col items-center gap-1 rounded-lg px-3 py-2 text-xs font-mono uppercase tracking-[0.2em] text-slate-400 transition-colors hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70"
          >
            {t('site.heroScroll')}
            <ChevronDown className="h-4 w-4 motion-safe:animate-bounce" />
          </a>
        </div>
      </Section>

      {/* ── The numbers ────────────────────────────────────────────────────
          Four figures, each counted from something in the repository — see the
          note above FACTS in lib/site.ts. No case totals, no uptime, no arrest
          counts: this system cannot substantiate any of those in public. */}
      <Section id="facts" className="py-8 sm:py-10">
        <Reveal>
          <div className={clsx(PANEL_CLASS, 'grid grid-cols-2 gap-px overflow-hidden rounded-2xl lg:grid-cols-4')}>
            {FACTS.map(fact => (
              <div key={fact.labelKey} className="flex flex-col items-center justify-center px-4 py-6 text-center">
                <span className="text-3xl font-black tabular-nums text-white sm:text-4xl">{fact.value}</span>
                <span className="mt-2 text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">
                  {t(fact.labelKey)}
                </span>
              </div>
            ))}
          </div>
        </Reveal>
      </Section>

      {/* ── What Sentinel is ───────────────────────────────────────────────── */}
      <Section id="overview">
        <Reveal>
          <SectionHeading
            eyebrow={t('site.overviewEyebrow')}
            title={t('site.overviewTitle')}
            lead={t('site.overviewLead')}
          />
        </Reveal>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {OVERVIEW.map((card, i) => (
            <Reveal key={card.titleKey} delayMs={i * 80}>
              <div className={clsx(PANEL_CLASS, 'h-full rounded-xl p-6')}>
                <span className="font-mono text-sm font-bold text-green-200 dark:text-green-400">
                  0{i + 1}
                </span>
                <h3 className="mt-3 text-lg font-bold leading-snug text-white">
                  {t(card.titleKey)}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                  {t(card.bodyKey)}
                </p>
              </div>
            </Reveal>
          ))}
        </div>
      </Section>

      {/* ── Key capabilities ───────────────────────────────────────────────── */}
      <Section id="capabilities">
        <Reveal>
          <SectionHeading
            eyebrow={t('site.capEyebrow')}
            title={t('site.capTitle')}
            lead={t('site.capLead')}
          />
        </Reveal>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((card, i) => (
            <Reveal key={card.titleKey} delayMs={(i % 3) * 80}>
              <InfoCard icon={card.icon} title={t(card.titleKey)} body={t(card.bodyKey)} />
            </Reveal>
          ))}
        </div>
      </Section>

      {/* ── How it works ───────────────────────────────────────────────────
          The same six stages the sign-in screen animates, in the same order and
          from the same translation keys. */}
      <Section id="how-it-works">
        <Reveal>
          <SectionHeading
            eyebrow={t('site.flowEyebrow')}
            title={t('login.flowTitle')}
            lead={t('site.flowLead')}
          />
        </Reveal>
        <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FLOW.map(({ icon: Icon, labelKey, bodyKey }, i) => (
            <Reveal key={labelKey} delayMs={(i % 3) * 80}>
              <li className={clsx(PANEL_CLASS, 'flex h-full gap-4 rounded-xl p-5')}>
                <div className="flex flex-col items-center gap-2">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-500/30 bg-green-500/10">
                    <Icon className="h-4 w-4 text-green-200 dark:text-green-400" />
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-400">{i + 1}</span>
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold leading-snug text-white">{t(labelKey)}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{t(bodyKey)}</p>
                </div>
              </li>
            </Reveal>
          ))}
        </ol>
      </Section>

      {/* ── Platform preview ───────────────────────────────────────────────
          A frame around the system's own vocabulary — the sidebar's real
          entries and the services that actually hold workspaces. There is no
          invented data in it: a screenshot of fabricated case counts on a
          national security platform is a lie with a border around it. */}
      <Section id="platform">
        <Reveal>
          <SectionHeading
            eyebrow={t('site.previewEyebrow')}
            title={t('site.previewTitle', { count: SERVICES.length })}
            lead={t('site.previewLead')}
          />
        </Reveal>

        <Reveal delayMs={80}>
          <figure className="mt-10">
            <div
              className={clsx(PANEL_CLASS, 'overflow-hidden rounded-2xl')}
              role="img"
              aria-label={t('site.previewWindowLabel')}
            >
              {/* Window chrome */}
              <div className="flex items-center gap-3 border-b border-green-500/20 bg-slate-950/60 px-4 py-2.5">
                <span className="flex gap-1.5" aria-hidden>
                  <span className="h-2.5 w-2.5 rounded-full bg-red-500/70" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500/70" />
                  <span className="h-2.5 w-2.5 rounded-full bg-green-500/70" />
                </span>
                <Wordmark size="sm" className="text-white/90" />
                <span className="ml-auto hidden font-mono text-xs uppercase tracking-[0.18em] text-slate-400 sm:inline">
                  {SYSTEM_DESCRIPTOR}
                </span>
              </div>

              <div className="grid gap-px sm:grid-cols-[180px_1fr]">
                {/* The sidebar, drawn from the real nav vocabulary */}
                <div className="hidden flex-col gap-1 border-r border-green-500/15 bg-slate-950/50 p-3 sm:flex">
                  {PREVIEW_NAV.map((key, i) => (
                    <span
                      key={key}
                      className={clsx(
                        'rounded-lg px-3 py-2 text-sm font-medium',
                        i === 0 ? 'bg-green-600 font-semibold text-white' : 'text-slate-400',
                      )}
                    >
                      {t(key)}
                    </span>
                  ))}
                </div>

                {/* The workspaces */}
                <div className="p-5">
                  <p className={clsx(EYEBROW_CLASS, 'mb-4')}>{t('site.previewServices')}</p>
                  <ul className="grid gap-2.5 sm:grid-cols-2">
                    {SERVICES.map(code => {
                      const brand = institutionBrand(code)
                      return (
                        // Short code above the full name rather than beside it:
                        // the codes are not the same length ("RIB" against
                        // "INTERPOL"), and a fixed square beside each one either
                        // clips the long ones or leaves the short ones adrift.
                        <li
                          key={code}
                          className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-green-500/20 bg-green-500/5 px-3 py-2.5"
                        >
                          <span className="font-mono text-xs font-bold uppercase tracking-[0.12em] text-green-200 dark:text-green-400">
                            {brand.short}
                          </span>
                          <span className="truncate text-sm text-slate-200">{brand.name}</span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </div>
            </div>
            <figcaption className="mt-4 text-center text-sm text-slate-400">
              {t('site.previewCaption')}
            </figcaption>
          </figure>
        </Reveal>
      </Section>

      {/* ── Security and trust ─────────────────────────────────────────────── */}
      <Section id="security">
        <Reveal>
          <SectionHeading
            eyebrow={t('site.secEyebrow')}
            title={t('site.secTitle')}
            lead={t('site.secLead')}
          />
        </Reveal>
        <div className="mt-10 grid gap-5 sm:grid-cols-2">
          {ASSURANCES.map((card, i) => (
            <Reveal key={card.titleKey} delayMs={(i % 2) * 80}>
              <InfoCard icon={card.icon} title={t(card.titleKey)} body={t(card.bodyKey)} />
            </Reveal>
          ))}
        </div>
      </Section>

      {/* ── Final call to action ───────────────────────────────────────────── */}
      <Section id="access" className="pb-20">
        <Reveal>
          <div className={clsx(PANEL_CLASS, 'mx-auto max-w-3xl rounded-2xl p-8 text-center sm:p-10')}>
            <ShieldAlert className="mx-auto h-9 w-9 text-green-200 dark:text-green-400" />
            <h2 className="mt-4 text-2xl font-black tracking-tight text-white sm:text-3xl">
              {t('site.ctaTitle')}
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-slate-300">
              {t('site.ctaLead')}
            </p>

            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Link
                href="/login"
                className={clsx(
                  'group inline-flex items-center justify-center gap-2.5 border border-green-500 bg-green-600 px-6 py-3.5',
                  'text-base font-black uppercase tracking-[0.14em] text-black transition-all duration-150',
                  'hover:-translate-y-px hover:border-green-300 hover:bg-green-400 active:translate-y-0 active:scale-[0.99]',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
                )}
                style={{ boxShadow: '0 0 24px rgba(34,197,94,0.35)' }}
              >
                {t('site.heroCta')}
                <ArrowRight className="h-5 w-5 transition-transform duration-200 motion-safe:group-hover:translate-x-1" />
              </Link>
              <Link
                href="/support"
                className="inline-flex items-center justify-center gap-2.5 rounded-none border border-green-500/40 px-6 py-3.5 text-base font-bold uppercase tracking-[0.1em] text-white transition-colors hover:border-green-400 hover:bg-green-500/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70"
              >
                <LifeBuoy className="h-5 w-5" />
                {t('site.ctaSupport')}
              </Link>
            </div>

            <p className="mt-6 text-sm text-slate-400">{t('site.ctaNote')}</p>
          </div>
        </Reveal>
      </Section>
    </PublicShell>
  )
}
