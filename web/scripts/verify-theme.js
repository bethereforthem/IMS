/**
 * verify-theme.js — static checks over the theme system.
 *
 * Offline: parses the generated tokens, the Tailwind config and the source
 * tree. No dev server, no database. Run after touching colours, the token
 * generator, or any component that paints outside Tailwind.
 *
 *   node scripts/verify-theme.js            (also: npm run theme:verify)
 *   node scripts/verify-theme.js --verbose
 */
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const os = require('os')
const { execFileSync } = require('child_process')

const WEB = path.join(__dirname, '..')
const SRC = path.join(WEB, 'src')
const VERBOSE = process.argv.includes('--verbose')

let pass = 0
const failures = []

function check(name, ok, detail) {
  if (ok) {
    pass++
    if (VERBOSE) console.log('  ok   ' + name)
  } else {
    failures.push(detail ? name + '\n         ' + detail : name)
    console.log('  FAIL ' + name + (detail ? '\n         ' + detail : ''))
  }
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'generated') continue
      walk(p, out)
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(p)
    }
  }
  return out
}

const rel = p => path.relative(WEB, p).replace(/\\/g, '/')

// ── Contrast ────────────────────────────────────────────────────────────────

function luminance([r, g, b]) {
  const f = c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// ── Load the generated tokens ───────────────────────────────────────────────

console.log('\nTheme system verification\n')

const tokensPath = path.join(SRC, 'app', 'theme-tokens.css')
check('theme-tokens.css exists', fs.existsSync(tokensPath),
  'run: npm run tokens')
if (!fs.existsSync(tokensPath)) process.exit(1)

const css = fs.readFileSync(tokensPath, 'utf8')

/** Pull one theme's token block out of the generated CSS. */
function block(selector) {
  const i = css.indexOf(selector + ' {')
  if (i === -1) return null
  const body = css.slice(i + selector.length + 2, css.indexOf('}', i))
  const map = {}
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) map[m[1]] = m[2].trim()
  return map
}

const dark = block(':root')
const light = block('html.light')

check('dark token block parsed', dark && Object.keys(dark).length > 200,
  dark ? Object.keys(dark).length + ' tokens' : 'missing :root block')
check('light token block parsed', light && Object.keys(light).length > 200,
  light ? Object.keys(light).length + ' tokens' : 'missing html.light block')

const rgb = v => v.split(/\s+/).map(Number)

check('both themes define the same token set',
  JSON.stringify(Object.keys(dark).sort()) === JSON.stringify(Object.keys(light).sort()))

// Every scale step must actually differ between themes, or something is
// half-mapped and that step will look wrong in one of them.
const sameInBoth = Object.keys(dark).filter(k =>
  /^--c-(slate|gray)-/.test(k) && dark[k] === light[k])
check('no neutral step is identical in both themes', sameInBoth.length === 0,
  sameInBoth.join(', '))

check('color-scheme is declared per theme',
  /:root\s*\{[^}]*color-scheme:\s*dark/s.test(css) &&
  /html\.light\s*\{[^}]*color-scheme:\s*light/s.test(css))

// ── Contrast of the text ramp against its own surfaces ──────────────────────

const SURFACES = { page: '--c-slate-950', card: '--c-slate-900', raised: '--c-slate-800' }
// Absolute minimums for the tiers that carry readable copy.
//
// slate-600 is absent: in the dark theme it is a watermark tier (it measures
// 2.36:1 on a card, which predates this work and is not something a theme flip
// should silently redefine). It is covered by the relative check below instead.
const TEXT = [
  ['--c-white', 4.5], ['--c-slate-200', 4.5], ['--c-slate-300', 4.5],
  ['--c-slate-400', 4.5], ['--c-slate-500', 3.0],
]

for (const [themeName, tokens] of [['dark', dark], ['light', light]]) {
  for (const [surfaceName, surfaceVar] of Object.entries(SURFACES)) {
    const bg = rgb(tokens[surfaceVar])
    for (const [fgVar, min] of TEXT) {
      const ratio = contrast(rgb(tokens[fgVar]), bg)
      check(
        `${themeName}: ${fgVar.replace('--c-', '')} on ${surfaceName} >= ${min}:1`,
        ratio >= min,
        `measured ${ratio.toFixed(2)}:1`
      )
    }
  }
}

