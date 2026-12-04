'use client'

import { useCallback } from 'react'
import { useTranslation } from '@/components/shared/I18nProvider'
import type { TranslationKey } from '@/lib/i18n'

// ---------------------------------------------------------------------------
// What every code on every screen actually means.
//
// The system labels things the way its records are keyed: UNDER_INVESTIGATION,
// TOP_SECRET, PRE_TRIAL, INTERPOL_FLAGGED. Those are exact, and to anyone who
// has not been trained on them they are close to unreadable — which matters,
// because the people reading these screens include duty officers, village
// leaders and prison staff, not only the analysts who specified them.
//
// These tables map a stored code to a TRANSLATION KEY, never to English text.
// That is what makes the explanations follow the operator's language along with
// the rest of the interface: an officer working in Kinyarwanda gets the
// Kinyarwanda sentence, not an English one embedded in a translated page. The
// wording itself lives in lib/i18n, under `glossary.*`.
//
// Three reasons the mapping is central rather than written beside each badge:
//
//   1. The same status appears on six screens. Written out at each site, they
//      drifted — "CLOSED" was described as "resolved" on one page and
//      "concluded, whatever the outcome" on another, and only one was right.
//   2. A wrong explanation on a security system is worse than none. One place
//      to check is one place to correct, in three languages at once.
//   3. Adding a status to the database and forgetting to explain it should be
//      visible. `describe()` returns null rather than inventing something, and
//      the badge simply has no tooltip — silence, not a guess.
//
// House rules for the wording, enforced by review rather than by types:
//   - Say what the state IS, and what it is NOT if that is the usual confusion.
//     "Pre-trial" is worth a sentence saying the person is not convicted.
//   - Never explain a term with another term from the same set.
//   - Never state or imply guilt. A threat rating is about safe handling; a
//     classification is about who may read the file; neither is a verdict.
// ---------------------------------------------------------------------------

/** A lookup from a stored code to the key that explains it. */
export type Glossary = Record<string | number, TranslationKey>

/** Where a case file has got to. */
export const CASE_STATUS: Glossary = {
  OPEN: 'glossary.caseStatus.open',
  UNDER_INVESTIGATION: 'glossary.caseStatus.investigating',
  PROSECUTION: 'glossary.caseStatus.prosecution',
  PENDING_PROSECUTION: 'glossary.caseStatus.prosecution',
  CLOSED: 'glossary.caseStatus.closed',
  COLD: 'glossary.caseStatus.cold',
}

/** Who is allowed to read a file. Never a statement about the person in it. */
export const CLASSIFICATION: Glossary = {
  TOP_SECRET: 'glossary.classification.topSecret',
  SECRET: 'glossary.classification.secret',
  CONFIDENTIAL: 'glossary.classification.confidential',
  UNCLASSIFIED: 'glossary.classification.unclassified',
}

/** Where a person stands with the security services. */
export const SUSPECT_STATUS: Glossary = {
  WANTED: 'glossary.suspect.wanted',
  ACTIVE: 'glossary.suspect.active',
  ARRESTED: 'glossary.suspect.arrested',
  IN_CUSTODY: 'glossary.suspect.inCustody',
  CONVICTED: 'glossary.suspect.convicted',
  RELEASED: 'glossary.suspect.released',
  DECEASED: 'glossary.suspect.deceased',
  CLEARED: 'glossary.suspect.cleared',
  INTERPOL_FLAGGED: 'glossary.suspect.interpol',
}

/** Why somebody is being held. */
export const CUSTODY_STATUS: Glossary = {
  PRE_TRIAL: 'glossary.custody.preTrial',
  SENTENCED: 'glossary.custody.sentenced',
  RELEASED: 'glossary.custody.released',
  TRANSFERRED: 'glossary.custody.transferred',
  ESCAPED: 'glossary.custody.escaped',
  DECEASED: 'glossary.custody.deceased',
}

/** How a person must be handled. Not a measure of guilt. */
export const THREAT_LEVEL: Glossary = {
  1: 'glossary.threat.1',
  2: 'glossary.threat.2',
  3: 'glossary.threat.3',
  4: 'glossary.threat.4',
  5: 'glossary.threat.5',
}

/** What an alert is asking of the reader. */
export const ALERT_SEVERITY: Glossary = {
  CRITICAL: 'glossary.severity.critical',
  HIGH: 'glossary.severity.high',
  MEDIUM: 'glossary.severity.medium',
  LOW: 'glossary.severity.low',
}

/** Where a logged journey has got to. */
export const TRANSIT_STATUS: Glossary = {
  PLANNED: 'glossary.transit.planned',
  IN_TRANSIT: 'glossary.transit.inTransit',
  ARRIVED: 'glossary.transit.arrived',
  ABORTED: 'glossary.transit.aborted',
}

/** What became of a summons. */
export const CONVOCATION_STATUS: Glossary = {
  ISSUED: 'glossary.convocation.issued',
  NON_COMPLIANT: 'glossary.convocation.nonCompliant',
  COMPLIED: 'glossary.convocation.complied',
  ESCALATED_TO_CASE: 'glossary.convocation.escalated',
  CLEARED_INNOCENT: 'glossary.convocation.cleared',
}

/** How urgently the issuing court wanted a warrant executed. */
export const WARRANT_PRIORITY: Glossary = {
  CRITICAL: 'glossary.warrant.critical',
  HIGH: 'glossary.warrant.high',
  MEDIUM: 'glossary.warrant.medium',
  LOW: 'glossary.warrant.low',
}

/** The clearance a person holds — what they may open, not what they may do. */
export const CLEARANCE: Glossary = {
  TOP_SECRET: 'glossary.clearance.topSecret',
  SECRET: 'glossary.clearance.secret',
  CONFIDENTIAL: 'glossary.clearance.confidential',
  UNCLASSIFIED: 'glossary.clearance.unclassified',
}

/**
 * `describe(TABLE, code)`, in the operator's own language.
 *
 * A hook rather than a plain function because the answer depends on the active
 * locale, and a component that renders a badge must re-render when the language
 * changes. Call sites read the same as before:
 *
 *     const describe = useGlossary()
 *     <Tooltip content={describe(CASE_STATUS, c.status)}>…
 *
 * Returns null for an unknown code, deliberately: a badge with no explanation
 * is a gap someone can see and fill, whereas a badge explained with a
 * prettified version of its own code looks like help and teaches nothing.
 */
export function useGlossary() {
  const { t } = useTranslation()
  return useCallback((table: Glossary, code: string | number | null | undefined) => {
    if (code === null || code === undefined) return null
    const key = table[code]
    return key ? t(key) : null
  }, [t])
}

/** The "unrated" case, which is a real state rather than a missing code. */
export function useThreatDescription() {
  const { t } = useTranslation()
  return useCallback((level: number | null | undefined) => {
    const key = level === null || level === undefined ? undefined : THREAT_LEVEL[level]
    return key ? t(key) : t('glossary.threat.unrated')
  }, [t])
}
