import type { Config } from 'tailwindcss'

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const

/**
 * Re-point a Tailwind colour scale at the CSS variables emitted by
 * scripts/generate-theme-tokens.js, so `bg-slate-900` resolves to whichever
 * theme is active instead of a baked-in hex.
 *
 * `<alpha-value>` is Tailwind's placeholder — keeping the rgb() form is what
 * lets the ~200 opacity modifiers already in the codebase (`bg-slate-800/60`,
 * `text-red-400/70`) keep working.
 */
function themed(hue: string): Record<string, string> {
  return Object.fromEntries(
    STEPS.map(step => [step, `rgb(var(--c-${hue}-${step}) / <alpha-value>)`])
  )
}

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  // Theme is driven by an explicit `light`/`dark` class on <html> rather than
  // the OS query, because a user's choice has to survive a device that says
  // otherwise. See lib/theme.ts.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Neutrals and status hues flip with the theme.
        slate: themed('slate'),
        gray: themed('gray'),
        red: themed('red'),
        orange: themed('orange'),
        amber: themed('amber'),
        yellow: themed('yellow'),
        lime: themed('lime'),
        green: themed('green'),
        emerald: themed('emerald'),
        teal: themed('teal'),
        cyan: themed('cyan'),
        sky: themed('sky'),
        blue: themed('blue'),
        indigo: themed('indigo'),
        violet: themed('violet'),
        purple: themed('purple'),
        fuchsia: themed('fuchsia'),
        pink: themed('pink'),
        rose: themed('rose'),

        // `white` is a text colour in this codebase far more often than it is a
        // fill (440 `text-white` against 6 `bg-white`), so it flips too. Solid
        // accent surfaces pin it back to real white via the guard rules.
        white: 'rgb(var(--c-white) / <alpha-value>)',

        // ── The system palette ──────────────────────────────────────────────
        //
        // One identity for the whole system: dark blue, dark green and white.
        // Constant in both themes, because they are brand marks rather than
        // chrome — and because a "primary action" that changes colour between
        // themes stops reading as the primary action.
        //
        // Dark blue is structural (sidebar, headers, chrome, the resting state
        // of things). Dark green is the single action colour — primary buttons,
        // active nav, positive confirmation. White is the third: type on both,
        // and the surface everything sits on in light mode.
        //
        // Two colours and nothing else would leave no way to say "this control
        // does the thing" without shouting, which is what the green is for.
        brand: {
          50:  '#e7ecf3',
          100: '#c2d0e2',
          200: '#93aac9',
          300: '#5c7ea8',
          400: '#2f5687',
          500: '#123A6B',   // dark blue — the system colour
          600: '#0e2f58',
          700: '#0b2545',
          800: '#081c35',
          900: '#051225',
          950: '#030b17',
        },
        accent: {
          50:  '#e6f2ec',
          100: '#c3e0d2',
          200: '#93c7ae',
          300: '#5da888',
          400: '#338c68',
          500: '#0F6B44',   // dark green — the action colour
          600: '#0c5838',
          700: '#09462d',
          800: '#073522',
          900: '#052517',
          950: '#02150d',
        },

        // The six institution tokens are retained so no call site breaks, but
        // they all resolve to the one system colour. An institution is named by
        // its crest and its label, never by tinting the furniture — the sidebar
        // must look identical whichever service you belong to.
        niss:   { DEFAULT: '#123A6B', light: '#e7ecf3' },
        rnp:    { DEFAULT: '#123A6B', light: '#e7ecf3' },
        rib:    { DEFAULT: '#123A6B', light: '#e7ecf3' },
        rdf:    { DEFAULT: '#123A6B', light: '#e7ecf3' },
        rcs:    { DEFAULT: '#123A6B', light: '#e7ecf3' },
        patrol: { DEFAULT: '#123A6B', light: '#e7ecf3' },

        // Status colours stay distinct from the palette. A critical alert that
        // rendered in brand blue would be indistinguishable from a heading.
        danger: { DEFAULT: '#DC2626', light: '#FEE2E2' },
        warn:   { DEFAULT: '#D97706', light: '#FEF3C7' },
        ok:     { DEFAULT: '#0F6B44', light: '#DCFCE7' },

        // ── Semantic aliases ────────────────────────────────────────────────
        // Preferred for new code: they say what the colour is *for*, so a page
        // written against them cannot drift back to being dark-only.
        page:      'rgb(var(--c-slate-950) / <alpha-value>)',
        surface:   'rgb(var(--c-slate-900) / <alpha-value>)',
        'surface-raised': 'rgb(var(--c-slate-800) / <alpha-value>)',
        'surface-hover':  'rgb(var(--c-slate-700) / <alpha-value>)',
        line:        'rgb(var(--c-slate-800) / <alpha-value>)',
        'line-strong': 'rgb(var(--c-slate-700) / <alpha-value>)',
        fg:          'rgb(var(--c-white) / <alpha-value>)',
        'fg-body':   'rgb(var(--c-slate-200) / <alpha-value>)',
        'fg-muted':  'rgb(var(--c-slate-400) / <alpha-value>)',
        'fg-subtle': 'rgb(var(--c-slate-500) / <alpha-value>)',
        'fg-faint':  'rgb(var(--c-slate-600) / <alpha-value>)',
      },
      /**
       * The whole type scale is bumped one notch above Tailwind's defaults.
       *
       * This is an operations system read on desk monitors for whole shifts, and
       * at the stock scale the interface bottomed out at 12px with a great deal
       * of 10px supporting text. Rather than touch ~1,900 call sites, the scale
       * itself is redefined: `text-sm` still means "supporting text", it is just
       * 15px instead of 14px now.
       *
       * The lift is largest at the small end (xs +1px, sm +1px, base +1px) and
       * stops at 4xl — display type was never the readability problem, and
       * growing it further would start to break the layouts it sits in. 5xl and
       * up keep Tailwind's defaults for that reason.
       *
       * Line heights move with the sizes; leaving them at the defaults would
       * have tightened every block of body copy as the type grew.
       */
      fontSize: {
        xs:   ['0.8125rem', { lineHeight: '1.125rem' }],  // 13px, was 12
        sm:   ['0.9375rem', { lineHeight: '1.375rem' }],  // 15px, was 14
        base: ['1.0625rem', { lineHeight: '1.625rem' }],  // 17px, was 16
        lg:   ['1.1875rem', { lineHeight: '1.8125rem' }], // 19px, was 18
        xl:   ['1.3125rem', { lineHeight: '1.875rem' }],  // 21px, was 20
        '2xl': ['1.5625rem', { lineHeight: '2.0625rem' }],// 25px, was 24
        '3xl': ['1.9375rem', { lineHeight: '2.3125rem' }],// 31px, was 30
        '4xl': ['2.3125rem', { lineHeight: '2.5625rem' }],// 37px, was 36
      },
      boxShadow: {
        // Elevation reads as a dark halo on dark and a soft drop on light.
        card: '0 1px 2px rgb(var(--shadow-color) / var(--shadow-strength)), 0 4px 12px -4px rgb(var(--shadow-color) / var(--shadow-strength))',
        popover: '0 10px 30px -8px rgb(var(--shadow-color) / calc(var(--shadow-strength) * 1.4))',
      },
    },
  },
  plugins: [],
}
export default config
