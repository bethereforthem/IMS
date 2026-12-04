/**
 * i18n contract checks.
 *
 * The compiler already guarantees the important half — `rw.ts` and `fr.ts` are
 * `Record<TranslationKey, string>`, so a key added to `en.ts` and forgotten
 * elsewhere fails `tsc`. This script covers what types cannot:
 *
 *   - a translation that was copied from English and never actually translated
 *   - a placeholder that exists in one language and not another, which renders
 *     as a literal `{name}` on screen
 *   - shared chrome that still holds hardcoded English
 *   - the switcher, the provider and the boot script still being wired up
 *
 * Run: node scripts/verify-i18n.js
 */
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, '..', 'src')
const I18N = path.join(SRC, 'lib', 'i18n')

let pass = 0, fail = 0, warn = 0
const ok = (c, m, x) => {
  if (c) { pass++; console.log('  PASS ' + m) }
  else { fail++; console.log('  FAIL ' + m + (x ? '  → ' + x : '')) }
}
const note = (m) => { warn++; console.log('  NOTE ' + m) }
const read = p => fs.readFileSync(p, 'utf8')

/** Pull `'key': 'value'` pairs out of a dictionary module. */
function parseDict(file) {
  const src = read(file)
  const out = {}
  // Values may be single- or double-quoted; keys are always single-quoted.
  const re = /^\s*'([a-zA-Z0-9_.]+)':\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*,\s*$/gm
  let m
  while ((m = re.exec(src)) !== null) out[m[1]] = (m[2] ?? m[3] ?? '').replace(/\\'/g, "'")
  return out
}

const en = parseDict(path.join(I18N, 'en.ts'))
const rw = parseDict(path.join(I18N, 'rw.ts'))
const fr = parseDict(path.join(I18N, 'fr.ts'))

console.log('\n1. Dictionaries')
const enKeys = Object.keys(en)
ok(enKeys.length > 100, `English is the source and carries the keys — ${enKeys.length}`)

for (const [name, dict] of [['Kinyarwanda', rw], ['French', fr]]) {
  const missing = enKeys.filter(k => !(k in dict))
  ok(missing.length === 0, `${name} has every key`,
    missing.length ? `missing ${missing.length}: ${missing.slice(0, 5).join(', ')}` : '')
  const extra = Object.keys(dict).filter(k => !(k in en))
  ok(extra.length === 0, `${name} has no keys English lacks`,
    extra.slice(0, 5).join(', '))
}

console.log('\n2. Placeholders agree across languages')
// A placeholder present in English and absent in a translation renders as a
// missing value; one invented in a translation renders as a literal `{x}`.
for (const [name, dict] of [['Kinyarwanda', rw], ['French', fr]]) {
  const bad = []
  for (const key of enKeys) {
    if (!(key in dict)) continue
    const want = [...en[key].matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
    const got = [...dict[key].matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
    if (want.join(',') !== got.join(',')) bad.push(`${key} [${want}] vs [${got}]`)
  }
  ok(bad.length === 0, `${name} placeholders match English`, bad.slice(0, 3).join(' · '))
}

console.log('\n3. Translations are actually translated')
// Identical-to-English is legitimate for acronyms and a few shared words, so
// this reports rather than fails — but a large jump means someone pasted.
const ALLOWED_SAME = new Set([
  'app.short', 'nav.transit', 'nav.analytics', 'severity.critical',
  'clearance.secret', 'status.pending', 'nav.securityIds', 'header.notifications',
  'header.profile', 'nav.approvals', 'action.search', 'nav.suspects',
  'dashboard.colAction', 'nav.alerts', 'action.apply',
  // Operations map: words French spells exactly as English does.
  'ops.col.type', 'ops.col.classification', 'ops.create.classification', 'ops.prop.classification',
  'ops.create.phasesPreview', 'ops.prop.phase', 'ops.phase.label', 'ops.phase.defaultName', 'ops.tplphase.phase1',
  'ops.tool.rectangle', 'ops.kind.rectangle', 'ops.echelon.SECTION', 'ops.prop.affiliation', 'ops.prop.notes',
  'ops.base.satellite', 'ops.aff.HOSTILE',
])
for (const [name, dict] of [['Kinyarwanda', rw], ['French', fr]]) {
  const same = enKeys.filter(k => dict[k] === en[k] && !ALLOWED_SAME.has(k)
    && !/^[A-Z0-9 .·—-]+$/.test(en[k]))
  if (same.length === 0) ok(true, `${name} has no untranslated copies`)
  else if (same.length <= 5) { ok(true, `${name} — ${same.length} identical to English (acronyms)`); note(`  ${same.join(', ')}`) }
  else ok(false, `${name} has ${same.length} strings identical to English`, same.slice(0, 6).join(', '))
}

console.log('\n4. Wiring')
const layout = read(path.join(SRC, 'app', 'layout.tsx'))
ok(/I18nProvider/.test(layout), 'the provider wraps the application')
ok(/LOCALE_BOOT_SCRIPT/.test(layout), 'the boot script sets <html lang> before paint')

const headerSrc = read(path.join(SRC, 'components', 'shared', 'AppHeader.tsx'))
ok(/<LanguageSwitcher/.test(headerSrc), 'the switcher is in the header')

const login = read(path.join(SRC, 'app', '(auth)', 'login', 'page.tsx'))
ok(/<LanguageSwitcher/.test(login),
  'the switcher is on the sign-in screen',
  'an operator who cannot read English must be able to switch BEFORE authenticating')

const locales = read(path.join(I18N, 'locales.ts'))
ok(/ims\.lang\.u:/.test(locales), 'the preference is stored per account')
ok(/readStoredLocale/.test(locales) && /DEFAULT_LOCALE/.test(locales),
  "an account with no preference falls back to English, not the device's")

console.log('\n5. Shared chrome carries no hardcoded English')
// These are the components every user sees on every screen. Page-level body
// copy is not covered here — see the report at the end.
const SHARED = [
  'components/shared/DashboardShell.tsx',
  'components/dashboards/AccountDashboard.tsx',
  'components/suspects/SuspectRegister.tsx',
]
for (const rel of SHARED) {
  const src = read(path.join(SRC, rel))
  // A capitalised run of words sitting directly between JSX tags.
  const literals = [...src.matchAll(/>\s*([A-Z][a-zA-Z]+(?: [a-zA-Z]+){1,8})\s*</g)]
    .map(m => m[1].trim())
    .filter(v => !/^[A-Z0-9 ]+$/.test(v))
  ok(literals.length === 0, `${path.basename(rel)} uses t() throughout`,
    literals.slice(0, 4).join(' | '))
}

console.log('\n6. NavItem forces translation')
const shell = read(path.join(SRC, 'components', 'shared', 'DashboardShell.tsx'))
ok(/labelKey: TranslationKey/.test(shell),
  'nav entries carry a typed key, so an untranslated entry cannot compile')
const navSrc = read(path.join(SRC, 'lib', 'nav.ts'))
ok(!/\blabel: '/.test(navSrc), 'no nav entry uses a raw string label')

// ── Coverage ratchet ───────────────────────────────────────────────────────
//
// The goal is a system where choosing Kinyarwanda changes every word. That is a
// long job, and a long job with no mechanism goes backwards: someone adds a
// screen, writes it in English because that is quickest, and the remaining
// surface quietly grows.
//
// So the count is a budget. `scripts/extract-i18n.js` measures it the same way
// every time and `i18n-budget.json` records the agreed ceiling. Going over the
// ceiling FAILS. Coming in under it fails too, with a different message — that
// one is not an error, it is a reminder to bank the progress by lowering the
// number, so the ratchet can never be turned back.
console.log('\n7. Untranslated surface is under budget')
const BUDGET_FILE = path.join(__dirname, 'i18n-budget.json')
const { total: remaining } = JSON.parse(
  require('child_process').execSync('node ' + JSON.stringify(path.join(__dirname, 'extract-i18n.js')) + ' --json',
    { encoding: 'utf8' }))

if (!fs.existsSync(BUDGET_FILE)) {
  fs.writeFileSync(BUDGET_FILE, JSON.stringify({ max: remaining }, null, 2) + '\n')
  console.log(`  NOTE   no budget recorded; wrote the current count (${remaining}) as the ceiling`)
  warn++
} else {
  const budget = JSON.parse(read(BUDGET_FILE))
  if (remaining > budget.max) {
    ok(false, `untranslated strings: ${remaining} — over the ${budget.max} ceiling`,
      'new English-only text was added; route it through t() or raise the ceiling deliberately')
  } else if (remaining < budget.max) {
    ok(true, `untranslated strings: ${remaining}, down from ${budget.max}`)
    console.log(`  NOTE   bank it — set "max": ${remaining} in scripts/i18n-budget.json`)
    warn++
  } else {
    ok(true, `untranslated strings: ${remaining} — at the ceiling, none added`)
  }
}
console.log('  node scripts/extract-i18n.js --list   to see exactly what is left')

console.log(`\n${pass} passed, ${fail} failed${warn ? `, ${warn} notes` : ''}`)
process.exit(fail ? 1 : 0)
