'use client'
import { useState, useEffect, useCallback } from 'react'
import { peekReturnTo } from '@/lib/returnTo'
import { useRouter } from 'next/navigation'
import { useAuth, dashboardRoute } from '@/hooks/useAuth'
import { useTranslation } from '@/components/shared/I18nProvider'
import { LanguageSwitcher } from '@/components/shared/LanguageSwitcher'
import { Wordmark } from '@/components/shared/Wordmark'
import { SYSTEM_DESCRIPTOR } from '@/lib/branding'
import { authApi, classifyFailure } from '@/lib/api'
import { Eye, EyeOff, Fingerprint } from 'lucide-react'
import toast from 'react-hot-toast'
import clsx from 'clsx'
import { useTheme } from '@/components/shared/ThemeProvider'
import { ThemeToggle } from '@/components/shared/ThemeToggle'
// The background of this screen now lives in its own component, because the
// landing page and the Support Center stand on the same one. Nothing about it
// changed in the move — see components/shared/CyberBackdrop.tsx.
import { CANVAS_PALETTE, CyberBackdrop } from '@/components/shared/CyberBackdrop'
import { ForgotPasswordModal } from '@/components/shared/ForgotPasswordModal'
import { HelpBot } from '@/components/shared/HelpBot'
import type { ResolvedTheme } from '@/lib/theme'

/**
 * A note on the green HUD classes below.
 *
 * The palette mirrors on the ramp (see scripts/generate-theme-tokens.js), so
 * `green-800` is dim-green-on-black in dark mode and pale-green-on-white in
 * light — mirrored *lightness*, which is right for chrome but wrong here, where
 * the terminal styling wants readable green in both. These few decorative
 * elements therefore name whichever step lands on the colour wanted per theme:
 * the base class for light, the `dark:` variant for dark.
 */

/**
 * One glass treatment, shared by all three panels on this screen.
 *
 * Translucent on purpose: the video and the canvas animation stay visible through the
 * surface, which is the point of having them. Only 3px of blur — enough to soften the
 * moving detail under text, not enough to smear the animation into a glow.
 *
 * The two alphas are deliberately far apart, and that asymmetry is the whole trick.
 * Measured as the worst pixel behind each label over ten animation frames — one sample
 * is meaningless when the backdrop is moving:
 *
 *   dark  @ 28%  every label 6.7-18.0 : 1   — black backdrop, nothing to fight
 *   light @ 50%  field label 2.6 : 1        — FAILS
 *   light @ 62%  field label 3.8 : 1        — back to the ramp's own ceiling
 *
 * Light mode has less headroom because its backdrop is bright and busy, so it buys back
 * separation with opacity while dark mode spends it on transparency. Do not "tidy" these
 * into one value: 62% in dark mode needlessly hides the animation, and 28% in light mode
 * makes the labels unreadable.
 */
// NOTE: the opacity modifiers must be multiples of 5. Tailwind's opacity scale steps by
// 5, and an off-scale value like `/62` is not an error — it generates no rule at all, so
// the panel renders fully transparent. That is exactly how it failed here: every label in
// light mode dropped to ~1:1 because the text was sitting on the bare animation with no
// surface behind it, and `getComputedStyle(panel).backgroundColor` read `rgba(0,0,0,0)`.
const PANEL_CLASS =
  'relative border border-green-500/30 bg-slate-950/60 dark:bg-slate-950/30 backdrop-blur-[3px] shadow-card'

/**
 * Small-caps label above each panel section.
 *
 * `text-xs` is 13px here, not Tailwind's stock 12 — see the project's type scale. The
 * old labels on this screen were 10-11px with `tracking-[0.45em]`, which is decorative
 * rather than readable: at that size the extra letter-spacing pulls a word apart faster
 * than the eye reassembles it. Bigger type, tighter tracking.
 *
 * On `text-slate-200 dark:text-green-400` — the class number does NOT tell you the
 * rendered lightness here, because the palette mirrors (see the note at the top of this
 * file). Measured on the running page against the light-mode panel:
 *
 *   green-500/600            1.2-1.7 : 1    green-300/400   2.6 : 1
 *   green-200 (darkest true  3.1 : 1        green-100/700/800/900 are not green at all —
 *   green on the ramp)                      they collapse to slate, 6.4-7.8 : 1
 *
 * Green loses in light mode, and it cannot be won back with opacity: green-200 against a
 * *fully opaque* panel still only reaches ~4.5 : 1, so the shortfall is the token, not the
 * transparency. Since these labels are functional text an operator has to read, light mode
 * takes the neutral that passes at 6.4 : 1 and dark mode keeps the green — which is where
 * the terminal identity actually lives, and where green measures 10 : 1 anyway.
 *
 * Green is not gone from light mode; it moved to the things it can carry. Icons, borders
 * and the sign-in button are non-text, where the AA threshold is 3 : 1 and green-200
 * clears it.
 */
