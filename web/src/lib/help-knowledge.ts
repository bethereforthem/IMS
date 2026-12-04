/**
 * help-knowledge.ts — what the help assistant knows.
 *
 * The assistant answers in two layers. This file is the first: a fixed set of
 * reviewed topics, matched against the operator's question by keyword. It is
 * instant, works offline, costs nothing, and — because every answer is a
 * translation key — it answers in the operator's language along with the rest
 * of the interface.
 *
 * The second layer (`/api/help`, called only when this one does not match and
 * only while signed in) puts the same topics in front of a language model for
 * questions phrased in a way no keyword list anticipates. A topic list here is
 * therefore always the better answer: it has been reviewed, translated, and it
 * cannot improvise.
 *
 * Keyword rules, or the matcher quietly stops working:
 *   - every keyword is LOWER-CASE and accent-free. Matching normalises the
 *     question the same way, so "Où est le mot de passe oublié?" matches
 *     "mot de passe oublie". Keeping keywords lower-case is also what keeps
 *     scripts/extract-i18n.js from counting them as untranslated UI copy —
 *     they are data, and the sentences a person reads live in lib/i18n.
 *   - keywords are gathered from all three languages on purpose: a Kinyarwanda
 *     question must find the Kinyarwanda answer, and the answer is chosen by
 *     the operator's locale, never by the language they typed in.
 */
import type { TranslationKey } from '@/lib/i18n'
import {
  ALERT_SEVERITY, CASE_STATUS, CLASSIFICATION, CLEARANCE, CONVOCATION_STATUS,
  CUSTODY_STATUS, SUSPECT_STATUS, THREAT_LEVEL, TRANSIT_STATUS, WARRANT_PRIORITY,
  type Glossary,
} from '@/lib/glossary'

export interface HelpTopic {
  id: string
  titleKey: TranslationKey
  answerKey: TranslationKey
  /** Lower-case, accent-free phrases in en + fr + rw. Longer = stronger. */
  keywords: string[]
  /** In-app destination, when one page actually answers the question. */
  href?: string
}

/**
 * Where a topic's link actually exists.
 *
 * The sidebar differs per institution — Cases exists for RNP, RIB, NISS and
 * INTERPOL but not for RDF or RCS, and the Admin console has neither. A link
 * that 404s is worse than no link, so the section decides, not the topic.
 */
const HREF_SECTIONS: Record<string, string[]> = {
  '/cases': ['rnp', 'rib', 'niss', 'interpol'],
  '/suspects': ['rnp', 'rib', 'niss', 'rdf', 'rcs', 'interpol'],
  '/alerts': ['rnp', 'rib', 'niss', 'rdf', 'rcs', 'interpol', 'patrol'],
  '/analytics': ['admin'],
}

/**
 * Pages that exist once, outside every institution section — the public
 * Support Center, reachable signed in or not.
 */
const ABSOLUTE_HREFS = new Set(['/support'])

