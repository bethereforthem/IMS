'use client'

import {
  cloneElement, forwardRef, isValidElement,
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Plain-language explanations, attached to the thing being explained.
//
// Most people using this system are not analysts and did not read a manual.
// "Pre-Trial 41" is a complete sentence to whoever built the screen and close to
// meaningless to a duty officer covering a shift — so every counter, card and
// panel can carry a sentence saying what it counts and why it matters, and that
// sentence appears where the pointer already is rather than in a help page
// nobody opens.
//
// Three rules this component exists to enforce:
//
//   1. Hover is not the only way in. Everything here also opens on keyboard
//      focus, and `InfoDot` gives touch users a target they can tap that is not
//      the card itself — tapping a card usually navigates, so a touch-triggered
//      tooltip on the card would fight the card's real job.
//   2. It is a description, never a control. The bubble is `pointer-events-none`
//      and `role="tooltip"`, wired to the trigger with `aria-describedby`, so a
//      screen reader announces the explanation as part of the card instead of as
//      a separate stop.
//   3. It must never be the reason something is unreadable. The bubble renders
//      in a portal at the top layer, so a card inside `overflow-hidden` — every
//      table, every scrolling panel — does not clip its own explanation.
//
// Positioning is deliberately simple: measure, place, clamp to the viewport,
// flip if there is no room, and close on scroll rather than track it. Tracking
// would mean a bubble that slides around under a moving page, and the pointer
// has already left the card by then anyway.
// ---------------------------------------------------------------------------

/**
 * `useLayoutEffect` on the client, `useEffect` on the server.
 *
 * These components are server-rendered like everything else in the dashboard,
 * and React warns on every one of them if `useLayoutEffect` is called there.
 * The measurement genuinely has to happen before paint — a bubble positioned in
 * a passive effect flashes at the top-left corner first — so the hook stays, and
 * only its server-side twin is swapped out.
 */
const useMeasureEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Preferred side. The bubble flips to the other one if there is no room. */
type Side = 'top' | 'bottom'

interface Coords { left: number; top: number; arrow: number; side: Side }

/** Gap between the trigger and the bubble, and the minimum margin to the edge. */
const OFFSET = 8
const EDGE = 8

interface Props {
  /** The explanation. Keep it to one or two plain sentences — no jargon. */
  content: React.ReactNode
  children: React.ReactNode
  side?: Side
  /**
   * Hover dwell before the bubble opens. The default is long enough that
   * sweeping the pointer across a six-tile grid opens nothing, and short enough
   * that stopping on a tile feels immediate. Keyboard focus ignores it.
   */
  delay?: number
  /**
   * The wrapper's own classes. `contents` by default so the wrapper takes no
   * part in the parent's grid or flex layout — a tooltip must not change how the
   * thing it describes is laid out.
   */
  className?: string
  /** Render the children untouched. For when the description isn't known yet. */
  disabled?: boolean
}

export function Tooltip({
  content, children, side = 'top', delay = 350, className, disabled,
}: Props) {
  const id = useId()
  const wrapRef = useRef<HTMLSpanElement>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<Coords | null>(null)

  const cancel = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
  }, [])

  const close = useCallback(() => { cancel(); setOpen(false); setCoords(null) }, [cancel])

  // Measure after the bubble is in the DOM but before the browser paints, so it
  // never appears at 0,0 for a frame and then jumps into place.
  useMeasureEffect(() => {
    if (!open) return
    const anchor = wrapRef.current
    const bubble = bubbleRef.current
    if (!anchor || !bubble) return

    const a = anchorRect(anchor)
    const b = bubble.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    const vh = document.documentElement.clientHeight

    // Flip when the preferred side has no room but the other one does. If
    // neither does — a very short window — keep the preference and let the
    // clamp below deal with it.
    const fitsAbove = a.top - b.height - OFFSET >= EDGE
    const fitsBelow = a.bottom + b.height + OFFSET <= vh - EDGE
    const placed: Side = side === 'top'
      ? (fitsAbove || !fitsBelow ? 'top' : 'bottom')
      : (fitsBelow || !fitsAbove ? 'bottom' : 'top')

    const left = clamp(
      a.left + a.width / 2 - b.width / 2,
      EDGE,
      Math.max(EDGE, vw - b.width - EDGE),
    )
    const top = placed === 'top'
      ? Math.max(EDGE, a.top - b.height - OFFSET)
      : Math.min(vh - b.height - EDGE, a.bottom + OFFSET)

    // The arrow stays under the middle of the card even after the bubble has
    // been clamped away from it — which is the case that makes an arrow worth
    // having at all, in a grid where four cards sit side by side.
    const arrow = clamp(a.left + a.width / 2 - left, 14, Math.max(14, b.width - 14))

    setCoords({ left, top, arrow, side: placed })
  }, [open, side, content])

  // A tooltip that outlives the pointer is a tooltip in the way. Scrolling,
  // resizing and Escape all dismiss it.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, close])

  useEffect(() => cancel, [cancel])

  if (disabled || !content) return <>{children}</>

  return (
    <span
      ref={wrapRef}
      className={className ?? 'contents'}
      // `pointerType` is checked because a tap fires pointerenter too, and on a
      // card that navigates the operator would get an explanation of the page
      // they are already leaving. Touch is served by InfoDot instead.
      onPointerEnter={e => {
        if (e.pointerType !== 'mouse') return
        cancel()
        timer.current = setTimeout(() => setOpen(true), delay)
      }}
      onPointerLeave={close}
      // Capture, because focus lands on the child, not on this wrapper.
      onFocusCapture={() => { cancel(); setOpen(true) }}
      onBlurCapture={close}
    >
      <TooltipTarget id={id} open={open}>{children}</TooltipTarget>
      {open && <Bubble ref={bubbleRef} id={id} coords={coords}>{content}</Bubble>}
    </span>
  )
}

