import clsx from 'clsx'

// ---------------------------------------------------------------------------
// The Sentinel logotype.
//
// Type, not an emblem — deliberately. This system already carries two real
// marks: the national coat of arms on the left of the header and the signed-in
// officer's own institution crest on the right. Both are official artwork with
// meaning behind them. A third, invented symbol between them would compete with
// both and stand for nothing, so the product name is set as a logotype and
// nothing more.
//
// What makes it a mark rather than a heading is the letter-spacing, and one
// detail that is easy to miss: the trailing space after the final "L" is
// cancelled with a negative right margin. Without it, tracked type sits visibly
// off-centre inside any centred container — the single most common way a
// wordmark looks unconsidered.
//
// Tracking OPENS as the type grows. Spacing that reads as confident at 14px
// reads as cramped at 80px, so `sm` through `lg` step up rather than scaling one
// value. No font is loaded: the interface stack is used, so the mark can never
// fall back to something unintended on a machine missing a webfont.
//
// Colour is inherited (`text-*` on the caller), so one component serves the dark
// header, the light theme and a print stylesheet without variants.
// ---------------------------------------------------------------------------

interface WordmarkProps {
  /** `sm` for the header, `lg` for the sign-in screen. */
  size?: 'sm' | 'md' | 'lg'
  /**
   * Retained so call sites read explicitly, and because the name is the whole
   * mark — there is no emblem variant to opt out of.
   */
  wordOnly?: boolean
  /** Descriptor beneath the name — sign-in and print, never the header. */
  tagline?: string
  className?: string
}

const WORD_SIZE = { sm: 'text-base', md: 'text-xl', lg: 'text-5xl' }
const TRACKING = { sm: '0.22em', md: '0.24em', lg: '0.28em' }

export function Wordmark({ size = 'sm', tagline, className }: WordmarkProps) {
  return (
    <span className={clsx('inline-flex flex-col justify-center', className)}>
      <span
        className={clsx('font-bold uppercase leading-none', WORD_SIZE[size])}
        // The negative margin cancels the trailing letter-space so the mark is
        // optically centred, not merely mathematically centred.
        style={{ letterSpacing: TRACKING[size], marginRight: `-${TRACKING[size]}` }}
      >
        Sentinel
      </span>
      {tagline && (
        <span
          className="mt-1.5 text-[11px] font-medium uppercase leading-none opacity-60"
          style={{ letterSpacing: '0.3em', marginRight: '-0.3em' }}
        >
          {tagline}
        </span>
      )}
    </span>
  )
}