/** The link for `topic` inside `/section/...`, or null when there is none. */
export function helpHref(topic: HelpTopic, section: string): string | null {
  if (!topic.href) return null
  if (ABSOLUTE_HREFS.has(topic.href)) return topic.href
  const allowed = HREF_SECTIONS[topic.href]
  if (!allowed || !allowed.includes(section)) return null
  return `/${section}${topic.href}`
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'signIn',
    titleKey: 'help.topic.signIn.title',
    answerKey: 'help.topic.signIn.answer',
    keywords: [
      'sign in', 'signin', 'log in', 'login', 'invalid credentials',
      'authentication failed', 'wrong password', 'password is wrong',
      'badge number', 'se connecter', 'connexion', 'mot de passe incorrect',
      'identifiants', 'kwinjira', 'kwinjira muri sisitemu', 'nomero yawe',
    ],
  },
  {
    id: 'firstLogin',
    titleKey: 'help.topic.firstLogin.title',
    answerKey: 'help.topic.firstLogin.answer',
    keywords: [
      'first login', 'first time', 'set password', 'temporary password',
      'issued password', 'change password', 'new password', 'accept policies',
      'agreement', 'premiere connexion', 'mot de passe temporaire',
      'changer le mot de passe', 'politiques', 'shyiraho ijambo',
      'ijambo rishya', 'amategeko',
    ],
  },
  {
    id: 'forgotPassword',
    titleKey: 'help.topic.forgotPassword.title',
    answerKey: 'help.topic.forgotPassword.answer',
    keywords: [
      'forgot password', 'reset password', 'lost password', 'password reset',
      'forgot my password', 'cannot remember', 'cant remember',
      'mot de passe oublie', 'reinitialiser le mot de passe',
      'mot de passe perdu', 'wibagiwe', 'wibagiwe ijambo', 'ntacyubitse ijambo',
    ],
  },
  {
    id: 'mfa',
    titleKey: 'help.topic.mfa.title',
    answerKey: 'help.topic.mfa.answer',
    keywords: [
      'mfa', 'otp', 'totp', 'authenticator', 'verification code',
      'two factor', '2fa', '6 digit', 'six digit', 'google authenticator',
      'code de verification', 'code a 6 chiffres', 'umwirondoro wihamba',
      'kodemeri', 'code yo kwemeza',
    ],
  },
  {
    id: 'navigation',
    titleKey: 'help.topic.navigation.title',
    answerKey: 'help.topic.navigation.answer',
    keywords: [
      'sidebar', 'menu', 'navigate', 'navigation', 'where is', 'find page',
      'how do i get', 'go to page', 'dashboard', 'menu lateral',
      'ou trouver', 'comment aller', 'umwanya', 'kubona ipaji', 'dashboardi',
    ],
  },
  {
    id: 'newCase',
    titleKey: 'help.topic.newCase.title',
    answerKey: 'help.topic.newCase.answer',
    keywords: [
      'new case', 'create case', 'open a case', 'file a case', 'add a case',
      'case form', 'open case', 'report a crime', 'nouvelle affaire',
      'ouvrir une affaire', 'creer une affaire', 'gushyira icyapa',
      'gufungura icyapa', 'icyapa gishya',
    ],
  },
  {
    id: 'addSuspect',
    titleKey: 'help.topic.addSuspect.title',
    answerKey: 'help.topic.addSuspect.answer',
    keywords: [
      'add suspect', 'register suspect', 'new suspect', 'suspect form',
      'add person', 'register person', 'person form', 'create suspect',
      'ajouter un suspect', 'enregistrer un suspect', 'ajouter une personne',
      'kwongera umuntu', 'kwongera umuvandimwe', 'ifomu y umuntu',
    ],
  },
  {
    id: 'personCheck',
    titleKey: 'help.topic.personCheck.title',
    answerKey: 'help.topic.personCheck.answer',
    keywords: [
      'national id', 'nid', 'verify identity', 'identity check',
      'person check', 'face scan', 'scan id', 'check a person',
      'check someone', 'verifier identite', 'verifier une personne',
      'numero national', 'kwerekana umwirondoro', 'nomero y imibare',
      'genzura umuntu',
    ],
  },
  {
    id: 'alerts',
    titleKey: 'help.topic.alerts.title',
    answerKey: 'help.topic.alerts.answer',
    keywords: [
      'alert', 'alerts', 'notification', 'notifications', 'critical',
      'severity', 'warning', 'alarme', 'alerte', 'imyiganiro',
      'amakuru abereka',
    ],
  },
  {
    id: 'reports',
    titleKey: 'help.topic.reports.title',
    answerKey: 'help.topic.reports.answer',
    keywords: [
      'report', 'reports', 'analytics', 'chart', 'charts', 'graph',
      'statistics', 'export', 'pdf', 'date range', 'last 30 days',
      'last 7 days', 'period', 'rapport', 'statistiques', 'graphique',
      'raporo', 'igishushanyo',
    ],
    href: '/analytics',
  },
  {
    id: 'language',
    titleKey: 'help.topic.language.title',
    answerKey: 'help.topic.language.answer',
    keywords: [
      'language', 'languages', 'french', 'kinyarwanda', 'english',
      'translate', 'translation', 'theme', 'dark mode', 'light mode',
      'langue', 'francais', 'changement de langue', 'ururimi',
      'guhindura ururimi', 'umucyo',
    ],
  },
  {
    id: 'session',
    titleKey: 'help.topic.session.title',
    answerKey: 'help.topic.session.answer',
    keywords: [
      'logout', 'log out', 'sign out', 'session', 'timeout', 'idle',
      'expired', 'expires', 'locked out of', 'deconnexion',
      'se deconnecter', 'delai d inactivite', 'gusohoka', 'igihe cyagenyiwe',
    ],
  },
  {
    id: 'support',
    titleKey: 'help.topic.support.title',
    answerKey: 'help.topic.support.answer',
    keywords: [
      'contact', 'administrator', 'support', 'who do i ask',
      'permission', 'access denied', 'forbidden', '403', 'unlock',
      'administrateur', 'contacter', 'aide supplimentaire', 'umuyobozi',
      'ubufasha bwa', 'gufunga konti',
    ],
    href: '/support',
  },
]