const EYEBROW_CLASS =
  'text-xs font-mono font-semibold uppercase tracking-[0.18em] text-slate-200 dark:text-green-400'

/**
 * A note on the `[@media(max-height:800px)]:` classes below.
 *
 * Short-viewport compaction, keyed on height rather than width. The usual `sm:`/`lg:`
 * breakpoints are the wrong instrument here: a 1280x720 laptop is wide enough for the
 * two-column layout and still too short for it at full spacing. What gives on those
 * screens is vertical rhythm — padding and gaps — never type size, which is the whole
 * point of this screen's scale.
 *
 * They are written out in full at every use, and must stay that way. Tailwind finds
 * classes by scanning the source text, so a name assembled at runtime (`${SHORT}:p-5`)
 * is invisible to it and the CSS is simply never generated. That failed silently here:
 * the variants looked correct, compiled, and changed nothing — the measured overlap was
 * byte-identical before and after. A constant would read better and would not work.
 */

/**
 * The pipeline diagram that used to stand beside the form lived here, as a list
 * of six stages with their icons. It moved to the landing page, which is where
 * explaining the platform belongs — see lib/site.ts, which holds the same six
 * stages against the same `login.flow*` translation keys.
 */

function parseJwt(token: string): Record<string, unknown> | null {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
  } catch { return null }
}

// ── Intro splash ──────────────────────────────────────────────────────────────

const BOOT_LINES = [
  'Initializing secure enclave…',
  'Loading biometric modules…',
  'Establishing encrypted channel…',
  'Verifying system integrity…',
  'Mounting classified database…',
  'Authentication gateway ready.',
]

