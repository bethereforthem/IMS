'use client'

import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Fade a section in as it reaches the viewport.
//
// Three things it deliberately does not do:
//
//   It does not hide anything until the browser has said it can show it again.
//   The hidden class is applied on mount, never on the server, so a visitor
//   with JavaScript disabled — or one whose bundle has not arrived yet — reads
//   a complete page instead of a blank one. That failure mode is the reason
//   most scroll animations should not be written at all.
//
//   It does not animate under `prefers-reduced-motion`. `motion-safe:` gates
//   the transform, and the reduced-motion path is plain opacity at full value,
//   which is to say: nothing moves.
//
//   It does not keep observing. One element, one reveal, then the observer
//   disconnects — a landing page with thirty live observers scrolls badly on
//   exactly the low-end hardware this system is used on.
// ---------------------------------------------------------------------------

export function Reveal({ children, delayMs = 0, className }: {
  children: React.ReactNode
  /** Stagger, for a row of cards. Kept small — this is a fade, not a sequence. */
  delayMs?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [armed, setArmed] = useState(false)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setShown(true); return }
    setArmed(true)
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setShown(true); io.disconnect() }
    }, { rootMargin: '0px 0px -10% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const hidden = armed && !shown

  return (
    <div
      ref={ref}
      className={clsx(
        'transition-all duration-700 ease-out motion-reduce:transition-none',
        hidden ? 'opacity-0 motion-safe:translate-y-6' : 'opacity-100 translate-y-0',
        className,
      )}
      style={hidden ? undefined : { transitionDelay: `${delayMs}ms` }}
    >
      {children}
    </div>
  )
}