/**
 * Small talk the assistant must not botch.
 *
 * "hello" is the very first thing anyone types, and answering it with "I do
 * not have an exact answer" reads as the system being broken. These match
 * before the knowledge base does: they are short, unambiguous, and every
 * reply is a translation key like everything else the assistant says.
 *
 * Rule: phrases only (score >= 6), except the single-word greetings —
 * "hello", "thanks", "bye" and their French/Kinyarwanda twins — which are
 * safe because matching is whole-word. Never add a vague phrase like
 * "help me": it would steal "help me reset my password" from the topic that
 * actually answers it.
 */
export interface HelpChatIntent {
  id: string
  replyKey: TranslationKey
  keywords: string[]
}

export const HELP_CHAT_INTENTS: HelpChatIntent[] = [
  {
    id: 'hello',
    replyKey: 'help.chat.hello',
    keywords: [
      'hello', 'hi', 'hey', 'good morning', 'good afternoon', 'good evening',
      'how are you', 'salut', 'bonjour', 'bonsoir', 'comment allez vous',
      'muraho', 'amakuru', 'habari',
    ],
  },
  {
    id: 'thanks',
    replyKey: 'help.chat.thanks',
    keywords: [
      'thanks', 'thank you', 'cheers', 'appreciate', 'merci',
      'merci beaucoup', 'murakoze', 'urakoze',
    ],
  },
  {
    id: 'bye',
    replyKey: 'help.chat.bye',
    keywords: ['bye', 'goodbye', 'see you', 'au revoir', 'a bientot', 'mwiriwe'],
  },
  {
    id: 'capabilities',
    replyKey: 'help.chat.capabilities',
    keywords: [
      'what can you do', 'what can you help', 'who are you',
      'what should i ask', 'what do you know', 'comment ca marche',
      'dore uri', 'kiyi uri',
    ],
  },
]

/** The best-scoring small-talk intent, or null. Checked before the topics. */
export function matchChatIntent(question: string): HelpChatIntent | null {
  return matchWithKeywords(normaliseQuestion(question), HELP_CHAT_INTENTS)
}

// ── "What does X mean?" ────────────────────────────────────────────────────
//
// The system already explains its own codes — glossary.ts maps every status,
// severity, classification and threat level to a translated sentence, and
// badges across the app hang those sentences in tooltips. The assistant
// reuses them rather than writing its own prose: one reviewed explanation
// per code, in three languages, that cannot drift from the tooltip beside it.
//
// Guarded by a definitional cue, because codes are ordinary words too: an
// operator typing "open a case" must reach the case topic, never a definition
// of the word "open".
const DEFINITION_CUES = [
  'what does', 'what is', 'what are', 'whats the meaning', 'what do you mean',
  'meaning of', 'the meaning of', 'define', 'definition of', 'explain',
  'signification', 'definir', 'expliquer', 'ni iki', 'ni iyo',
]