function IntroSplash({ onDone, theme }: { onDone: () => void; theme: ResolvedTheme }) {
  const DURATION        = 5000
  const [progress, setProgress]   = useState(0)
  const [logLines, setLogLines]   = useState<string[]>([])
  const [titleIn,  setTitleIn]    = useState(false)
  const [exiting,  setExiting]    = useState(false)

  useEffect(() => {
    const t0 = setTimeout(() => setTitleIn(true), 200)

    // Boot log lines
    const lineTimers: ReturnType<typeof setTimeout>[] = []
    BOOT_LINES.forEach((line, i) => {
      lineTimers.push(setTimeout(() => {
        setLogLines(prev => [...prev, line])
      }, 400 + i * 680))
    })

    // Progress bar
    const start = Date.now()
    const ticker = setInterval(() => {
      const pct = Math.min(100, ((Date.now() - start) / DURATION) * 100)
      setProgress(pct)
      if (pct >= 100) {
        clearInterval(ticker)
        setExiting(true)
        setTimeout(onDone, 600)
      }
    }, 32)

    return () => {
      clearTimeout(t0)
      lineTimers.forEach(clearTimeout)
      clearInterval(ticker)
    }
  }, [onDone])

  return (
    <div className={clsx(
      'fixed inset-0 z-20 flex flex-col items-center justify-center transition-all duration-700',
      exiting ? 'opacity-0 scale-105' : 'opacity-100 scale-100'
    )}>
      {/* Vignette */}
      <div className="absolute inset-0 pointer-events-none"
        style={{ background: CANVAS_PALETTE[theme].vignette }}
      />

      {/* Corner HUD brackets */}
      {['top-5 left-5 border-t-2 border-l-2','top-5 right-5 border-t-2 border-r-2',
        'bottom-5 left-5 border-b-2 border-l-2','bottom-5 right-5 border-b-2 border-r-2',
      ].map((cls, i) => (
        <div key={i} className={`absolute w-12 h-12 border-green-500/60 ${cls}`} />
      ))}

      {/* Top status bar */}
      <div className="absolute top-8 left-0 right-0 flex items-center justify-between px-14 text-[11px] font-mono text-green-300 dark:text-green-800 tracking-widest uppercase">
        <span>SENTINEL SECURE TERMINAL</span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
          ENCRYPTED
        </span>
        <span>SESSION: INIT</span>
      </div>

      {/* Centre content */}
      <div className={clsx(
        'relative z-10 flex flex-col items-center text-center px-6 transition-all duration-700',
        titleIn ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
      )}>
        {/* Overline */}
        <p className="text-green-600 text-[12px] font-bold tracking-[0.55em] uppercase mb-5">
          ◆ Republic of Rwanda — Classified ◆
        </p>

        {/* Main wordmark */}
        <div style={{ textShadow: `0 0 60px rgba(${CANVAS_PALETTE[theme].accent},0.45), 0 0 120px rgba(${CANVAS_PALETTE[theme].accent},0.15)` }}>
          {/* The splash sets the name at display size. Tracking OPENS as the
              type grows — tight spacing that reads as confident at 16px reads as
              cramped at 200px — and the trailing space is compensated so the
              mark stays optically centred. */}
          <h1
            className="text-white font-black uppercase leading-none"
            style={{
              fontSize: 'clamp(3.2rem, 11vw, 8rem)',
              letterSpacing: '0.16em',
              marginRight: '-0.16em',
            }}
          >
            Sentinel
          </h1>
        </div>

        <p className="text-slate-300 font-semibold tracking-[0.35em] uppercase mt-2 mb-3"
          style={{ fontSize: 'clamp(0.65rem, 1.5vw, 1rem)' }}>
          {SYSTEM_DESCRIPTOR}
        </p>

        <div className="flex items-center gap-3 mb-10">
          <div className="h-px w-16 bg-green-200 dark:bg-green-900" />
          <p className="text-green-400 dark:text-green-700 text-[11px] tracking-[0.4em] uppercase font-mono">
            Confidential · Law Enforcement Use Only
          </p>
          <div className="h-px w-16 bg-green-200 dark:bg-green-900" />
        </div>

        {/* Progress area */}
        <div className="w-72 md:w-[440px]">
          {/* Boot log */}
          <div className="mb-4 h-28 overflow-hidden text-left">
            {logLines.map((line, i) => (
              <p key={i} className="text-[12px] font-mono text-green-400 dark:text-green-700/80 leading-relaxed">
                <span className="text-green-500/70 mr-2">›</span>{line}
              </p>
            ))}
            {logLines.length < BOOT_LINES.length && (
              <span className="inline-block w-2 h-3 bg-green-500 animate-pulse ml-4" />
            )}
          </div>

          {/* Bar */}
          <div className="flex justify-between text-[11px] font-mono text-slate-500 mb-1.5 tracking-widest">
            <span>SYSTEM LOAD</span>
            <span className="text-green-600">{Math.round(progress)}%</span>
          </div>
          <div className="h-0.5 bg-slate-800 w-full overflow-hidden">
            <div
              className="h-full transition-none"
              style={{
                width: `${progress}%`,
                background: 'linear-gradient(90deg, #166534, #22c55e, #bbf7d0)',
                boxShadow: `0 0 12px rgb(${CANVAS_PALETTE[theme].accent}), 0 0 24px rgba(${CANVAS_PALETTE[theme].accent},0.4)`,
              }}
            />
          </div>

          {/* Segment dots */}
          <div className="flex gap-1.5 mt-2.5 justify-center">
            {Array.from({ length: 12 }).map((_, i) => {
              const active = (progress / 100) >= (i / 12)
              return (
                <div key={i} className="h-0.5 flex-1 transition-all duration-300"
                  style={{
                    background: active ? '#22c55e' : theme === 'dark' ? '#1a2e1a' : '#cbd5e1',
                    boxShadow: active ? '0 0 4px #22c55e' : 'none',
                  }}
                />
              )
            })}
          </div>
        </div>
      </div>

      {/* Bottom status */}
      <div className="absolute bottom-8 left-0 right-0 flex items-center justify-between px-14 text-[11px] font-mono text-green-200 dark:text-green-900 tracking-widest uppercase">
        <span>RWANDA NATIONAL SECURITY</span>
        <span>AES-256 · TLS 1.3</span>
        <span>© {new Date().getFullYear()} OPCOM DIVISION</span>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function LoginPage() {
  const { login } = useAuth()
  const { t } = useTranslation()
  const { theme } = useTheme()
  const router    = useRouter()

  const [showLogin, setShowLogin] = useState(false)
  const [formIn,    setFormIn]    = useState(false)
  const [badge,     setBadge]     = useState('')
  const [password,  setPassword]  = useState('')
  const [showPass,  setShowPass]  = useState(false)
  const [loading,   setLoading]   = useState(false)
  const [error,     setError]     = useState('')
  const [forgotOpen, setForgotOpen] = useState(false)

  /**
   * Backend readiness, polled until it is up.
   *
   * The Java service takes ~90s to boot, and until it does every `/api/v1` call is a
   * 502 from the proxy. Without this the screen looked completely ready during that
   * window and answered a correct badge with "invalid credentials", so the operator
   * spent the wait debugging a password that was never wrong. `null` = not yet probed,
   * which must not render as "down" or the banner would flash on every load.
   */
  const [ready, setReady] = useState<boolean | null>(null)

  // Bumped to restart polling after a failed sign-in reveals the backend went away.
  // The poll chain stops itself once the backend is up, so without a trigger like this
  // a later outage would never be picked up again.
  const [recheck, setRecheck] = useState(0)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const probe = async () => {
      let up = false
      try {
        const res = await fetch('/api/backend-health', { cache: 'no-store' })
        up = res.ok && (await res.json()).ready === true
      } catch {
        up = false
      }
      if (cancelled) return
      setReady(up)
      // Keep polling only while it is down, so a ready screen costs nothing. 3s is
      // short enough that the banner clears on its own the moment the JVM finishes.
      if (!up) timer = setTimeout(probe, 3000)
    }

    probe()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [recheck])

  const handleDone = useCallback(() => {
    setShowLogin(true)
    setTimeout(() => setFormIn(true), 80)
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!badge.trim() || !password) { setError(t('login.required')); return }
    setLoading(true)
    try {
      const { data } = await authApi.login(badge.trim().toUpperCase(), password)
      const payload  = parseJwt(data.access_token)
      if (!payload) throw new Error('Invalid token')
      login(data.access_token, data.refresh_token, payload as unknown as Parameters<typeof login>[2])
      toast.success(t('login.granted', { name: String(payload.full_name) }))
      router.push(peekReturnTo() ?? dashboardRoute(String(payload.role) as Parameters<typeof dashboardRoute>[0]))
    } catch (err: unknown) {
      // Only a reply from the backend can say anything about the credentials. When the
      // request never got there, say exactly that instead of blaming the badge — the
      // server's own `{error}` body is absent in that case, and the old fallback here
      // ("invalid credentials") turned every backend outage into a phantom auth bug.
      const kind = classifyFailure(err)
      if (kind === 'rejected') {
        const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error
        setError(msg || t('login.failed'))
      } else {
        setError(t(kind === 'timeout' ? 'login.timeout'
                 : kind === 'offline' ? 'login.offline'
                 : 'login.unreachable'))
        setRecheck(n => n + 1)  // resume polling; the banner clears when it comes back up
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    // Exactly one viewport tall, and it stays that way. `100dvh` rather than `100vh`
    // because a mobile browser's collapsing address bar makes `vh` taller than what is
    // actually visible, which is enough on its own to produce the scrollbar this screen
    // must not have. Everything inside is sized to fit rather than relying on the clip.
    // The top padding reserves the band the fixed controls panel occupies. Without it
    // the centred content rises into that corner on short viewports (measured: the two
    // panels collided at 1280x720) — `items-center` centres inside the padded box, so
    // this pushes the whole block clear rather than nudging it.
    // Symmetric padding, so the block sits on the true centre of the viewport rather
    // than being pushed off it by a one-sided allowance for the controls panel. That
    // allowance is no longer needed: the controls lost their caption and the right panel
    // lost a paragraph and a chip row, which together freed enough height for the
    // centred block to clear the corner on its own. Verified by measuring panel overlap
    // down to 1152x648 — it is not something to assume.
    <div className="h-[100dvh] bg-slate-950 overflow-hidden relative flex items-center justify-center p-4">

      {/* ── Background: video, animation, scrim ── */}
      <CyberBackdrop theme={theme} />

      {/* ── Controls panel (upper right) ──
          Language and appearance are both settable before anyone signs in, and they
          belong together: they are the two things that change how this screen reads.
          An operator who does not read English must be able to switch BEFORE
          authenticating — leaving the control behind the login would make the sign-in
          screen the one page they cannot read. Both choices are remembered on the
          device, so they are already applied on the next visit.

          Its own panel rather than a bare button, so it reads as part of the same
          system as the two panels below instead of a stray control floating on the
          video. Same glass treatment, same border, same corner geometry. */}
      {showLogin && (
        <div
          className={clsx(
            'fixed top-4 right-4 transition-all duration-700',
            formIn ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-3'
          )}
          style={{ zIndex: 30 }}
        >
          {/* Icons only. The caption that used to sit above these read as a heading for
              a section rather than a hint for two buttons, and both controls already say
              what they are on hover and to a screen reader — so it is kept as the group's
              accessible name and nothing is lost by not drawing it. */}
          <div
            className={clsx(PANEL_CLASS, 'flex items-center gap-2 px-3 py-2.5')}
            role="group"
            aria-label={t('login.appearanceLabel')}
          >
            <LanguageSwitcher />
            <span className="h-5 w-px bg-green-500/20" />
            <ThemeToggle variant="compact" />
          </div>
        </div>
      )}

      {/* ── Intro splash ── */}
      {!showLogin && (
        <div style={{ zIndex: 10 }} className="fixed inset-0">
          <IntroSplash onDone={handleDone} theme={theme} />
        </div>
      )}

      {/* ── Sign-in ──
          One panel: the form, and nothing beside it.

          This screen used to carry a second panel explaining the platform — the
          six-stage "From community to case" diagram under the Republic's name.
          That explanation now has a page of its own: the landing page at `/` says
          what Sentinel is, what it does and how it works, at length and in three
          languages, and an operator reaching this screen has either already read
          it or is here to sign in and does not want to. Restating it beside the
          badge field made the sign-in screen argue for a system the person is
          already trying to enter.

          The keys it used are not orphaned — `login.flowTitle` and the six
          `login.flow*` stage names are what the landing page's "How Sentinel
          works" section is built from (see lib/site.ts). */}
      {showLogin && (
        <div
          style={{ zIndex: 10 }}
          className={clsx(
            'relative w-full max-w-[440px] px-5 sm:px-8 transition-all duration-700',
            formIn ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-10'
          )}
        >
          <div className="grid gap-5 items-stretch">

            {/* ── Panel 1: sign in ── */}
            <div className={clsx(PANEL_CLASS, 'p-6 sm:p-7', '[@media(max-height:800px)]:p-4')}>
              {/* Corner accents */}
              {['-top-px -left-px border-t border-l','-top-px -right-px border-t border-r',
                '-bottom-px -left-px border-b border-l','-bottom-px -right-px border-b border-r',
              ].map((cls, i) => (
                <div key={i} className={`absolute w-4 h-4 border-green-500 ${cls}`} />
              ))}

              {/* Header */}
              <div className={clsx('text-center mb-6', '[@media(max-height:800px)]:mb-3')}>
                <p className={clsx(EYEBROW_CLASS, 'mb-3', '[@media(max-height:800px)]:mb-2')}>{t('login.terminalLabel')}</p>
                {/* The wordmark itself, not a styled string — one mark, one set of
                    geometry, used here at hero size and in the header at 24px. */}
                <Wordmark size="lg" tagline={SYSTEM_DESCRIPTOR} className="text-white" />
                {/* The red "Restricted · Authorized Personnel Only" chip sat here,
                    under the wordmark. It is gone from both public screens now:
                    the eyebrow above already says this is a secure access
                    terminal, the standing audit notice at the foot of the panel
                    says what is actually enforced, and a red warning above an
                    empty badge field greeted every legitimate officer as a
                    suspected intruder. `login.restrictedBanner` is kept in the
                    dictionaries — the string is correct and translated, and this
                    is a placement decision rather than a retraction. */}
              </div>

              {/* Form */}
              <form onSubmit={handleSubmit} className={clsx('space-y-4', `[@media(max-height:800px)]:space-y-3`)}>
                <div>
                  <label className="block text-sm font-bold uppercase tracking-[0.12em] text-slate-200 dark:text-green-400 mb-2 font-mono">
                    {t('login.badge')}
                  </label>
                  <input
                    type="text"
                    value={badge}
                    onChange={e => setBadge(e.target.value)}
                    placeholder={t('login.badgePlaceholder')}
                    className="w-full bg-slate-900/60 border border-slate-700 text-white text-base font-mono tracking-wide px-4 py-3 [@media(max-height:800px)]:py-2.5 placeholder-slate-500 hover:border-green-500/60 hover:bg-slate-900/80 focus:outline-none focus:border-green-500 focus:ring-1 focus:ring-green-500/40 transition-colors"
                    autoComplete="username"
                    autoFocus
                    spellCheck={false}
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold uppercase tracking-[0.12em] text-slate-200 dark:text-green-400 mb-2 font-mono">
                    {t('login.password')}
                  </label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder={t('login.passwordPlaceholder')}
                      className="w-full bg-slate-900/60 border border-slate-700 text-white text-base px-4 py-3 [@media(max-height:800px)]:py-2.5 pr-12 placeholder-slate-500 hover:border-green-500/60 hover:bg-slate-900/80 focus:outline-none focus:border-green-500 focus:ring-1 focus:ring-green-500/40 transition-colors"
                      autoComplete="current-password"
                    />
                    {/* A hit area, not a bare glyph: the icon alone gave no sign it could
                        be clicked until the colour changed under the cursor. */}
                    <button type="button" onClick={() => setShowPass(v => !v)}
                      aria-label={t(showPass ? 'login.hidePassword' : 'login.showPassword')}
                      title={t(showPass ? 'login.hidePassword' : 'login.showPassword')}
                      className={clsx(
                        'absolute right-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded',
                        'text-slate-400 transition-colors cursor-pointer',
                        'hover:text-green-300 hover:bg-green-500/15',
                        'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70'
                      )}
                      tabIndex={-1}>
                      {showPass ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                    </button>
                  </div>
                </div>

                {/* The backend is the only thing that can authenticate anyone, so its
                    absence is stated plainly and in amber — this is a "wait", not a
                    "you got it wrong". It clears itself when the service finishes booting. */}
                {ready === false && (
                  <div className="border border-amber-500/40 bg-amber-950/25 px-4 py-3 flex gap-2.5 items-start">
                    <span className="h-4 w-4 shrink-0 mt-0.5 rounded-full border-2 border-amber-900 border-t-amber-400 animate-spin" />
                    <p className="text-amber-300 text-sm leading-snug">{t('login.starting')}</p>
                  </div>
                )}

                {error && (
                  <div className="border border-red-500/40 bg-red-950/25 px-4 py-3 flex gap-2.5 items-start">
                    <span className="text-red-400 text-base shrink-0 leading-none mt-0.5">⚠</span>
                    <p className="text-red-300 text-sm leading-snug">{error}</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className={clsx(
                    'w-full py-3.5 [@media(max-height:800px)]:py-3 text-base font-black uppercase tracking-[0.16em] transition-all flex items-center justify-center gap-2.5 mt-1',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
                    loading
                      ? 'bg-green-950/60 text-green-500 cursor-not-allowed border border-green-900/40'
                      // Three things move on hover — fill, lift and glow — because one of
                      // them alone is easy to miss against an animated backdrop.
                      : 'bg-green-600 hover:bg-green-400 text-black border border-green-500 hover:border-green-300 cursor-pointer hover:-translate-y-px active:translate-y-0 active:scale-[0.99]'
                  )}
                  style={loading ? {} : { boxShadow: '0 0 24px rgba(34,197,94,0.35)' }}
                  onMouseEnter={e => { if (!loading) e.currentTarget.style.boxShadow = '0 0 38px rgba(34,197,94,0.65)' }}
                  onMouseLeave={e => { if (!loading) e.currentTarget.style.boxShadow = '0 0 24px rgba(34,197,94,0.35)' }}
                >
                  {loading ? (
                    <>
                      <span className="h-5 w-5 rounded-full border-2 border-green-900 border-t-green-500 animate-spin" />
                      <span className="font-mono text-sm tracking-widest">{t('login.authenticating')}</span>
                    </>
                  ) : (
                    <>
                      <Fingerprint className="h-5 w-5" />
                      {t('login.authenticate')}
                    </>
                  )}
                </button>
              </form>

              {/* ── Forgotten password ──
                  Under the button rather than beside the password field: it is
                  what you reach for after the sign-in has failed, not while you
                  are filling the form in.

                  The label asks a question and the modal behind it sends a
                  request to a person — there is no reset link and no code, by
                  design (see ForgotPasswordModal). Wording it as "Reset your
                  password" would promise something this system deliberately does
                  not do, and the telephone call that follows would read as a
                  fault rather than as the mechanism. */}
              <div className={clsx('mt-3 text-center', '[@media(max-height:800px)]:mt-2')}>
                <button
                  type="button"
                  onClick={() => setForgotOpen(true)}
                  className="text-xs font-mono tracking-wide text-slate-300 underline underline-offset-4 transition-colors hover:text-green-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70"
                >
                  {t('login.forgotPassword')}
                </button>
              </div>

              {/* Footer */}
              <div className={clsx(
                'mt-5 pt-4 border-t border-slate-700/60 flex items-center justify-between gap-3',
                '[@media(max-height:800px)]:mt-3 [@media(max-height:800px)]:pt-3'
              )}>
                {/* This indicator used to be hardcoded green, so it read SYSTEM ONLINE
                    while the backend was unreachable — reinforcing the wrong conclusion
                    that a rejected sign-in must be the operator's fault. */}
                <div className="flex items-center gap-2 min-w-0">
                  <div className={clsx('h-2 w-2 shrink-0 rounded-full animate-pulse',
                    ready === false ? 'bg-amber-500' : 'bg-green-500')} />
                  <p className="text-xs text-slate-300 font-mono tracking-wide truncate">
                    {t(ready === false ? 'login.systemStarting' : 'login.systemOnline')}
                  </p>
                </div>
                <LiveClock />
              </div>
            </div>

          </div>

          {/* The statute number this line used to cite could not be verified from
              anything in the repository, and a wrong legal reference on a national
              security system is worse than none. What remains is the part this system
              demonstrably does: every request is written to an immutable audit log. */}
          {/* This line has no panel behind it, and that turned out to matter: measured
              against the bare animated background it bottomed out at **1.03 : 1** in
              light mode, where dark text drifted over a dark patch of the canvas. It is
              invisible at that ratio, and only a worst-pixel-over-frames check finds it —
              a single sample lands on a good frame and reports 5 : 1. So it gets its own
              small surface rather than a darker text colour, which could not have fixed
              a background that moves. */}
          <div className="mt-4 flex justify-center">
            <p className={clsx(
              PANEL_CLASS,
              'px-3.5 py-1.5 text-center text-xs font-mono tracking-wide',
              'text-slate-200 dark:text-slate-300'
            )}>
              {t('login.legalNotice')}
            </p>
          </div>
        </div>
      )}

      {/* Mounted only while open, so its fields start empty every time rather
          than holding a badge number from a previous attempt behind a closed
          dialog. */}
      {forgotOpen && <ForgotPasswordModal onClose={() => setForgotOpen(false)} />}

      {/* The same help assistant as the dashboard — this is the screen where
          someone who has forgotten how to get in actually is. Its knowledge
          base works signed out; only the model fallback needs a session, and
          there is none to need yet. */}
      <HelpBot />
    </div>
  )
}

function LiveClock() {
  const [t, setT] = useState('')
  useEffect(() => {
    const tick = () => setT(new Date().toLocaleTimeString('en-RW', { hour12: false }))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [])
  // Real time, not decoration — it is the clock the audit trail timestamps against.
  return <p className="text-xs text-slate-300 font-mono tracking-wide shrink-0 tabular-nums">{t} CAT</p>
}