// slate-600 has no absolute bar because it is a watermark tier the dark theme
// already renders at 2.36:1. Comparing the two themes is the only honest test
// available for it — light must not be dimmer than what already shipped.
//
// Deliberately not applied to the readable tiers: contrast ratios on near-black
// run higher than on white for the same perceived legibility, so requiring
// parity there would fail light mode over the shape of the WCAG formula rather
// than over anything a reader would notice. Those tiers are held to the
// absolute AA bars above instead.
for (const [surfaceName, surfaceVar] of Object.entries(SURFACES)) {
  const d = contrast(rgb(dark['--c-slate-600']), rgb(dark[surfaceVar]))
  const l = contrast(rgb(light['--c-slate-600']), rgb(light[surfaceVar]))
  check(
    `light: slate-600 on ${surfaceName} is no dimmer than dark`,
    l >= d,
    `light ${l.toFixed(2)}:1 vs dark ${d.toFixed(2)}:1`
  )
}

// Surfaces must remain distinguishable from each other, or cards vanish into
// the page and the whole layout flattens.
for (const [themeName, tokens] of [['dark', dark], ['light', light]]) {
  const page = rgb(tokens['--c-slate-950'])
  const card = rgb(tokens['--c-slate-900'])
  const line = rgb(tokens['--c-slate-800'])
  check(`${themeName}: card is distinguishable from page`,
    contrast(page, card) >= 1.05, `measured ${contrast(page, card).toFixed(3)}:1`)
  check(`${themeName}: border is distinguishable from card`,
    contrast(card, line) >= 1.08, `measured ${contrast(card, line).toFixed(3)}:1`)
}

// White text on the solid accents that keep their colour in both themes.
for (const hue of ['red', 'green', 'blue', 'amber', 'orange', 'teal', 'purple']) {
  for (const step of [500, 600]) {
    check(`${hue}-${step} is identical in both themes`,
      dark[`--c-${hue}-${step}`] === light[`--c-${hue}-${step}`])
  }
}

// ── Accent guards ───────────────────────────────────────────────────────────

const guardStart = css.indexOf('html.light [class~="bg-red-400"]')
check('accent guard block is emitted', guardStart !== -1)
if (guardStart !== -1) {
  const guardBody = css.slice(css.indexOf('{', guardStart), css.indexOf('}', guardStart))
  check('accent guard restores white', /--c-white:\s*255 255 255/.test(guardBody))
  check('accent guard covers the escape hatches',
    css.includes('[class~="on-accent"]') && css.includes('[class~="force-dark"]'))
  for (const name of ['niss', 'rnp', 'rib', 'rdf', 'rcs', 'brand-500']) {
    check(`accent guard covers bg-${name}`, css.includes(`[class~="bg-${name}"]`))
  }
}

// ── Tailwind config ─────────────────────────────────────────────────────────

