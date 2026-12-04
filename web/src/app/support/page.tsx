'use client'
import Link from 'next/link'
import clsx from 'clsx'
import { ArrowLeft, ArrowRight, ChevronDown, Mail } from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { PublicShell } from '@/components/landing/PublicShell'
import { Reveal } from '@/components/landing/Reveal'
import { PANEL_CLASS, EYEBROW_CLASS, Section, SectionHeading, InfoCard } from '@/components/landing/primitives'
import { CONTACT_CHANNELS, hasContactInfo } from '@/lib/branding'
import { HELP_TOPICS, FAQS, SUPPORT_ICONS } from '@/lib/site'

// ---------------------------------------------------------------------------
// The Support Center.
//
// A public help page for a closed system, which is a narrower job than it
// sounds. Nobody signs themselves up for Sentinel: accounts are issued by an
// institution's own administrator, through the admin console. So the questions
// this page can actually answer are the ones asked from OUTSIDE the system —
// how do I get an account, why won't my badge work, who do I ask, what happens
// to what I do in here — and the honest answer to several of them is "your own
// service's administrator", not a helpdesk this repository cannot prove exists.
//
// ON CONTACT DETAILS. There is no phone number or support address on this page
// unless one has been configured in lib/branding.ts, and that file is
// deliberately empty. An invented support number on a national security
// platform will be dialled, and it will reach whoever really owns it. The
// contact block below therefore renders real channels when they exist and says
// plainly where to go when they do not.
//
// The answers are `<details>` elements: they are open-able without JavaScript,
// they are findable with the browser's own in-page search when open, and a
// screen reader announces the expanded state without any of it being wired by
// hand.
// ---------------------------------------------------------------------------

export default function SupportPage() {
  const { t } = useTranslation()
  const { center: CenterIcon, escalation: EscalationIcon } = SUPPORT_ICONS

  return (
    <PublicShell>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <Section id="support" className="pt-12 sm:pt-16">
        <Reveal>
          <div className={clsx(PANEL_CLASS, 'mx-auto max-w-3xl rounded-2xl p-7 text-center sm:p-10')}>
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-green-500/30 bg-green-500/10">
              <CenterIcon className="h-6 w-6 text-green-200 dark:text-green-400" />
            </span>
            <p className={clsx(EYEBROW_CLASS, 'mt-5 mb-3')}>{t('site.supportEyebrow')}</p>
            <h1 className="text-3xl font-black leading-tight tracking-tight text-white sm:text-4xl">
              {t('site.supportTitle')}
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-slate-200">
              {t('site.supportLead')}
            </p>
          </div>
        </Reveal>
      </Section>

      {/* ── What can be helped with ────────────────────────────────────────── */}
      <Section id="help-topics" className="py-8 sm:py-10">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {HELP_TOPICS.map((topic, i) => (
            <Reveal key={topic.titleKey} delayMs={(i % 4) * 80}>
              <InfoCard icon={topic.icon} title={t(topic.titleKey)} body={t(topic.bodyKey)} />
            </Reveal>
          ))}
        </div>
      </Section>

      {/* ── Questions ──────────────────────────────────────────────────────── */}
      <Section id="faq">
        <Reveal>
          <SectionHeading
            eyebrow={t('site.faqEyebrow')}
            title={t('site.faqTitle')}
            lead={t('site.faqLead')}
          />
        </Reveal>

        <div className="mx-auto mt-10 max-w-3xl space-y-3">
          {FAQS.map((faq, i) => (
            <Reveal key={faq.questionKey} delayMs={Math.min(i, 4) * 60}>
              <details className={clsx(PANEL_CLASS, 'group rounded-xl [&[open]]:border-green-500/60')}>
                <summary
                  className={clsx(
                    'flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4',
                    'text-base font-semibold text-white transition-colors hover:text-green-100',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70',
                    // Safari draws its own triangle unless this is turned off.
                    '[&::-webkit-details-marker]:hidden',
                  )}
                >
                  {t(faq.questionKey)}
                  <ChevronDown
                    aria-hidden
                    className="h-5 w-5 shrink-0 text-green-200 transition-transform duration-200 group-open:rotate-180 dark:text-green-400"
                  />
                </summary>
                <p className="border-t border-green-500/15 px-5 py-4 text-sm leading-relaxed text-slate-300">
                  {t(faq.answerKey)}
                </p>
              </details>
            </Reveal>
          ))}
        </div>
      </Section>

      {/* ── Who to ask ─────────────────────────────────────────────────────── */}
      <Section id="contact">
        <Reveal>
          <SectionHeading eyebrow={t('site.contactEyebrow')} title={t('site.contactTitle')} />
        </Reveal>

        <div className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
          <Reveal>
            <div className={clsx(PANEL_CLASS, 'h-full rounded-xl p-6')}>
              <h3 className="text-base font-bold text-white">{t('site.contactFirstTitle')}</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                {t('site.contactFirstBody')}
              </p>

              {/* Real channels only. The list is empty until someone fills it in
                  with verified details — see lib/branding.ts. */}
              {hasContactInfo() ? (
                <ul className="mt-5 space-y-2.5">
                  {CONTACT_CHANNELS.map(channel => (
                    <li key={channel.label} className="flex items-center gap-3 text-sm">
                      <Mail className="h-4 w-4 shrink-0 text-green-200 dark:text-green-400" aria-hidden />
                      <span className="text-slate-400">{channel.label}</span>
                      {channel.href
                        ? <a href={channel.href} className="font-medium text-white underline-offset-4 hover:underline">{channel.value}</a>
                        : <span className="font-medium text-white">{channel.value}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-5 border-l-2 border-green-500/40 pl-4 text-sm leading-relaxed text-slate-400">
                  {t('site.contactNone')}
                </p>
              )}
            </div>
          </Reveal>

          <Reveal delayMs={80}>
            <div className={clsx(PANEL_CLASS, 'h-full rounded-xl p-6')}>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-green-500/30 bg-green-500/10">
                <EscalationIcon className="h-5 w-5 text-green-200 dark:text-green-400" />
              </span>
              <h3 className="mt-4 text-base font-bold text-white">{t('site.escalationTitle')}</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                {t('site.escalationBody')}
              </p>
            </div>
          </Reveal>
        </div>
      </Section>

      {/* ── Back to the way in ─────────────────────────────────────────────── */}
      <Section id="support-access" className="pb-20">
        <Reveal>
          <div className={clsx(PANEL_CLASS, 'mx-auto max-w-3xl rounded-2xl p-8 text-center sm:p-10')}>
            <h2 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
              {t('site.supportCtaTitle')}
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-slate-300">
              {t('site.supportCtaLead')}
            </p>

            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              {/* The same destination as the header's Login and every call to
                  action on the landing page. */}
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
                href="/"
                className="inline-flex items-center justify-center gap-2.5 border border-green-500/40 px-6 py-3.5 text-base font-bold uppercase tracking-[0.1em] text-white transition-colors hover:border-green-400 hover:bg-green-500/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70"
              >
                <ArrowLeft className="h-5 w-5" />
                {t('site.backHome')}
              </Link>
            </div>
          </div>
        </Reveal>
      </Section>
    </PublicShell>
  )
}
