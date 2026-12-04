#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * verify-header.js — the global header contract.
 *
 *   node web/scripts/verify-header.js
 *
 * The property under test: **every user of every institution gets the same
 * header, and it never invents anything.**
 *
 * Offline and fast. It checks the things that break silently — a crest missing
 * for one institution, a placeholder phone number that reached main, the theme
 * escape hatch being dropped from the logo tile so crests turn into black
 * squares in light mode.
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const WEB = path.join(__dirname, '..')
const SRC = path.join(WEB, 'src')

let pass = 0, fail = 0
const failures = []
const ok = (n, d = '') => { pass++; console.log(`  \x1b[32mPASS\x1b[0m ${n}${d ? `  — ${d}` : ''}`) }
const bad = (n, d = '') => { fail++; failures.push(`${n}${d ? ` — ${d}` : ''}`); console.log(`  \x1b[31mFAIL\x1b[0m ${n}${d ? `  — ${d}` : ''}`) }
const check = (c, n, d = '') => { c ? ok(n, d) : bad(n, d); return !!c }
const read = p => fs.readFileSync(p, 'utf8')
const section = t => console.log(`\n\x1b[1m${t}\x1b[0m`)

// ── 1. crests ────────────────────────────────────────────────────────────────

section('1. Institution crests')

const manifestPath = path.join(SRC, 'generated', 'logo-manifest.json')
if (!check(fs.existsSync(manifestPath), 'logo manifest exists', 'run: npm run logos')) {
  finish()
}
const manifest = JSON.parse(read(manifestPath))

// Every institution src/lib/rbac.ts can resolve a user into. SYSTEM has no
// crest of its own and legitimately falls back to the national symbol.
const INSTITUTIONS = ['NISS', 'RNP', 'RIB', 'RDF', 'RCS', 'VILLAGE_LEADER', 'INTERNATIONAL']

check(!!manifest.logos.rwanda, 'the national symbol is published',
  manifest.logos.rwanda?.src)

