'use client'

/**
 * ForgotPasswordModal — the locked-out operator's only self-service action.
 *
 * It sends a message to a human. It does not reset anything, does not e-mail a
 * link, and there is no second screen where a code gets typed in — the flow ends
 * here, with a telephone call the operator has to wait for. That is unusual
 * enough that the modal spends its first paragraph saying so: an operator who
 * expects a reset link will read the silence that follows as a broken system and
 * press the button again.
 *
 * Two things about the shape:
 *
 *   The explainer comes BEFORE the fields, not after. It is the answer to "why
 *   am I filling in five boxes when other systems just e-mail me a link", and
 *   answering that after the work is done is answering it too late.
 *
 *   Success replaces the form rather than closing the modal. The reply is the
 *   only place the operator is told they will be phoned rather than e-mailed,
 *   and a toast that vanishes in four seconds is not where that belongs.
 *
 * The reply is deliberately identical for a real badge and an invented one — see
 * `authApi.requestPasswordReset`. Nothing here may branch on it, and there is
 * nothing in the response to branch on.
 */

import { useEffect, useRef, useState } from 'react'
import { X, KeyRound, ShieldAlert, CheckCircle2, PhoneCall } from 'lucide-react'
import clsx from 'clsx'
import { authApi } from '@/lib/api'
import { useTranslation } from '@/components/shared/I18nProvider'
import { AsyncButton } from '@/components/shared/AsyncButton'
// The sign-in screen's own glass treatment. Imported rather than restated: the
// two alphas in it are measured values (light mode needs roughly twice dark
// mode's opacity to hold a legible ratio over the moving backdrop), and a third
// hand-copied pair would drift from them the first time either is retuned.
import { PANEL_CLASS } from '@/components/landing/primitives'

// Same field treatment as the sign-in form directly behind this modal — it is
// the same screen as far as the operator is concerned.
const INPUT =
  'w-full bg-slate-900/60 border border-slate-700 text-white text-sm px-3 py-2.5 '
  + 'placeholder-slate-500 hover:border-green-500/60 focus:outline-none focus:border-green-500 '
  + 'focus:ring-1 focus:ring-green-500/40 transition-colors'

const LABEL =
  'block text-xs font-bold uppercase tracking-[0.12em] text-slate-200 dark:text-green-400 mb-1.5 font-mono'

interface Props {
  onClose: () => void
}

