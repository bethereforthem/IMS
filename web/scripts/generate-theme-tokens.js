/**
 * Generates src/app/theme-tokens.css — the single source of truth for every
 * colour in the UI.
 *
 * Why this exists
 * ---------------
 * The dashboards were written dark-only: ~1,900 literal `slate-*` classes and
 * ~440 `text-white`, spread over 120+ components. Re-writing each of those into
 * `bg-white dark:bg-slate-900` pairs would have been a 120-file diff that no
 * future page is obliged to follow — the next component someone writes with
 * `bg-slate-900` would silently be dark-only again.
 *
 * So instead of changing the call sites, we change what the call sites *mean*.
 * Tailwind's `slate`/`red`/`amber`/… scales are re-declared in tailwind.config
 * as `rgb(var(--c-<hue>-<step>) / <alpha-value>)`, and this file emits the two
 * sets of values those variables take. Dark keeps Tailwind's real palette, so
 * the existing UI is pixel-identical to before. Light re-points each step at
 * its mirror on the ramp, which works because the codebase uses the scales
 * positionally and consistently:
 *
 *     high steps (700-950) = surfaces + borders      -> light greys in light mode
 *     mid  steps (500-600) = saturated accents       -> unchanged, both modes
 *     low  steps (50-400)  = text + icons            -> dark inks in light mode
 *
 * The upshot is that `bg-slate-900` means "card surface" in both themes and
 * `text-red-400` means "danger text" in both themes, which is what the authors
 * meant all along.
 *
 * Run: node scripts/generate-theme-tokens.js   (also wired into `prebuild`)
 */
const fs = require('fs')
const path = require('path')
const colors = require('tailwindcss/colors')

const OUT = path.join(__dirname, '..', 'src', 'app', 'theme-tokens.css')

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

/** Hues used as status / category accents across the dashboards. */
const ACCENT_HUES = [
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal',
  'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
]

/** Hues used as UI chrome (surfaces, borders, body copy). */
const NEUTRAL_HUES = ['slate', 'gray']

/**
 * Accent step -> the step whose colour it renders as in light mode.
 *
 * 500/600 are deliberately fixed points: they are the *solid* accents
 * (`bg-red-500` pills, `bg-green-500` status dots) and a red button has to stay
 * red on white. 700/800/900 mirror to 400/300/200 rather than a strict
 * reversal because they are almost always borders — `border-red-900` mirroring
 * to `red-100` would have been invisible against a `red-50` fill.
 */
const ACCENT_MAP = {
  50: 950, 100: 900, 200: 800, 300: 700, 400: 700,
  500: 500, 600: 600,
  700: 400, 800: 300, 900: 200, 950: 50,
}

/**
 * Neutral ramps are hand-tuned rather than mirrored, because the two ends do
 * different jobs and a plain reversal fails at both:
 *
 *  - 900 has to become pure white (it is the card/sidebar/topbar surface) while
 *    950, the page behind those cards, has to stay a shade darker.
 *  - 500 carries 700+ occurrences of secondary body copy. Tailwind's slate-500
 *    is only 4.76:1 on white, so it is darkened slightly to hold AA with room
 *    to spare, and 600 is pulled with it so the 400/500/600 emphasis ladder
 *    survives the flip instead of collapsing into one grey.
 */
const NEUTRAL_LIGHT = {
  slate: {
    50:  '#020617', 100: '#0f172a', 200: '#1e293b', 300: '#334155',
    400: '#475569', 500: '#5b6a80', 600: '#78859a',
    700: '#cbd5e1', 800: '#e2e8f0', 900: '#ffffff', 950: '#f1f5f9',
  },
  gray: {
    50:  '#030712', 100: '#111827', 200: '#1f2937', 300: '#374151',
    400: '#4b5563', 500: '#5d6875', 600: '#7a8593',
    700: '#d1d5db', 800: '#e5e7eb', 900: '#ffffff', 950: '#f3f4f6',
  },
}

// ── helpers ──────────────────────────────────────────────────────────────────