for (const inst of INSTITUTIONS) {
  const entry = manifest.logos[inst]
  if (!entry) {
    // Not fatal — the header renders a wordmark — but it is a visible gap for
    // every user of that institution, so it must be reported, not tolerated.
    bad(`${inst} has a crest`, 'falls back to a wordmark; add the file to "IMS logos/" and run npm run logos')
    continue
  }
  const file = path.join(WEB, 'public', entry.src.replace(/^\//, ''))
  check(fs.existsSync(file), `${inst} crest is published to public/`, entry.src)
}

// The published files must actually be the ones the manifest names.
for (const [key, entry] of Object.entries(manifest.logos)) {
  const file = path.join(WEB, 'public', entry.src.replace(/^\//, ''))
  if (!fs.existsSync(file)) continue
  check(fs.statSync(file).size > 0, `${key} crest is non-empty`)
}

if ((manifest.warnings || []).length) {
  console.log('\n  \x1b[33mAsset warnings\x1b[0m (reported by npm run logos):')
  for (const w of manifest.warnings) console.log(`    - ${w}`)
}

// ── 2. no invented contact details ───────────────────────────────────────────

section('2. Contact information is real or absent')

const branding = read(path.join(SRC, 'lib', 'branding.ts'))
const channelsBlock = branding.match(/CONTACT_CHANNELS[^=]*=\s*\[([\s\S]*?)\n\]/)
const body = channelsBlock ? channelsBlock[1] : ''
const entries = body.split('\n').filter(l => /^\s*\{/.test(l))

check(true, 'contact slot is declared', `${entries.length} channel(s) configured`)

// A national security system must never display a contact that routes nowhere.
const PLACEHOLDER = /XXX|TODO|FIXME|example\.com|555[- ]?\d{4}|123456789|000 000 000|lorem/i
const offending = entries.filter(l => PLACEHOLDER.test(l))
check(offending.length === 0, 'no placeholder contact details are configured',
  offending.join(' | ').slice(0, 160))

if (entries.length === 0) {
  console.log('  \x1b[36mINFO\x1b[0m  contact slot is empty — the header hides it. Fill CONTACT_CHANNELS in src/lib/branding.ts when real details are known.')
}

// ── 3. the header contract ───────────────────────────────────────────────────

section('3. Header renders the required elements')

const header = read(path.join(SRC, 'components', 'shared', 'AppHeader.tsx'))
check(header.includes('RWANDA_SYMBOL'), 'header renders the national symbol')
check(header.includes('institutionBrand'), 'header resolves the institution crest by institution')
check(header.includes('SYSTEM_NAME'), 'header renders the system name')
check(header.includes('hasContactInfo'), 'header renders the contact slot conditionally')
check(header.includes('NotificationBell'), 'header has a notification control')
check(header.includes('ProfileMenu'), 'header has a profile control')
check(header.includes('ThemeToggle'), 'header retains the theme toggle')

// No per-institution branching: the whole point is that the header is identical
// everywhere and varies only through branding.ts.
const branchy = /if\s*\(\s*(user\.)?institution\s*===|institution\s*===\s*['"]RNP['"]/.test(header)
check(!branchy, 'header contains no per-institution branching',
  'institution-specific values must come from lib/branding.ts')

const shell = read(path.join(SRC, 'components', 'shared', 'DashboardShell.tsx'))
check(shell.includes('<AppHeader'), 'the shared shell renders the global header')
check(/flex h-screen flex-col/.test(shell),
  'the shell stacks the header above the sidebar (full-width banner)')

// Below `lg` the sidebar is a fixed overlay offset by `top-N`, which has to
// clear the header's own `h-N`. The two are coupled by hand in separate files
// and drift silently: the only symptom is the top of the sidebar sliding under
// the header, or a gap under it, which nothing else here would catch.
const headerH = stripComments(header).match(/<header[^>]*\bclassName="[^"]*?\bh-(\d+)\b/)
const asideTop = stripComments(shell).match(/\btop-(\d+)\b[^'"]*lg:static/)
if (check(!!headerH && !!asideTop, 'header height and sidebar offset are both declared')) {
  check(headerH[1] === asideTop[1],
    'mobile sidebar offset matches the header height',
    `AppHeader is h-${headerH[1]}, DashboardShell offsets the sidebar by top-${asideTop[1]}`)
}

// ── 4. profile menu destinations exist ───────────────────────────────────────

section('4. Profile menu destinations')

const menu = read(path.join(SRC, 'components', 'shared', 'ProfileMenu.tsx'))
check(menu.includes('"/profile"') || menu.includes("'/profile'") || menu.includes('href="/profile"'),
  'profile menu links to /profile')
check(menu.includes('href="/settings"'), 'profile menu links to /settings')
check(/Sign Out/i.test(menu), 'profile menu offers sign out')

const account = path.join(SRC, 'app', '(dashboard)', '(account)')
check(fs.existsSync(path.join(account, 'profile', 'page.tsx')), '/profile page exists')
check(fs.existsSync(path.join(account, 'settings', 'page.tsx')), '/settings page exists')
check(fs.existsSync(path.join(account, 'layout.tsx')), 'account pages have a layout')

// ── 5. theme correctness ─────────────────────────────────────────────────────

section('5. Theme safety')

const logoMark = read(path.join(SRC, 'components', 'shared', 'LogoMark.tsx'))
// Crests render as artwork alone. The white tile that used to sit behind them
// existed only because the national symbol was an opaque JPEG; it is an SVG with
// real alpha now, so the tile is gone and must not come back — a plaque behind a
// transparent crest is exactly the "logo in a box" look this removed.
// Negative checks run over code with comments stripped, so LogoMark's own
// docblock (which names the classes it no longer uses) cannot trip them.
const logoMarkCode = stripComments(logoMark)
check(!/bg-\[#ffffff\]/i.test(logoMarkCode),
  'crest renders with no white tile behind it')
check(!/\bbg-white\b/.test(logoMarkCode),
  'crest tile does not use tokenised bg-white')
check(!/\bring-\w/.test(logoMarkCode),
  'crest has no ring/plaque outline')

// Every published crest must carry real transparency, or removing the tile just
// trades a white plaque for a white rectangle baked into the pixels.
for (const [key, entry] of Object.entries(manifest.logos)) {
  check(/\.(png|svg|webp)$/i.test(entry.src),
    `${key} crest is a format with an alpha channel`,
    entry.source_file)
}

for (const [name, file] of [
  ['AppHeader', header], ['ProfileMenu', menu],
  ['LogoMark', logoMark],
  ['NotificationBell', read(path.join(SRC, 'components', 'shared', 'NotificationBell.tsx'))],
]) {
  // Arbitrary hex colours bypass the token layer and will not mirror.
  const hex = stripComments(file).match(/(?:bg|text|border)-\[#[0-9a-fA-F]{3,8}\]/g) || []
  check(hex.length === 0, `${name} uses theme tokens, not arbitrary colours`,
    hex.join(', '))
}

// ── 6. honesty of the alert badge ────────────────────────────────────────────

section('6. Notification badge does not overstate')

const bell = read(path.join(SRC, 'components', 'shared', 'NotificationBell.tsx'))
check(/setCount\(null\)/.test(bell),
  'a failed poll reports unknown, never zero',
  'zero is a claim that nothing needs attention')
check(bell.includes('FETCH_LIMIT') && /atLeast/.test(bell),
  'badge shows "99+" when the count is capped by the page size',
  'otherwise the badge displays our own limit as if it were the true count')

finish()

/** Strip // and block comments so a negative assertion cannot match prose. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => l.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n')
}

function finish() {
  console.log(`\n${'='.repeat(64)}`)
  console.log(`${pass} passed, ${fail} failed`)
  if (fail) {
    console.log('\nFailures:')
    for (const f of failures) console.log(`  - ${f}`)
  }
  process.exit(fail ? 1 : 0)
}