export function ForgotPasswordModal({ onClose }: Props) {
  const { t } = useTranslation()

  const [fullName, setFullName] = useState('')
  const [institution, setInstitution] = useState('')
  const [badge, setBadge] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')

  /**
   * The server's acknowledgement, shown verbatim.
   *
   * Held rather than toasted because it is the only place the operator learns
   * that the answer arrives by telephone. Its presence is also what swaps the
   * form out, so a second submission is impossible without reopening the modal.
   */
  const [sent, setSent] = useState<string | null>(null)

  const firstField = useRef<HTMLInputElement>(null)

  /**
   * One submission at a time, guarded by a ref rather than by state.
   *
   * AsyncButton already drops a second click on its own, but it cannot see the
   * other way in: pressing Enter in a field submits the form directly. Two
   * routes to one action need one latch between them, and state would not do —
   * both presses inside a single frame read the same pre-render value.
   */
  const inFlight = useRef(false)

  useEffect(() => {
    firstField.current?.focus()
  }, [])

  // Escape closes, as it does for every other dialog in the product. Bound on
  // the document rather than the panel because focus may be inside an input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const filled = [fullName, institution, badge, email, phone].every(v => v.trim().length > 0)

  const submit = async () => {
    if (inFlight.current || sent) return
    setError('')
    if (!filled) {
      setError(t('forgotPassword.required'))
      return
    }
    // A shape check only, and only to catch a typo before a request that cannot
    // be answered — the address is going to a person, not to a mail server.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('forgotPassword.invalidEmail'))
      return
    }

    inFlight.current = true
    try {
      const res = await authApi.requestPasswordReset({
        full_name: fullName.trim(),
        institution: institution.trim(),
        badge_number: badge.trim().toUpperCase(),
        email: email.trim(),
        phone: phone.trim(),
      })
      setSent(res.data?.message ?? t('forgotPassword.sentTitle'))
    } catch {
      // No detail from the error, deliberately. Every failure mode here is
      // "the request did not arrive", and the operator's next step is the same
      // for all of them: find a supervisor. Distinguishing a 400 from a 503
      // would only invite them to retry a form that is not the problem.
      setError(t('forgotPassword.failed'))
    } finally {
      inFlight.current = false
    }
  }

  return (
    <div
      /**
       * A dimmer, not a blackout.
       *
       * This was `bg-black/75`, which sealed the sign-in screen off completely
       * and made the dialog look like it belonged to a different application.
       * At 55% the video and the canvas animation still read through, so the
       * modal sits on the same backdrop as the panel it was opened from.
       *
       * It cannot go to zero: without some scrim the sign-in form behind shows
       * through the dialog's own translucency and the two sets of text collide.
       * The blur does the rest of that separation — the backdrop stays as
       * motion and colour, while the form behind stops being readable.
       *
       * `slate-950`, NOT `black`. The palette mirrors, so slate-950 is near-black
       * in dark mode and near-white in light — which is what the panel on top of
       * it does too. A literal black scrim does not mirror, and in light mode it
       * dragged the composite under the panel down to a mid grey: measured, the
       * body copy fell to 2.65 : 1 and the amber notice to 1.71 : 1, against a
       * panel that is supposed to be a light surface carrying dark text. Making
       * the scrim mirror alongside the panel puts this dialog back on the same
       * composite the sign-in panel was measured on.
       */
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
      // Click-outside closes only while the form is live. Once the request is
      // sent, a stray click must not wipe the one screen that says "you will be
      // telephoned" before it has been read.
      onMouseDown={e => { if (!sent && e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="forgot-password-title"
        // Square, translucent and green-edged — the sign-in panel's geometry,
        // because this opens on top of that panel and a rounded opaque card
        // beside it reads as a different product.
        //
        // The panel itself does NOT scroll; the div inside it does. Putting
        // `overflow-y-auto` here instead would anchor the corner brackets below
        // to the scrollable content rather than to the frame, so the bottom two
        // would sit under the fold on a short viewport and slide away as soon as
        // the form was scrolled.
        className={clsx(PANEL_CLASS, 'flex w-full max-w-md flex-col max-h-[90dvh]')}
      >
        {/* The same HUD corner brackets the sign-in panel carries. Positioned
            one pixel outside the edge so they sit on the border rather than
            beside it; PANEL_CLASS is already `relative`, which is what these
            anchor to. Decorative, hence aria-hidden on the group. */}
        <div aria-hidden>
          {['-top-px -left-px border-t border-l', '-top-px -right-px border-t border-r',
            '-bottom-px -left-px border-b border-l', '-bottom-px -right-px border-b border-r',
          ].map((cls, i) => (
            <div key={i} className={`pointer-events-none absolute z-10 h-4 w-4 border-green-500 ${cls}`} />
          ))}
        </div>

        {/* The scroller. `min-h-0` is load-bearing: a flex child defaults to
            min-height:auto, which refuses to shrink below its content and would
            let a long form push the panel past max-h-[90dvh] instead of
            scrolling inside it. */}
        <div className="flex min-h-0 flex-col overflow-y-auto">

        {/* Header */}
        {/* `border-slate-700/60` matches the divider on the sign-in panel. A
            solid slate-800 rule looked painted on over a translucent surface —
            the line has to be as see-through as the panel carrying it. */}
        <div className="flex items-start justify-between border-b border-slate-700/60 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 shrink-0 text-green-500" aria-hidden />
            <div>
              <h2 id="forgot-password-title" className="text-sm font-bold text-white">
                {sent ? t('forgotPassword.sentTitle') : t('forgotPassword.title')}
              </h2>
              {/* slate-300, not slate-400: on this ramp slate-400 measures under
                  AA on the panel in light mode (3.96 : 1 on the sign-in screen,
                  2.65 here). slate-300 is the first step that clears. */}
              {!sent && (
                <p className="text-xs text-slate-300">{t('forgotPassword.subtitle')}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('forgotPassword.close')}
            className="ml-3 shrink-0 text-slate-500 transition-colors hover:text-slate-300"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {sent ? (
          /* ── Sent ──
             The server's own sentence, shown as-is. It is the same sentence for
             every caller, which is the point: this screen cannot be used to
             discover whether a badge number is real. */
          <div className="px-5 py-6">
            <div className="mb-4 flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-500" aria-hidden />
              <p className="text-sm leading-relaxed text-slate-200">{sent}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full border border-green-500 bg-green-600 py-2.5 text-sm font-bold uppercase tracking-[0.14em] text-black transition hover:bg-green-400"
            >
              {t('forgotPassword.close')}
            </button>
          </div>
        ) : (
          <div className="px-5 py-4">
            {/* Why this form does not just e-mail you a link. */}
            <p className="text-xs leading-relaxed text-slate-300">
              {t('forgotPassword.explainer')}
            </p>

            {/* The amber survives on the border and the fill, which are non-text
                and only need 3 : 1. The words take the neutral in light mode:
                amber-300 mirrors to a mid amber there and measured 1.71 : 1 on
                this panel, which is not readable. Same resolution the sign-in
                screen reached for its greens — colour where it can carry, a
                neutral where it cannot. */}
            <p className="mt-3 flex gap-2 border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-snug text-slate-200 dark:text-amber-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{t('forgotPassword.verifyNotice')}</span>
            </p>

            <form
              className="mt-4 grid gap-3"
              onSubmit={e => { e.preventDefault(); void submit() }}
            >
              <div>
                <label className={LABEL} htmlFor="fp-name">{t('forgotPassword.fullName')}</label>
                <input id="fp-name" ref={firstField} className={INPUT} value={fullName}
                       autoComplete="name" placeholder={t('forgotPassword.fullNamePlaceholder')}
                       onChange={e => setFullName(e.target.value)} />
              </div>

              <div>
                <label className={LABEL} htmlFor="fp-inst">{t('forgotPassword.institution')}</label>
                <input id="fp-inst" className={INPUT} value={institution}
                       autoComplete="organization" placeholder={t('forgotPassword.institutionPlaceholder')}
                       onChange={e => setInstitution(e.target.value)} />
              </div>

              <div>
                <label className={LABEL} htmlFor="fp-badge">{t('forgotPassword.badge')}</label>
                <input id="fp-badge" className={clsx(INPUT, 'font-mono tracking-wide')} value={badge}
                       autoComplete="username" spellCheck={false}
                       placeholder={t('forgotPassword.badgePlaceholder')}
                       onChange={e => setBadge(e.target.value)} />
              </div>

              <div>
                <label className={LABEL} htmlFor="fp-email">{t('forgotPassword.email')}</label>
                <input id="fp-email" type="email" className={INPUT} value={email}
                       autoComplete="email" spellCheck={false}
                       placeholder={t('forgotPassword.emailPlaceholder')}
                       onChange={e => setEmail(e.target.value)} />
              </div>

              <div>
                <label className={LABEL} htmlFor="fp-phone">{t('forgotPassword.phone')}</label>
                <input id="fp-phone" type="tel" className={INPUT} value={phone}
                       autoComplete="tel" placeholder={t('forgotPassword.phonePlaceholder')}
                       onChange={e => setPhone(e.target.value)} />
                {/* The one field whose purpose is not obvious, so it says it. */}
                <p className="mt-1 flex gap-1.5 text-[12px] leading-snug text-slate-300">
                  <PhoneCall className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>{t('forgotPassword.phoneHint')}</span>
                </p>
              </div>

              {/* Red mirrors the same way amber does — red-300 and red-400 are
                  one mid red in light mode (2.8 : 1) and even red-100 only
                  reaches 4.4. The border and fill keep this legible as an error;
                  the sentence itself has to be readable first. */}
              {error && (
                <p className="border border-red-500/40 bg-red-950/25 px-3 py-2 text-xs leading-snug text-slate-200 dark:text-red-300">
                  {error}
                </p>
              )}

              <div className="mt-1 flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 border border-slate-700 py-2.5 text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white"
                >
                  {t('forgotPassword.cancel')}
                </button>
                {/* AsyncButton derives its spinner from the returned promise — it
                    must be returned, not voided, or the button never spins.

                    `type="button"`, NOT `type="submit"`: a submit button inside
                    this form would fire its own onClick and then submit the
                    form, running the handler twice on one press. The form's
                    onSubmit stays for the Enter key, and the ref latch in
                    submit() keeps the two routes from overlapping. */}
                <AsyncButton
                  type="button"
                  busyLabel={t('forgotPassword.sending')}
                  disabled={!filled}
                  onClick={() => submit()}
                  className={clsx(
                    'flex-1 border py-2.5 text-sm font-bold uppercase tracking-[0.12em] transition',
                    filled
                      ? 'border-green-500 bg-green-600 text-black hover:bg-green-400'
                      : 'cursor-not-allowed border-slate-700 bg-slate-800 text-slate-500',
                  )}
                >
                  {t('forgotPassword.send')}
                </AsyncButton>
              </div>
            </form>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}
