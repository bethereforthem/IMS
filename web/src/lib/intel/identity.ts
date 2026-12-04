import { createHash } from 'crypto'
import type { QueryKind } from './types'

// ---------------------------------------------------------------------------
// Identifier normalization + entity resolution primitives
//
// Two records refer to the same real-world thing only if their *normalized*
// identifiers agree. Everything that resolves entities routes through this file
// so that "0788 123 456", "+250788123456" and "250-788-123-456" collapse to one
// phone node instead of three.
//
// These functions are deliberately conservative. A normalizer that returns null
// produces no link at all, which is the correct failure mode here: a missed
// connection is an investigative gap, a wrong connection is a wrong person.
// ---------------------------------------------------------------------------

/** Strip diacritics and collapse whitespace. Rwandan names are often typed both ways. */
export function deaccent(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

// ── Phone ──────────────────────────────────────────────────────────────────

/**
 * Rwandan MSISDN → canonical 9-digit national form (e.g. '788123456').
 *
 * Accepts +250…, 250…, 0…, and bare 9-digit input. Anything that cannot be a
 * Rwandan subscriber number is returned as a digits-only string when it is long
 * enough to be a phone number at all, so foreign numbers still resolve against
 * themselves — they just don't get the +250 treatment.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  let d = String(raw).replace(/\D/g, '')
  if (!d) return null

  // Drop Rwandan country code / trunk prefix
  if (d.length === 12 && d.startsWith('250')) d = d.slice(3)
  else if (d.length === 13 && d.startsWith('0250')) d = d.slice(4)
  else if (d.length === 10 && d.startsWith('0')) d = d.slice(1)

  // A Rwandan subscriber number is 9 digits (mobile 7x…, landline 25x…)
  if (d.length === 9) return d

  // Keep foreign / partial numbers only when they are plausibly phone-length.
  // Below 7 digits the false-match rate is unacceptable (dates, amounts, ages).
  if (d.length >= 7 && d.length <= 15) return d
  return null
}

/** Pretty form for display: 078 812 3456 style grouping. */
export function formatPhone(normalized: string): string {
  if (normalized.length === 9) {
    return `0${normalized.slice(0, 2)} ${normalized.slice(2, 5)} ${normalized.slice(5)}`
  }
  return normalized
}

// ── Email ──────────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null
  const e = String(raw).trim().toLowerCase()
  return EMAIL_RE.test(e) ? e : null
}

// ── National ID / passport ─────────────────────────────────────────────────

/**
 * Rwandan NID is 16 digits. The system never stores the plaintext — only
 * SHA-256 of the digits-only string (`suspects.national_id_hash`). This mirrors
 * that convention exactly so intel lookups match existing rows.
 */
export function normalizeNid(raw: string | null | undefined): string | null {
  if (!raw) return null
  const d = String(raw).replace(/\D/g, '')
  return d.length >= 8 ? d : null
}

export function hashNid(digits: string): string {
  return createHash('sha256').update(digits).digest('hex')
}

/** Masked form — the only NID representation that may ever reach a response. */
export function maskNid(digits: string): string {
  return `••••••••••••${digits.slice(-4)}`
}

export function normalizePassport(raw: string | null | undefined): string | null {
  if (!raw) return null
  const p = String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  // Passport numbers are alphanumeric and must contain at least one letter,
  // otherwise it is an NID that lost its formatting.
  if (p.length < 6 || p.length > 12) return null
  return /[A-Z]/.test(p) ? p : null
}

// ── Vehicle registration ───────────────────────────────────────────────────

/**
 * Rwandan civilian plates are 3 letters + 3 digits + 1 letter (e.g. RAB 123 C).
 * Government/defence series (GR, RDF, RNP, IT, CD…) use their own layouts, so
 * a second, looser pattern covers those.
 */
const PLATE_CIVILIAN = /\b(R[A-Z]{2})[\s-]?(\d{3})[\s-]?([A-Z])\b/gi
const PLATE_OFFICIAL = /\b(GR|CD|IT|UN|RDF|RNP|RIB)[\s-]?(\d{2,5})[\s-]?([A-Z]?)\b/gi

