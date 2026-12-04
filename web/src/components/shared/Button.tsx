'use client'

import { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Loader2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

// ---------------------------------------------------------------------------
// The system button.
//
// Every control in the application is one of five things, and the variant names
// say which:
//
//   primary    dark green  — the action this screen exists to perform
//   secondary  dark blue   — a real action that is not the main one
//   ghost      transparent — navigation and toggles
//   subtle     outlined    — cancel, close, "not now"
//   danger     red         — destructive, and deliberately the only red control
//
// One primary per screen. The green is the only thing on a page that looks like
// that, so two of them side by side leaves the operator with no primary at all.
//
// `on-accent` on the filled variants pins the dark token set inside the button,
// which is what keeps `text-white` actually white when the page is in light
// mode — see the theme system's guard rules. It is load-bearing, not decorative.
// ---------------------------------------------------------------------------

type Variant = 'primary' | 'secondary' | 'ghost' | 'subtle' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const VARIANT: Record<Variant, string> = {
  primary:
    'on-accent bg-accent-500 text-white shadow-sm hover:bg-accent-600 '
    + 'focus-visible:ring-accent-500 disabled:hover:bg-accent-500',
  secondary:
    'on-accent bg-brand-500 text-white shadow-sm hover:bg-brand-600 '
    + 'focus-visible:ring-brand-500 disabled:hover:bg-brand-500',
  ghost:
    'bg-transparent text-slate-300 hover:bg-slate-800 hover:text-white '
    + 'focus-visible:ring-slate-600',
  subtle:
    'border border-slate-700 bg-slate-800 text-slate-200 hover:border-slate-600 '
    + 'hover:text-white focus-visible:ring-slate-600',
  danger:
    'on-accent bg-red-600 text-white shadow-sm hover:bg-red-700 '
    + 'focus-visible:ring-red-500 disabled:hover:bg-red-600',
}

const SIZE: Record<Size, string> = {
  sm: 'h-8 gap-1.5 px-3 text-xs',
  md: 'h-9 gap-2 px-4 text-sm',
  lg: 'h-11 gap-2 px-5 text-sm',
}

const ICON: Record<Size, string> = { sm: 'h-3.5 w-3.5', md: 'h-4 w-4', lg: 'h-4 w-4' }

interface Props extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  variant?: Variant
  size?: Size
  icon?: LucideIcon
  /**
   * Shows a spinner and disables the button; the label stays, so width is stable.
   *
   * Usually you do not pass this. A click handler that returns a promise puts
   * the button into the loading state on its own and takes it out again when the
   * promise settles — see the note on `onClick`. Pass it explicitly only for
   * work this button cannot see, such as a refresh also triggered on mount.
   */
  loading?: boolean
  /**
   * Return the promise and the button reports on it. This is the same rule
   * AsyncButton follows, so the two behave identically and neither needs a
   * hand-wired `submitting` flag. A second click while the first is in flight is
   * dropped rather than queued — the double-submit is the bug being prevented.
   */
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => unknown
  /** What a screen reader hears while the button runs. */
  busyLabel?: string
  /** Stretch to the container — forms and modal footers. */
  block?: boolean
}

// Ref-forwarding because the confirmation dialog focuses its confirm button the
// moment it opens — without that the dialog appears with focus still on
// whatever was clicked behind it, so Enter re-triggers the original action.
export const Button = forwardRef<HTMLButtonElement, Props>(function Button({
  variant = 'secondary', size = 'md', icon: Icon, loading, block,
  onClick, busyLabel = 'Working…', className, children, disabled, ...rest
}, ref) {
  const { busy, handle } = useDerivedBusy(onClick, loading, disabled)
  return (
    <button
      {...rest}
      ref={ref}
      onClick={handle}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-lg font-semibold',
        'transition-colors focus-visible:outline-none focus-visible:ring-2',
        'focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
        'disabled:cursor-not-allowed disabled:opacity-50',
        busy && 'cursor-wait',
        VARIANT[variant], SIZE[size], block && 'w-full', className,
      )}
    >
      {/* The spinner takes the icon's slot rather than covering the label, so a
          button that already had an icon does not change width when it runs. */}
      {busy
        ? <Loader2 className={clsx(ICON[size], 'animate-spin')} />
        : Icon && <Icon className={ICON[size]} />}
      {children}
      {busy && <span className="sr-only" role="status">{busyLabel}</span>}
    </button>
  )
})

/**
 * Busy state derived from the handler's return value.
 *
 * Shared by `Button` and `IconButton` so a control cannot report differently
 * depending on which of the two it happens to be. `AsyncButton` implements the
 * same rule against a raw `<button>`, for the several hundred controls in this
 * codebase that carry their own Tailwind and cannot become a `Button` without
 * changing how they look.
 */
function useDerivedBusy(
  onClick: ((e: React.MouseEvent<HTMLButtonElement>) => unknown) | undefined,
  loading: boolean | undefined,
  disabled: boolean | undefined,
) {
  const [running, setRunning] = useState(false)
  const alive = useRef(true)
  const inFlight = useRef(false)
  useEffect(() => () => { alive.current = false }, [])

  const handle = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    // The ref, not the state: two clicks in one frame both read the stale value.
    if (inFlight.current || disabled || loading) return
    const result = onClick?.(e)
    if (typeof (result as Promise<unknown> | null)?.then !== 'function') return
    inFlight.current = true
    setRunning(true)
    const settle = () => {
      inFlight.current = false
      if (alive.current) setRunning(false)
    }
    // Both arms, so a rejected save does not leave the button spinning forever —
    // and the caller's own rejection handling is left entirely alone.
    ;(result as Promise<unknown>).then(settle, settle)
  }, [onClick, disabled, loading])

  return { busy: running || !!loading, handle }
}

/**
 * A square icon-only button. Separate rather than a Button prop because it needs
 * an accessible name and the type system should insist on one.
 */
export function IconButton({
  variant = 'ghost', size = 'md', icon: Icon, label, loading,
  onClick, className, disabled, ...rest
}: Omit<Props, 'children' | 'block' | 'icon'> & { icon: LucideIcon; label: string }) {
  const { busy, handle } = useDerivedBusy(onClick, loading, disabled)
  return (
    <button
      {...rest}
      onClick={handle}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      aria-label={label}
      // `title` is the browser's own tooltip and is the right tool for a bare
      // label on an icon. Anything longer than a label — an explanation of what
      // the control does — belongs in Tooltip, which is styled, reachable by
      // keyboard, and does not wait a second and a half to appear.
      title={label}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-lg transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        'focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:opacity-50',
        busy && 'cursor-wait',
        VARIANT[variant],
        size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-11 w-11' : 'h-9 w-9',
        className,
      )}
    >
      {busy
        ? <Loader2 className={clsx(ICON[size], 'animate-spin')} />
        : <Icon className={ICON[size]} />}
    </button>
  )
}