const tw = fs.readFileSync(path.join(WEB, 'tailwind.config.ts'), 'utf8')
check('darkMode is class-driven', /darkMode:\s*'class'/.test(tw))
check('white resolves through a token', /white:\s*'rgb\(var\(--c-white\)/.test(tw))
check('scales resolve through tokens', /rgb\(var\(--c-\$\{hue\}-\$\{step\}\)/.test(tw))
for (const alias of ['page', 'surface', 'line', 'fg-muted']) {
  check(`semantic alias "${alias}" is defined`, tw.includes(`${alias}:`) || tw.includes(`'${alias}'`))
}

// ── Boot script / no-flash ──────────────────────────────────────────────────

const themeLib = fs.readFileSync(path.join(SRC, 'lib', 'theme.ts'), 'utf8')
const layout = fs.readFileSync(path.join(SRC, 'app', 'layout.tsx'), 'utf8')

// Position of the <script> tag, not of the import that names the constant.
const scriptTag = layout.indexOf('dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT')
check('boot script is inlined into <head>',
  scriptTag !== -1 && layout.indexOf('<head>') < scriptTag)
check('boot script runs before the body renders',
  scriptTag !== -1 && scriptTag < layout.indexOf('<body'))
check('boot script reads the per-user key', themeLib.includes("'ims.theme.u:'"))
check('boot script resolves the system preference',
  /prefers-color-scheme: dark/.test(themeLib.split('THEME_BOOT_SCRIPT')[1] || ''))
check('boot script tolerates disabled storage',
  /try \{ v = localStorage\.getItem\(key\); \} catch/.test(themeLib))
check('ThemeProvider wraps the tree', layout.includes('<ThemeProvider>'))

// Logging out must not clear either key — that is the whole point of storing
// the preference outside the session.
const auth = fs.readFileSync(path.join(SRC, 'hooks', 'useAuth.ts'), 'utf8')
const logoutBody = auth.slice(auth.indexOf('const logout'), auth.indexOf('return { user, loading'))
check('logout does not clear the theme preference',
  !/ims\.theme/.test(logoutBody) && !/localStorage\.clear/.test(logoutBody))

// ── Boot script behaviour ───────────────────────────────────────────────────
//
// The no-flash guarantee and the per-account rules live entirely inside the
// inline <head> script, so they are executed here against a stub document
// rather than merely grepped for.

/**
 * The boot script is a template literal with interpolated constants, so reading
 * it out of the .ts source would test the template rather than what actually
 * ships. lib/theme.ts has no React or network imports, so it transpiles
 * standalone and the real emitted string can be required — the same approach
 * verify-graph-view.js uses.
 */
function loadThemeLib() {
  const out = path.join(os.tmpdir(), `ims-theme-${Date.now()}`)
  const tsc = path.join(WEB, 'node_modules', 'typescript', 'bin', 'tsc')
  if (!fs.existsSync(tsc)) return null
  try {
    execFileSync(process.execPath, [
      tsc, 'src/lib/theme.ts',
      '--outDir', out, '--module', 'commonjs', '--target', 'es2020',
      '--moduleResolution', 'node', '--skipLibCheck',
    ], { cwd: WEB, stdio: 'pipe' })
  } catch { /* DOM lib errors are irrelevant to the emit */ }
  const file = path.join(out, 'theme.js')
  return fs.existsSync(file) ? require(file) : null
}

const themeModule = loadThemeLib()
const bootSource = themeModule ? themeModule.THEME_BOOT_SCRIPT : null
check('boot script compiles and is loadable', !!bootSource)

function runBoot({ cookie = '', store = {}, prefersDark = false, storageThrows = false }) {
  const el = {
    _classes: new Set(),
    style: {},
    classList: {
      add: (...c) => c.forEach(x => el._classes.add(x)),
      remove: (...c) => c.forEach(x => el._classes.delete(x)),
    },
  }
  const sandbox = {
    document: { cookie, documentElement: el, querySelector: () => null },
    localStorage: {
      getItem(k) { if (storageThrows) throw new Error('denied'); return k in store ? store[k] : null },
      setItem(k, v) { if (storageThrows) throw new Error('denied'); store[k] = v },
    },
    window: { matchMedia: q => ({ matches: /dark/.test(q) && prefersDark }) },
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    JSON, Date, Error,
  }
  sandbox.window.matchMedia = sandbox.window.matchMedia
  vm.createContext(sandbox)
  vm.runInContext(bootSource, sandbox)
  return { classes: [...el._classes], colorScheme: el.style.colorScheme }
}

/** Unsigned JWT-shaped token — the boot script reads the payload, never trusts it. */
function tokenFor(userId, { expired = false } = {}) {
  const exp = Math.floor(Date.now() / 1000) + (expired ? -3600 : 3600)
  const payload = Buffer.from(JSON.stringify({ user_id: userId, exp }))
    .toString('base64').replace(/=+$/, '')
  return `h.${payload}.s`
}

const USER_A = '11111111-1111-1111-1111-111111111111'
const USER_B = '22222222-2222-2222-2222-222222222222'

if (bootSource) {
  // Default when nobody has ever chosen: the theme that shipped.
  check('boot: no cookie, no storage → dark',
    runBoot({}).classes.includes('dark'))

  // Signed out, but the device remembers — this is the state right after
  // logout, and it must not snap back to dark.
  check('boot: signed out uses the device preference',
    runBoot({ store: { 'ims.theme': 'light' } }).classes.includes('light'))

  // Requirement: each account's own preference is restored on login.
  const twoAccounts = {
    'ims.theme': 'dark',
    [`ims.theme.u:${USER_A}`]: 'light',
    [`ims.theme.u:${USER_B}`]: 'dark',
  }
  check('boot: user A gets their own light preference',
    runBoot({ cookie: `ims_access_token=${tokenFor(USER_A)}`, store: twoAccounts })
      .classes.includes('light'))
  check('boot: user B gets their own dark preference',
    runBoot({ cookie: `ims_access_token=${tokenFor(USER_B)}`, store: twoAccounts })
      .classes.includes('dark'))

  // Requirement: one user must never inherit another's preference.
  check('boot: an account with no preference does not inherit the device one',
    runBoot({
      cookie: `ims_access_token=${tokenFor('33333333-3333-3333-3333-333333333333')}`,
      store: { 'ims.theme': 'light' },
    }).classes.includes('dark'))

  // 'system' follows the OS at boot, in both directions.
  check('boot: system + OS dark → dark',
    runBoot({ store: { 'ims.theme': 'system' }, prefersDark: true }).classes.includes('dark'))
  check('boot: system + OS light → light',
    runBoot({ store: { 'ims.theme': 'system' }, prefersDark: false }).classes.includes('light'))

  // An expired session falls back to the device preference rather than
  // resolving against a stale identity.
  check('boot: expired token falls back to the device preference',
    runBoot({
      cookie: `ims_access_token=${tokenFor(USER_A, { expired: true })}`,
      store: { 'ims.theme': 'light', [`ims.theme.u:${USER_A}`]: 'dark' },
    }).classes.includes('light'))

  // Garbage in the cookie must not throw — an exception here would leave the
  // document unstyled.
  check('boot: malformed cookie still resolves a theme',
    runBoot({ cookie: 'ims_access_token=not-a-jwt', store: { 'ims.theme': 'light' } })
      .classes.length === 1)

  // Private browsing / storage disabled.
  const denied = runBoot({ storageThrows: true })
  check('boot: storage denied still yields exactly one theme class',
    denied.classes.length === 1 && denied.classes[0] === 'dark')

  // Only ever one of the two classes, and color-scheme is set with it, so
  // native scrollbars and form controls match from the first paint.
  const applied = runBoot({ store: { 'ims.theme': 'light' } })
  check('boot: sets exactly one theme class', applied.classes.length === 1)
  check('boot: sets color-scheme alongside the class', applied.colorScheme === 'light')
}

// ── Source-tree coverage ────────────────────────────────────────────────────

const files = walk(SRC)

// Files that legitimately hold literal colours.
const ALLOW_LITERAL = [
  'lib/report-pdf.ts', 'lib/custody-pdf.ts', 'lib/intel-report-pdf.ts', 'lib/email.ts',
  'lib/chart-theme.ts',                 // per-theme literal maps, by design
  'components/shared/ThemedToaster.tsx',// react-hot-toast takes inline styles
  'lib/theme.ts',                       // meta theme-color values
  'app/layout.tsx',                     // initial meta theme-color
  'lib/intel-client.ts',                // entity category palette (data, not chrome)
]

const NEUTRALS = /#(f8fafc|f1f5f9|e2e8f0|cbd5e1|94a3b8|64748b|475569|334155|1e293b|0f172a|020617)\b/i
// Assigning a neutral into a CSS property is the leak; a bare hex in a lookup
// of data colours is not.
const PROPERTY_POSITION = /(?:background|backgroundColor|color|borderColor|border(?:Top|Bottom|Left|Right)?)\s*:\s*['"`][^'"`]*#(?:f8fafc|f1f5f9|e2e8f0|cbd5e1|94a3b8|64748b|475569|334155|1e293b|0f172a|020617)/i

const leaks = []
for (const f of files) {
  const r = rel(f).replace(/^src\//, '')
  if (ALLOW_LITERAL.some(a => r.endsWith(a))) continue
  const text = fs.readFileSync(f, 'utf8')
  text.split('\n').forEach((line, i) => {
    if (PROPERTY_POSITION.test(line)) leaks.push(`${rel(f)}:${i + 1}`)
  })
}
check('no neutral chrome hex is assigned to a CSS property', leaks.length === 0,
  leaks.slice(0, 12).join('\n         '))

// A CSS variable inside a canvas or an SVG presentation attribute silently
// paints nothing — those consumers must use the JS-side graph theme.
const badVar = []
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8')
  text.split('\n').forEach((line, i) => {
    if (!/var\(--c-/.test(line)) return
    if (/\b(fillStyle|strokeStyle|addColorStop|shadowColor)\b/.test(line)
      || /\s(?:fill|stroke)="[^"]*var\(/.test(line)) {
      badVar.push(`${rel(f)}:${i + 1}`)
    }
  })
}
check('no CSS variable is used where it cannot resolve (canvas / SVG attribute)',
  badVar.length === 0, badVar.join('\n         '))

// A truncated 8-digit hex leaves a dangling alpha pair after substitution.
const dangling = []
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8')
  text.split('\n').forEach((line, i) => {
    if (/rgb\(var\(--c-[\w-]+\)\)[0-9a-fA-F]/.test(line)) dangling.push(`${rel(f)}:${i + 1}`)
  })
}
check('no malformed variable/alpha value', dangling.length === 0, dangling.join('\n         '))

// A colour utility naming a step the palette does not define generates no CSS
// at all, so the element silently renders unstyled — invisible in review
// because it looks merely "plain" rather than broken. Cheap to catch here.
const SCALE_STEPS = new Set(['50','100','200','300','400','500','600','700','800','900','950'])
const THEMED_HUES = new Set([
  'slate', 'gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald',
  'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
])
const BRAND_STEPS = new Set(['50', '100', '500', '600', '700', '900'])
const FLAT_COLOURS = new Set([
  'niss', 'rnp', 'rib', 'rdf', 'rcs', 'patrol', 'danger', 'warn', 'ok',
])
const UTIL = /\b(?:bg|text|border|ring|divide|from|via|to|fill|stroke|placeholder|shadow|outline|accent|caret|decoration)-([a-z]+)-([0-9]{2,3})\b/g

const undefinedClasses = []
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8')
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(UTIL)) {
      const [full, hue, step] = m
      if (THEMED_HUES.has(hue)) {
        if (!SCALE_STEPS.has(step)) undefinedClasses.push(`${rel(f)}:${i + 1}  ${full}`)
      } else if (hue === 'brand') {
        if (!BRAND_STEPS.has(step)) undefinedClasses.push(`${rel(f)}:${i + 1}  ${full}`)
      } else if (FLAT_COLOURS.has(hue)) {
        // These have DEFAULT and .light only — a numeric step is never defined.
        undefinedClasses.push(`${rel(f)}:${i + 1}  ${full}`)
      }
    }
  })
}
check('no colour utility names an undefined palette step',
  undefinedClasses.length === 0, undefinedClasses.slice(0, 10).join('\n         '))