export function normalizePlate(raw: string | null | undefined): string | null {
  if (!raw) return null
  const p = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (p.length < 5 || p.length > 10) return null
  if (/^R[A-Z]{2}\d{3}[A-Z]$/.test(p)) return p
  if (/^(GR|CD|IT|UN|RDF|RNP|RIB)\d{2,5}[A-Z]?$/.test(p)) return p
  return null
}

/**
 * Pull every plate-shaped token out of a block of free text.
 *
 * There is no vehicle column anywhere in the schema — vehicles are recorded in
 * prose (`suspects.notes`, exhibit descriptions, the `properties` field of a
 * civil profile). Extracting them is the only way to satisfy the vehicle-node
 * requirement without adding a duplicate store, and it stays traceable because
 * the surrounding record is kept as the provenance.
 */
export function extractPlates(text: string | null | undefined): string[] {
  if (!text) return []
  const out = new Set<string>()
  for (const re of [PLATE_CIVILIAN, PLATE_OFFICIAL]) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const plate = normalizePlate(m[0])
      if (plate) out.add(plate)
    }
  }
  return [...out]
}

/** Pull phone-shaped tokens out of free text (same rationale as extractPlates). */
export function extractPhones(text: string | null | undefined): string[] {
  if (!text) return []
  const out = new Set<string>()
  const re = /(?:\+?250[\s-]?)?0?7[\s-]?\d{1}[\s-]?\d{3}[\s-]?\d{3}\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const p = normalizePhone(m[0])
    if (p && p.startsWith('7')) out.add(p)
  }
  return [...out]
}

// ── Names ──────────────────────────────────────────────────────────────────

const NAME_NOISE = new Set([
  'MR', 'MRS', 'MS', 'DR', 'PROF', 'HON', 'SGT', 'INSP', 'CPL', 'CAPT', 'COL',
  'MAJ', 'LT', 'GEN', 'OFFICER', 'THE', 'AND', 'OF',
])

/**
 * Words that mean "we do not know who this is".
 *
 * These are not names and must never become a name key. Without this guard the
 * whole system collapses every unidentified person in every case file onto one
 * node — a report person recorded as "Unknown (under identification)" in a RIB
 * file and another in an RNP file would resolve to the same entity and the
 * graph would assert that two different investigations share a suspect. That is
 * precisely the wrong-person link entity resolution exists to prevent, so a
 * name containing any of these tokens yields no key at all and the record
 * simply does not participate in name-based matching.
 */
const PLACEHOLDER_NAMES = new Set([
  'UNKNOWN', 'UNIDENTIFIED', 'UNNAMED', 'ANONYMOUS', 'IDENTIFICATION',
  'UNDISCLOSED', 'WITHHELD', 'PENDING', 'NONE', 'NIL', 'TBD', 'TBC',
  // 'DOE' covers "John Doe"; 'JOHN' is deliberately absent because it is a
  // real given name on its own.
  'DOE',
])

/**
 * Canonical name key used for entity resolution.
 *
 * Rwandan records are inconsistent about order — "MUKABARISA Chantal" and
 * "Chantal MUKABARISA" are the same person — so tokens are sorted. Diacritics
 * and punctuation are stripped, and honorifics dropped.
 *
 * Returns null for placeholder names — see PLACEHOLDER_NAMES.
 */
export function nameKey(raw: string | null | undefined): string | null {
  if (!raw) return null
  const tokens = deaccent(String(raw))
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 1 && !NAME_NOISE.has(t))
  if (tokens.length === 0) return null
  if (tokens.some(t => PLACEHOLDER_NAMES.has(t))) return null
  return tokens.sort().join(' ')
}

/** Token set for partial/fuzzy comparison. */
export function nameTokens(raw: string | null | undefined): string[] {
  const k = nameKey(raw)
  return k ? k.split(' ') : []
}

/** Levenshtein distance, capped — used only for short name tokens. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    prev = cur
  }
  return prev[b.length]
}

/**
 * Name similarity in 0–1.
 *
 * Jaccard over sorted tokens, with near-miss tokens (edit distance 1 on tokens
 * of 5+ characters) counted as matches so that transliteration variants —
 * "MUKABARISA" / "MUKABALISA", the r/l alternation that is extremely common in
 * Kinyarwanda records — still resolve. Below `FUZZY_MIN` nothing is linked.
 */