/**
 * A small "i" that opens the same explanation on click.
 *
 * This is the touch and discoverability half of the story. Hover is invisible —
 * nobody knows an explanation exists until they happen to rest the pointer on
 * the right card — and on a phone or a tablet hover does not exist at all. The
 * dot is a real button with a real accessible name, sized as its own target so
 * tapping it never triggers the card underneath it.
 */
export function InfoDot({ content, label, className, side = 'top' }: {
  content: React.ReactNode
  /** Accessible name, e.g. `What "Pre-Trial" means`. */
  label: string
  className?: string
  side?: Side
}) {
  const id = useId()
  const btnRef = useRef<HTMLButtonElement>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<Coords | null>(null)

  const close = useCallback(() => { setOpen(false); setCoords(null) }, [])

  useMeasureEffect(() => {
    if (!open) return
    const anchor = btnRef.current
    const bubble = bubbleRef.current
    if (!anchor || !bubble) return
    const a = anchor.getBoundingClientRect()
    const b = bubble.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    const vh = document.documentElement.clientHeight
    const fitsAbove = a.top - b.height - OFFSET >= EDGE
    const placed: Side = side === 'top' ? (fitsAbove ? 'top' : 'bottom') : 'bottom'
    const left = clamp(a.left + a.width / 2 - b.width / 2, EDGE,
      Math.max(EDGE, vw - b.width - EDGE))
    const top = placed === 'top'
      ? Math.max(EDGE, a.top - b.height - OFFSET)
      : Math.min(vh - b.height - EDGE, a.bottom + OFFSET)
    const arrow = clamp(a.left + a.width / 2 - left, 14, Math.max(14, b.width - 14))
    setCoords({ left, top, arrow, side: placed })
  }, [open, side, content])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    // Any tap elsewhere dismisses it — the usual way out of a popover on touch,
    // where there is no "move the pointer away".
    const onAway = (e: PointerEvent) => {
      if (!btnRef.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onAway)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onAway)
      window.removeEventListener('scroll', close, true)
    }
  }, [open, close])

  if (!content) return null

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={e => {
          // Cards are frequently links or have their own onClick. Explaining a
          // card must never also activate it.
          e.preventDefault()
          e.stopPropagation()
          setOpen(o => !o)
        }}
        onPointerEnter={e => { if (e.pointerType === 'mouse') setOpen(true) }}
        onPointerLeave={e => { if (e.pointerType === 'mouse') setOpen(false) }}
        className={clsx(
          'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full',
          'text-fg-faint transition-colors hover:bg-surface-hover hover:text-fg-body',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500',
          open && 'bg-surface-hover text-fg-body',
          className,
        )}
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && <Bubble ref={bubbleRef} id={id} coords={coords}>{content}</Bubble>}
    </>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/**
 * Puts `aria-describedby` on the described element itself.
 *
 * A screen reader has to hear the explanation as part of the card, so the
 * attribute is cloned onto a single element child. `display: contents` wrappers
 * are removed from the accessibility tree in some browsers, which is exactly
 * where the attribute would go to die — hence the clone rather than a wrapper.
 * Anything that is not one element (a fragment, a string, a list) has no single
 * element to describe, and keeps the hover behaviour without the wiring.
 */
