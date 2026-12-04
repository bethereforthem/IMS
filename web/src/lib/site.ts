import {
  Users, ClipboardList, Network, Bell, ShieldCheck, Briefcase,
  Fingerprint, ScrollText, Lock, Building2, GitBranch, LifeBuoy,
  KeyRound, UserCog, AlertTriangle,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { TranslationKey } from '@/lib/i18n'
import type { Institution } from '@/types'

// ---------------------------------------------------------------------------
// What the public site says, as data.
//
// The landing page and the Support Center are long pages made of short,
// repeated shapes — a card, a stage, a question. Written as JSX they become
// eight hundred lines in which the content and the layout are impossible to
// tell apart, and a translator has to read React to find the strings. So the
// content lives here as lists of translation keys, and the pages render them.
//
// NOTHING HERE IS A SENTENCE. Every user-visible word is a `TranslationKey`,
// which the compiler checks against en.ts — a card added with a key that has no
// translation does not compile, and scripts/verify-i18n.js then requires the
// Kinyarwanda and French to exist too. That is the same contract the sidebar
// has had since the nav was typed (see DashboardShell's NavItem).
//
// ON THE NUMBERS. The figures in FACTS are the only quantities the public site
// states, and each one is counted from something in this repository rather than
// chosen to look impressive: the services are the institutions branding.ts can
// resolve, the languages are LOCALES, the stages are FLOW below, and the
// administrative units are the shipped dataset (src/generated/rw-locations.json
// — 5 provinces, 30 districts, 416 sectors, verified by counting it). There are
// no case counts, no uptime percentages and no arrest figures on the front
// page, because nothing in this system can substantiate them and a national
// security platform is the last place to publish a plausible-looking number.
// ---------------------------------------------------------------------------

export interface SiteCard {
  icon: LucideIcon
  titleKey: TranslationKey
  bodyKey: TranslationKey
}

/**
 * The pipeline, as the sign-in screen draws it.
 *
 * Deliberately the same six stages and the same translation keys the sign-in
 * diagram uses: the landing page is explaining the system that screen belongs
 * to, and a front page that describes a different shape than the product is
 * worse than no front page.
 */
export const FLOW: readonly { icon: LucideIcon; labelKey: TranslationKey; bodyKey: TranslationKey }[] = [
  { icon: Users,         labelKey: 'login.flowCommunity',    bodyKey: 'site.flow1Body' },
  { icon: ClipboardList, labelKey: 'login.flowInformation',  bodyKey: 'site.flow2Body' },
  { icon: Network,       labelKey: 'login.flowIntelligence', bodyKey: 'site.flow3Body' },
  { icon: Bell,          labelKey: 'login.flowEarlyWarning', bodyKey: 'site.flow4Body' },
  { icon: ShieldCheck,   labelKey: 'login.flowPrevention',   bodyKey: 'site.flow5Body' },
  { icon: Briefcase,     labelKey: 'login.flowInvestigation',bodyKey: 'site.flow6Body' },
]

/** The three sentences that answer "what is this?" before any feature is named. */
export const OVERVIEW: readonly { titleKey: TranslationKey; bodyKey: TranslationKey }[] = [
  { titleKey: 'site.over1Title', bodyKey: 'site.over1Body' },
  { titleKey: 'site.over2Title', bodyKey: 'site.over2Body' },
  { titleKey: 'site.over3Title', bodyKey: 'site.over3Body' },
]

/** What the platform does, one card each. */
export const CAPABILITIES: readonly SiteCard[] = [
  { icon: Users,       titleKey: 'site.cap1Title', bodyKey: 'site.cap1Body' },
  { icon: Briefcase,   titleKey: 'site.cap2Title', bodyKey: 'site.cap2Body' },
  { icon: Bell,        titleKey: 'site.cap3Title', bodyKey: 'site.cap3Body' },
  { icon: Fingerprint, titleKey: 'site.cap4Title', bodyKey: 'site.cap4Body' },
  { icon: Network,     titleKey: 'site.cap5Title', bodyKey: 'site.cap5Body' },
  { icon: ScrollText,  titleKey: 'site.cap6Title', bodyKey: 'site.cap6Body' },
]

/** Why the system can be trusted with what it holds. */
export const ASSURANCES: readonly SiteCard[] = [
  { icon: KeyRound,   titleKey: 'site.sec1Title', bodyKey: 'site.sec1Body' },
  { icon: ScrollText, titleKey: 'site.sec2Title', bodyKey: 'site.sec2Body' },
  { icon: Lock,       titleKey: 'site.sec3Title', bodyKey: 'site.sec3Body' },
  { icon: Building2,  titleKey: 'site.sec4Title', bodyKey: 'site.sec4Body' },
]

/**
 * The services with a workspace in the platform.
 *
 * `SYSTEM` is left out on purpose: it is the administration console, not a
 * service anyone outside the platform would recognise as one.
 */
export const SERVICES: readonly Institution[] = [
  'NISS', 'RNP', 'RIB', 'RDF', 'RCS', 'VILLAGE_LEADER', 'INTERNATIONAL',
]

/**
 * Administrative coverage, counted from src/generated/rw-locations.json.
 *
 * Held as constants rather than imported: that dataset is 190KB, and pulling it
 * into the public bundle to display three integers would cost every visitor the
 * whole of Rwanda's sector list before the page paints.
 */
export const COVERAGE = { provinces: 5, districts: 30, sectors: 416 } as const

export interface SiteFact {
  value: string
  labelKey: TranslationKey
}

/** Every number on the front page, and where each one is counted from. */
export const FACTS: readonly SiteFact[] = [
  { value: String(SERVICES.length),        labelKey: 'site.factServices' },
  { value: String(COVERAGE.districts),     labelKey: 'site.factDistricts' },
  { value: String(FLOW.length),            labelKey: 'site.factStages' },
  { value: '3',                            labelKey: 'site.factLanguages' },
]

// ── Support Center ───────────────────────────────────────────────────────────

/** The four things people arrive at a support page needing. */
export const HELP_TOPICS: readonly SiteCard[] = [
  { icon: KeyRound,      titleKey: 'site.help1Title', bodyKey: 'site.help1Body' },
  { icon: UserCog,       titleKey: 'site.help2Title', bodyKey: 'site.help2Body' },
  { icon: ShieldCheck,   titleKey: 'site.help3Title', bodyKey: 'site.help3Body' },
  { icon: AlertTriangle, titleKey: 'site.help4Title', bodyKey: 'site.help4Body' },
]

export interface SiteFaq {
  questionKey: TranslationKey
  answerKey: TranslationKey
}

export const FAQS: readonly SiteFaq[] = [
  { questionKey: 'site.faq1Q', answerKey: 'site.faq1A' },
  { questionKey: 'site.faq2Q', answerKey: 'site.faq2A' },
  { questionKey: 'site.faq3Q', answerKey: 'site.faq3A' },
  { questionKey: 'site.faq4Q', answerKey: 'site.faq4A' },
  { questionKey: 'site.faq5Q', answerKey: 'site.faq5A' },
  { questionKey: 'site.faq6Q', answerKey: 'site.faq6A' },
  { questionKey: 'site.faq7Q', answerKey: 'site.faq7A' },
]

/** Icons the Support Center uses for its own chrome. */
export const SUPPORT_ICONS = { center: LifeBuoy, escalation: GitBranch } as const