export function nameSimilarity(a: string, b: string): number {
  const ta = nameTokens(a)
  const tb = nameTokens(b)
  if (!ta.length || !tb.length) return 0

  const setB = new Set(tb)
  let matched = 0
  for (const t of ta) {
    if (setB.has(t)) { matched++; continue }
    if (t.length >= 5) {
      for (const u of tb) {
        if (Math.abs(u.length - t.length) <= 1 && u.length >= 5 && levenshtein(t, u) === 1) {
          matched += 0.85
          break
        }
      }
    }
  }
  const union = new Set([...ta, ...tb]).size
  return union === 0 ? 0 : Math.min(1, matched / union)
}

/** Threshold below which two names are never treated as the same person. */
export const FUZZY_MIN = 0.6

// ── Location ───────────────────────────────────────────────────────────────

/**
 * Canonical key for an administrative location.
 *
 * Village names repeat across the country, so the key always carries the whole
 * chain it was given. A village-level key and a district-level key for the same
 * place are deliberately distinct nodes — merging them would invent precision
 * the source record never had.
 */
export function locationKey(parts: {
  province?: string | null
  district?: string | null
  sector?: string | null
  cell?: string | null
  village?: string | null
}): string | null {
  const chain = [parts.province, parts.district, parts.sector, parts.cell, parts.village]
    .map(p => (p ? deaccent(String(p)).trim().toUpperCase() : ''))
    .filter(Boolean)
  return chain.length ? chain.join(' / ') : null
}

/** Free-text place (e.g. `cases.location_name`) → comparable key. */
export function placeKey(raw: string | null | undefined): string | null {
  if (!raw) return null
  const k = deaccent(String(raw)).trim().toUpperCase().replace(/[^A-Z0-9\s/]/g, ' ').replace(/\s+/g, ' ').trim()
  return k.length >= 3 ? k : null
}

/** Round GPS to ~11 m so repeated readings of one place collapse to one node. */
export function geoKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`
}

// ── Query classification ───────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}(-\d{2})?$/
const CASE_REF_RE = /^RWA-[A-Z]{3,4}-\d{4}-\d{3,6}$/i
const IMS_REF_RE = /^RWA-IMS-\d{4}-\d{3,6}$/i

/**
 * Decide which lookups a raw query string should drive.
 *
 * A query can legitimately be several kinds at once ("0788123456" is a phone
 * but a 16-digit string is an NID), so this returns every plausible kind rather
 * than forcing a single guess — the search route runs all of them and merges.
 */
export function classifyQuery(raw: string): QueryKind[] {
  const q = raw.trim()
  if (!q) return []
  const kinds: QueryKind[] = []

  if (IMS_REF_RE.test(q)) kinds.push('ims_reference')
  if (CASE_REF_RE.test(q) && !IMS_REF_RE.test(q)) kinds.push('case_reference')
  if (DATE_RE.test(q)) kinds.push('date')
  if (normalizeEmail(q)) kinds.push('email')
  if (normalizePlate(q)) kinds.push('vehicle')

  const digits = q.replace(/\D/g, '')
  const mostlyDigits = digits.length >= q.replace(/\s/g, '').length - 3

  if (mostlyDigits && digits.length >= 8) {
    // 16 digits is the Rwandan NID length; 9–12 is phone territory. Both are
    // offered when the length is ambiguous rather than picking one.
    if (digits.length >= 13) kinds.push('nid')
    else {
      if (normalizePhone(q)) kinds.push('phone')
      kinds.push('nid')
    }
  }

  if (normalizePassport(q)) kinds.push('passport')

  // Any query with letters is also a candidate name / location / free text.
  if (/[a-z]/i.test(q)) {
    if (!kinds.includes('ims_reference') && !kinds.includes('case_reference')) {
      kinds.push('name')
      kinds.push('location')
    }
  }
  if (kinds.length === 0) kinds.push('free')
  return kinds
}