function TooltipTarget({ id, open, children }: {
  id: string; open: boolean; children: React.ReactNode
}) {
  if (!open || !isValidElement(children)) return <>{children}</>
  return cloneElement(children as React.ReactElement<{ 'aria-describedby'?: string }>, {
    'aria-describedby': id,
  })
}

/**
 * The bubble itself, in a portal.
 *
 * Rendered at `opacity-0` until it has been measured and placed. Without that
 * it flashes at the top-left of the window for one frame on every open, which
 * on a grid of cards is a page that appears to twitch.
 */
const Bubble = forwardRef<HTMLDivElement, {
  id: string; coords: Coords | null; children: React.ReactNode
}>(function Bubble({ id, coords, children }, ref) {
  // Portals need a DOM, and this component renders on the server too.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) return null

  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      style={{
        position: 'fixed',
        left: coords?.left ?? 0,
        top: coords?.top ?? 0,
        maxWidth: 'min(20rem, calc(100vw - 1rem))',
      }}
      className={clsx(
        // z-50 clears the sidebar (z-30) and the mobile scrim (z-20). Modals
        // sit above this, and a tooltip inside one portals to the same layer,
        // so it still lands on top of its own dialog.
        'pointer-events-none z-50 rounded-lg border border-line-strong bg-surface-raised',
        'px-3 py-2 text-xs leading-snug text-fg-body shadow-popover',
        coords ? 'opacity-100' : 'opacity-0',
      )}
    >
      {children}
      {coords && (
        <span
          aria-hidden
          style={{
            left: coords.arrow,
            [coords.side === 'top' ? 'bottom' : 'top']: -4,
          } as React.CSSProperties}
          className={clsx(
            'absolute h-2 w-2 -translate-x-1/2 rotate-45 bg-surface-raised',
            // Only the two outward-facing edges are drawn, so the arrow reads as
            // a continuation of the bubble's border rather than a diamond
            // floating next to it.
            coords.side === 'top'
              ? 'border-b border-r border-line-strong'
              : 'border-l border-t border-line-strong',
          )}
        />
      )}
    </div>,
    document.body,
  )
})

/**
 * The trigger's box.
 *
 * A `display: contents` wrapper has no box of its own, so its rect is all
 * zeroes — the child's rect is the one the bubble must be positioned against.
 */
function anchorRect(el: HTMLElement): DOMRect {
  const own = el.getBoundingClientRect()
  if (own.width || own.height) return own
  const child = el.firstElementChild as HTMLElement | null
  return child ? child.getBoundingClientRect() : own
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi)
}
