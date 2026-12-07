#!/usr/bin/env node
/**
 * Every user-facing English string that is not going through t().
 *
 * `verify-i18n.js` answers "is the dictionary consistent?". This answers the
 * other question — "how much of the application is still English-only, and
 * exactly where?" — because the goal is a system where choosing Kinyarwanda
 * changes every word, and you cannot finish a job you cannot enumerate.
 *
 * It exists as a real script rather than a one-off because the number only
 * means something if it is measured the same way every time. `verify-i18n.js`
 * reads the count this produces and fails the build when it goes UP, so the
 * remaining surface can shrink and never grow.
 *
 * WHAT COUNTS AS USER-FACING. Not every string in a .tsx file is prose. Enum
 * codes (`TOP_SECRET`), Tailwind classes, ids, URLs and single lowercase words
 * are excluded — they are wire format, not language. What is included is
 * anything a person reads: JSX text, placeholders, aria-labels, titles, the
 * `label`/`description`/`content`/`sub` props this codebase uses for its cards
 * and tooltips, toast and confirm-dialog copy, and the string tables that back
 * status badges.
 *
 * FALSE POSITIVES ARE THE POINT. It is better to list a string that turns out
 * to be internal than to report a smaller, comfortable number and ship a
 * half-translated screen. Anything genuinely not user-facing belongs in
 * IGNORE below, with a reason.
 *
 *   node scripts/extract-i18n.js            summary by file
 *   node scripts/extract-i18n.js --list     every string, with file and line
 *   node scripts/extract-i18n.js --json     machine-readable, for the ratchet
 */
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, '..', 'src')

/**
 * Paths whose strings are not user-facing prose.
 *
 * `lib/i18n` is the dictionary itself. `lib/countries.ts` is the ISO country
 * list, which is data with its own official translations rather than product
 * copy. The PDF builders emit documents whose language is fixed by the form
 * they reproduce — a custody record is a legal instrument, and translating its
 * headings would make it a different document.
 */
const IGNORE = [
  path.join('lib', 'i18n'),
  path.join('lib', 'countries.ts'),
  // Credential constants, not copy. `Password@123` matches the `table` pattern
  // below purely because it starts with a capital followed by a lower-case
  // letter — it is a value a user types, never a sentence they read. The file is
  // exempt rather than the pattern loosened, and it is kept deliberately empty
  // of anything else so nothing real can hide behind this entry.
  path.join('lib', 'credentials.ts'),
  path.join('lib', 'custody-pdf.ts'),
  path.join('lib', 'intel-report-pdf.ts'),
  path.join('lib', 'report-pdf.ts'),
  path.join('lib', 'pdf-chrome.ts'),
  path.join('lib', 'pdf-fonts.ts'),
  // Verification panel printed on those same PDFs: part of the fixed document
  // form, like the builders above. The public verify page itself is translated.
  path.join('lib', 'pdf-security.ts'),
]

const PATTERNS = [
  ['jsx', /(?:^|>)[ \t]*([A-Z][^<>{}\n]{2,160}?)[ \t]*(?:<|$)/gm],
  ['placeholder', /placeholder=["']([^"']{3,240})["']/g],
  ['aria-label', /aria-label=["']([^"']{3,240})["']/g],
  ['title', /\btitle=["']([^"']{3,240})["']/g],
  ['label', /\blabel=["']([^"']{3,240})["']/g],
  ['description', /\bdescription=["']([^"']{3,480})["']/g],
  ['content', /\bcontent=["']([^"']{3,480})["']/g],
  ['busyLabel', /\bbusyLabel=["']([^"']{3,240})["']/g],
  ['sub', /\bsub=["']([^"']{3,240})["']/g],
  ['hint', /\bhint=["']([^"']{3,480})["']/g],
  ['toast', /notify(?:Success|Error|Info)\(\s*[^,)]*?['"]([^'"]{4,240})['"]/g],
  ['dialog', /\b(?:title|message|confirmLabel)\s*:\s*['"]([^'"]{4,360})['"]/g],
  ['table', /['"]([A-Z][a-z][^'"\n]{6,360})['"]/g],
]

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    // Tests are never shown to anyone: their strings are assertions and fixtures, and
    // counting them let a test file push the budget over with no UI change at all.
    if (e.isDirectory()) { if (e.name !== '__tests__') walk(p, out) }
    else if (/\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

/**
 * Blank out everything that is not shippable text, keeping the byte offsets so
 * reported line numbers still point at the real source.
 *
 * Comments and import lists are the two big sources of false positives, and a
 * false positive here is not harmless: the count is a build gate, so a number
 * inflated by JSDoc prose and `import { AlertTriangle, Bell } from …` would
 * make the ratchet meaningless and the remaining work look larger than it is.
 */
function stripNonText(src) {
  const blank = m => ' '.repeat(m.length)
  return src
    .replace(/\/\*[\s\S]*?\*\//g, blank)                 // block comments
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p) => p + blank(m.slice(p.length)))
    .replace(/^import[\s\S]*?from\s+['"][^'"]*['"]/gm, blank)
    .replace(/^import\s*\{[\s\S]*?\}\s*$/gm, blank)      // multi-line import body
    .replace(/^export\s*\{[\s\S]*?\}[^\n]*/gm, blank)
}