const GLOSSARY_SOURCES: Glossary[] = [CASE_STATUS, CLASSIFICATION, SUSPECT_STATUS, CUSTODY_STATUS, ALERT_SEVERITY, CLEARANCE, WARRANT_PRIORITY, TRANSIT_STATUS, CONVOCATION_STATUS]

/** `UNDER_INVESTIGATION` -> `under investigation`, so codes match how spoken. */
function codeToPhrase(code: string): string {
  return code.toLowerCase().replace(/_/g, ' ')
}

/**
 * The translation key explaining the first code the question defines, or
 * null. Threat levels are matched only as the full phrase `threat level 3` —
 * a bare digit would fire on every number in every question.
 */
export function matchGlossaryTerm(question: string): TranslationKey | null {
  const text = normaliseQuestion(question)
  if (!text) return null
  if (!DEFINITION_CUES.some(cue => text.includes(cue))) return null

  // Longest phrase first, so "pre trial" wins over any shorter code it
  // contains and the first hit is the most specific question asked.
  const phrases: { phrase: string; key: TranslationKey }[] = []
  for (const source of GLOSSARY_SOURCES) {
    for (const [code, key] of Object.entries(source)) {
      phrases.push({ phrase: codeToPhrase(String(code)), key })
    }
  }
  for (const [level, key] of Object.entries(THREAT_LEVEL)) {
    phrases.push({ phrase: `threat level ${level}`, key })
  }
  phrases.sort((a, b) => b.phrase.length - a.phrase.length)

  for (const { phrase, key } of phrases) {
    if (wordPresent(text, phrase) || text.includes(phrase)) return key
  }
  return null
}

export const HELP_TOPIC_BY_ID: Record<string, HelpTopic> = Object.fromEntries(
  HELP_TOPICS.map(t => [t.id, t]),
)

/**
 * The chips shown under the greeting — the four questions operators actually
 * arrive with: locked out, a form to fill, a person to add, a language to read.
 */
export const HELP_SUGGESTIONS = ['forgotPassword', 'newCase', 'addSuspect', 'language']

/** Lower-case, accent-free, punctuation-free — the form keywords are stored in. */
export function normaliseQuestion(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const wordPresent = (haystack: string, word: string) =>
  haystack === word || haystack.startsWith(word + ' ')
  || haystack.endsWith(' ' + word) || haystack.includes(' ' + word + ' ')

/**
 * Shared scoring for every keyword-matched layer (chat, topics, charts).
 *
 * A multi-word phrase is worth 3 per word — an exact phrase is what the
 * operator meant — a single whole word 2, so "help me reset my password"
 * resolves to the password topic rather than to a generic one. Callers pass
 * an already-normalised question.
 */
export function matchWithKeywords<T extends { keywords: string[] }>(
  text: string, items: T[],
): T | null {
  if (!text) return null
  let best: T | null = null
  let bestScore = 0
  for (const item of items) {
    let score = 0
    for (const kw of item.keywords) {
      const words = kw.split(' ')
      if (words.length > 1) {
        if (text.includes(kw)) score = Math.max(score, words.length * 3)
      } else if (wordPresent(text, kw)) {
        score = Math.max(score, 2)
      }
    }
    if (score > bestScore) {
      bestScore = score
      best = item
    }
  }
  return bestScore >= 2 ? best : null
}

/**
 * Best-scoring topic for a free-text question, or null when nothing scores.
 */
export function matchHelpTopic(question: string): HelpTopic | null {
  return matchWithKeywords(normaliseQuestion(question), HELP_TOPICS)
}