// The toggle must be reachable from every shell that renders a page.
//
// It used to sit directly in DashboardShell's topbar. It now lives in
// AppHeader, the full-width global header that DashboardShell renders for every
// institution — so the requirement is unchanged (one toggle, reachable from
// every dashboard page) but it is satisfied one level down. Follow the
// indirection rather than accepting either file blindly: the toggle must be in
// the header the shell actually renders.
const shell = fs.readFileSync(path.join(SRC, 'components/shared/DashboardShell.tsx'), 'utf8')
const globalHeader = fs.readFileSync(path.join(SRC, 'components/shared/AppHeader.tsx'), 'utf8')
check('DashboardShell renders the global header',
  /<AppHeader/.test(shell))
check('the shell reaches the toggle (directly or through AppHeader)',
  /<ThemeToggle/.test(shell) || (/<AppHeader/.test(shell) && /<ThemeToggle/.test(globalHeader)))
for (const [label, p] of [
  ['login', 'app/(auth)/login/page.tsx'],
  ['/agree', 'app/(auth)/agree/page.tsx'],
  ['/api/docs', 'app/api/docs/page.tsx'],
]) {
  check(`${label} renders the toggle outside DashboardShell`,
    /<ThemeToggle/.test(fs.readFileSync(path.join(SRC, p), 'utf8')))
}

// Every dashboard route group goes through the one shell.
const layouts = walk(path.join(SRC, 'app'))
  .filter(f => /layout\.tsx$/.test(f) && f.includes('(dashboard)'))
const notShelled = layouts.filter(f => !fs.readFileSync(f, 'utf8').includes('DashboardShell'))
check('every dashboard layout uses DashboardShell',
  notShelled.length === 0, notShelled.map(rel).join('\n         '))

// Recharts chrome must come from the themed primitives.
const rawChrome = []
for (const f of files) {
  if (rel(f).includes('ChartPrimitives')) continue
  const text = fs.readFileSync(f, 'utf8')
  if (/<(CartesianGrid|PolarGrid)\b/.test(text)) rawChrome.push(rel(f))
}
check('no chart renders unthemed Recharts chrome', rawChrome.length === 0,
  rawChrome.join('\n         '))

// ── Summary ─────────────────────────────────────────────────────────────────

console.log(`
${pass} passed, ${failures.length} failed`)
process.exit(failures.length ? 1 : 0)