/** Does this read like something a person is meant to read? */
function isProse(raw) {
  const s = raw.trim()
  if (s.length < 3 || !/[a-zA-Z]/.test(s)) return false
  if (/^[A-Z0-9_]+$/.test(s)) return false                      // enum code
  if (/^[a-z][a-z-]*$/.test(s)) return false                    // slug / id
  // A translation key — `glossary.caseStatus.open`. These are the opposite of
  // untranslated text: they are the reference to the translation.
  if (/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(s)) return false
  if (/^(https?:|\/|#|rgb|var\(|@|\.\/|\.\.\/)/.test(s)) return false
  if (/^[\d\s.,:/•·—-]+$/.test(s)) return false
  // A Tailwind class list: several tokens, all of them class-shaped.
  const toks = s.split(/\s+/)
  if (toks.length > 1 && toks.every(t => /^[a-z0-9:[\]/._-]+$/.test(t))) return false
  // Source code that the JSX-text pattern swept up: an object entry, an array
  // index, a bare identifier list. Real prose in JSX carries no straight quotes
  // or brackets — an apostrophe is written `&apos;` there.
  if (/['"[\]]/.test(s)) return false
  if (/^\w+\s*[:=]/.test(s)) return false
  return toks.length >= 2 || s.length >= 12
}

function scan() {
  const byFile = new Map()
  for (const abs of walk(SRC)) {
    const rel = path.relative(SRC, abs)
    if (IGNORE.some(p => rel === p || rel.startsWith(p + path.sep))) continue
    const raw = fs.readFileSync(abs, 'utf8')
    const src = stripNonText(raw)
    const lineAt = i => src.slice(0, i).split('\n').length

    const hits = new Map()   // string -> first line seen
    for (const [kind, re] of PATTERNS) {
      re.lastIndex = 0
      let m
      while ((m = re.exec(src))) {
        const v = m[1].trim()
        if (!isProse(v)) continue
        if (!hits.has(v)) hits.set(v, { line: lineAt(m.index), kind })
      }
    }
    if (hits.size) {
      byFile.set(rel, {
        uses: /useTranslation\(\)/.test(src),
        hits: [...hits.entries()].map(([text, meta]) => ({ text, ...meta })),
      })
    }
  }
  return byFile
}

const byFile = scan()
const total = [...byFile.values()].reduce((n, f) => n + f.hits.length, 0)

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total, files: byFile.size }, null, 2))
  process.exit(0)
}

const rows = [...byFile.entries()].sort((a, b) => b[1].hits.length - a[1].hits.length)

if (process.argv.includes('--list')) {
  for (const [rel, f] of rows) {
    console.log('\n' + rel + (f.uses ? '   (already calls t())' : ''))
    for (const h of f.hits) {
      console.log(`  ${String(h.line).padStart(5)}  [${h.kind}] ${h.text}`)
    }
  }
}

const partial = rows.filter(([, f]) => f.uses).length
console.log('\nUntranslated user-facing strings')
console.log('  ' + total + ' strings across ' + byFile.size + ' files')
console.log('  ' + partial + ' of those files already call t() but still hold literals')
console.log('\nLargest remaining:')
for (const [rel, f] of rows.slice(0, 20)) {
  console.log('  ' + String(f.hits.length).padStart(4) + '  ' + (f.uses ? 't ' : '  ') + rel)
}
console.log('\n  node scripts/extract-i18n.js --list   to see every string')
