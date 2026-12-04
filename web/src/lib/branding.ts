/**
 * Branding — the single source of truth for what the global header displays.
 *
 * The header is the one component every user of every institution sees on every
 * page, so the things it says about the system live here rather than being
 * typed into JSX. Changing the system's name, or filling in its contact
 * details, is a one-line edit in this file and nowhere else.
 */

import manifest from '@/generated/logo-manifest.json'
import type { Institution } from '@/types'

// ── System identity ──────────────────────────────────────────────────────────

export const SYSTEM_NAME = 'Sentinel'
export const SYSTEM_SHORT_NAME = 'Sentinel'

/**
 * What Sentinel does, for the places that need more than the name.
 *
 * Kept out of SYSTEM_NAME so the product is called one thing everywhere —
 * a name that expands differently per screen is not a name.
 */
export const SYSTEM_DESCRIPTOR = 'National Intelligence Platform'
export const SYSTEM_OWNER = 'Republic of Rwanda'

// ── Contact information ──────────────────────────────────────────────────────

export interface ContactChannel {
  /** Short label shown before the value, e.g. "Support". */
  label: string
  /** The value as displayed. */
  value: string
  /** Optional link target — `tel:` / `mailto:` / URL. */
  href?: string
}

/**
 * Contact details shown in the centre of the header, beneath the system name.
 *
 * DELIBERATELY EMPTY. No contact information for this system exists anywhere in
 * the repository, and a plausible-looking phone number or support address in a
 * national security system is worse than none: it will be dialled, and it will
 * reach whoever actually owns that number.
 *
 * To switch it on, add real, verified entries here — the header renders the
 * slot automatically as soon as this array is non-empty, and hides it while it
 * stays empty. Nothing else needs to change.
 *
 * Example, once the real values are known:
 *   { label: 'Support',  value: '+250 788 000 000', href: 'tel:+250788000000' },
 *   { label: 'Helpdesk', value: 'support@ims.gov.rw', href: 'mailto:support@ims.gov.rw' },
 */
export const CONTACT_CHANNELS: ContactChannel[] = []

export const hasContactInfo = () => CONTACT_CHANNELS.length > 0

// ── Institution identity ─────────────────────────────────────────────────────

export interface InstitutionBrand {
  /** Full legal name, shown in the header on wide screens. */
  name: string
  /** Abbreviation, used as the wordmark fallback and on narrow screens. */
  short: string
  /** Path under /public, or null when no crest has been supplied. */
  logo: string | null
}

type LogoManifest = {
  logos: Record<string, { src: string }>
  missing: string[]
  warnings: string[]
}

const LOGOS = (manifest as LogoManifest).logos

/** The national coat of arms. Rendered on the left of the header for everyone. */
export const RWANDA_SYMBOL: string | null = LOGOS.rwanda?.src ?? null

const NAMES: Record<Institution, { name: string; short: string }> = {
  NISS:           { name: 'National Intelligence and Security Service', short: 'NISS' },
  RNP:            { name: 'Rwanda National Police',                     short: 'RNP' },
  RIB:            { name: 'Rwanda Investigation Bureau',                short: 'RIB' },
  RDF:            { name: 'Rwanda Defence Force',                       short: 'RDF' },
  RCS:            { name: 'Rwanda Correctional Service',                short: 'RCS' },
  VILLAGE_LEADER: { name: 'Village Leadership',                         short: 'Village' },
  // Foreign-origin records are owned by INTERNATIONAL. A crest now ships for it,
  // supplied by the operator (2026-09-02) — INTERPOL's emblem is a protected
  // mark, so it is used here on the operator's authority rather than shipped
  // with the repository by default. institutionBrand still degrades to the
  // wordmark if the file is removed.
  INTERNATIONAL:  { name: 'INTERPOL — International Liaison',            short: 'INTERPOL' },
  SYSTEM:         { name: 'System Administration',                      short: 'System' },
}

/**
 * Brand for an institution. Never throws and never returns null — an unknown
 * institution or a missing crest degrades to a wordmark, because a header that
 * fails to render locks the user out of every page.
 */
export function institutionBrand(institution: Institution | string | undefined): InstitutionBrand {
  const key = (institution ?? 'SYSTEM') as Institution
  const named = NAMES[key] ?? { name: String(institution ?? 'Unknown'), short: String(institution ?? '—') }
  return { ...named, logo: LOGOS[key]?.src ?? null }
}

/**
 * Institutions the app can resolve a user into but which have no crest on disk.
 * Surfaced by scripts/verify-header.js so a missing file is a reported gap
 * rather than a wordmark someone eventually notices in production.
 */
export const MISSING_LOGOS: string[] = (manifest as LogoManifest).missing ?? []