function toTriplet(hex) {
  const h = hex.replace('#', '').trim()
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(full, 16)
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`
}

/** Collect { '--c-slate-900': '15 23 42', … } for one theme. */
function buildTokens(theme) {
  const out = {}

  for (const hue of NEUTRAL_HUES) {
    for (const step of STEPS) {
      const hex = theme === 'dark' ? colors[hue][step] : NEUTRAL_LIGHT[hue][step]
      out[`--c-${hue}-${step}`] = toTriplet(hex)
    }
  }

  for (const hue of ACCENT_HUES) {
    for (const step of STEPS) {
      const source = theme === 'dark' ? step : ACCENT_MAP[step]
      out[`--c-${hue}-${step}`] = toTriplet(colors[hue][source])
    }
  }

  out['--c-white'] = theme === 'dark' ? '255 255 255' : toTriplet('#0f172a')

  return out
}

/** Tokens that are not colour-scale steps: chrome, charts, maps, elevation. */
function buildChrome(theme) {
  return theme === 'dark'
    ? {
        '--shadow-color': '0 0 0',
        '--shadow-strength': '0.55',
        '--scrim': '2 6 23',
        '--scrim-opacity': '0.7',
        '--map-tile-filter':
          'brightness(0.7) invert(1) contrast(3) hue-rotate(200deg) saturate(0.3) brightness(0.7)',
        '--map-surface': '30 41 59',
        '--chart-grid': '30 41 59',
        '--chart-axis': '100 116 139',
        '--chart-label': '148 163 184',
        '--chart-tooltip-bg': '15 23 42',
        '--chart-tooltip-border': '51 65 85',
        '--chart-tooltip-fg': '226 232 240',
        '--chart-cursor': '51 65 85',
      }
    : {
        '--shadow-color': '15 23 42',
        '--shadow-strength': '0.09',
        '--scrim': '15 23 42',
        '--scrim-opacity': '0.45',
        '--map-tile-filter': 'none',
        '--map-surface': '226 232 240',
        '--chart-grid': '226 232 240',
        '--chart-axis': '100 116 139',
        '--chart-label': '71 85 105',
        '--chart-tooltip-bg': '255 255 255',
        '--chart-tooltip-border': '203 213 225',
        '--chart-tooltip-fg': '15 23 42',
        '--chart-cursor': '203 213 225',
      }
}

const render = (tokens, indent = '  ') =>
  Object.entries(tokens).map(([k, v]) => `${indent}${k}: ${v};`).join('\n')

/**
 * Selectors whose *contents* must keep reading as dark-on-saturated even in
 * light mode: a `bg-red-500` pill or a `bg-niss` sidebar header is coloured
 * identically in both themes, so the `text-white` inside it must stay white.
 *
 * Because the palette is variable-driven this needs no per-component edits —
 * re-declaring the dark token set on the accent element lets inheritance carry
 * it to every descendant.
 *
 * Only the fixed-point steps (400/500/600) are listed. 700+ mirror to pale
 * tints in light mode and legitimately want dark text on them.
 */
function guardSelectors() {
  const sel = []
  for (const hue of ACCENT_HUES) {
    for (const step of [400, 500, 600]) sel.push(`[class~="bg-${hue}-${step}"]`)
  }
  for (const step of [500, 600, 700, 900]) sel.push(`[class~="bg-brand-${step}"]`)
  for (const name of ['niss', 'rnp', 'rib', 'rdf', 'rcs', 'patrol', 'danger', 'warn', 'ok']) {
    sel.push(`[class~="bg-${name}"]`)
  }
  // Opt-in escape hatches for surfaces that are dark in both themes because
  // they sit on dark media rather than on the page: video backdrops, satellite
  // imagery, imagery overlays. Marking the container is enough — inheritance
  // does the rest.
  sel.push('[class~="on-accent"]')
  sel.push('[class~="force-dark"]')
  return sel
}

// ── emit ─────────────────────────────────────────────────────────────────────

const dark = { ...buildTokens('dark'), ...buildChrome('dark') }
const light = { ...buildTokens('light'), ...buildChrome('light') }

const guards = guardSelectors()
  .map(s => `html.light ${s}`)
  .join(',\n')

const css = `/*
 * GENERATED FILE — do not edit by hand.
 * Source: scripts/generate-theme-tokens.js   (npm run tokens)
 *
 * Every Tailwind colour utility in this app resolves through these variables.
 * See the generator for why light mode mirrors the ramp instead of the call
 * sites being rewritten.
 */

:root {
${render(dark)}
  color-scheme: dark;
}

html.light {
${render(light)}
  color-scheme: light;
}

/*
 * Solid accent surfaces are identical in both themes, so their contents stay on
 * the dark token set — this is what keeps \`text-white\` white on a red button
 * while the same class turns near-black on a page background.
 */
${guards} {
${render(dark)}
}

/*
 * Escape hatch: re-asserts the ambient light tokens for a subtree that ended up
 * inside an accent guard but is really a normal surface (a card rendered within
 * a coloured banner, say).
 */
html.light [class~="theme-surface"] {
${render(light)}
}
`

fs.writeFileSync(OUT, css, 'utf8')

const bytes = Buffer.byteLength(css)
console.log(
  `theme-tokens.css written (${(bytes / 1024).toFixed(1)} kB) — ` +
  `${Object.keys(dark).length} tokens × 2 themes, ${guardSelectors().length} accent guards`
)
