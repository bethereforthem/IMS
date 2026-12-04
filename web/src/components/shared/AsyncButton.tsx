'use client'

import { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import { useLinkStatus } from 'next/link'
import { Loader2 } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// A button that shows it is working, without being told.
//
// The problem this solves is the one an operator actually complains about: they
// press "Approve", the request takes two seconds, nothing on the screen changes,
// so they press it again — and now there are two approvals, or an error, or
// both. Before this the fix was bespoke on every screen: a `submitting` flag, a
// `downloadingId`, a `busy`, a `working`, each wired by hand, each forgotten
// somewhere. Roughly four hundred controls in this application, and fewer than
// thirty of them said anything at all while they ran.
//
// So the state is derived instead of declared. If the click handler returns a
// promise, the button is working until that promise settles. Nothing to wire,
// nothing to forget, and no state to leave stale in a `catch` that returned
// early.
//
//     <AsyncButton onClick={() => api.approve(id)} className="…">Approve</AsyncButton>
//
// Deliberate choices:
//
//   Feedback is local, never global. No overlay, no blocked page, no spinner in
//   the middle of the screen. The control the operator pressed is the control
//   that reports, and the rest of the page stays live — they can keep reading,
//   scrolling and filling in the next field while a save is in flight. A modal
//   "Please wait" for a 400ms request is what makes a system exhausting.
//
//   The width does not move. Children stay in the layout and go `invisible`,
//   and the spinner is centred on top of them. Swapping the label for a spinner
//   makes buttons jump and rows reflow; on a list of twenty records that reads
//   as the page breaking.
//
//   A second click during the first is dropped, not queued. That is the actual
//   bug being prevented, and `disabled` alone does not prevent it — the handler
//   can fire before React re-renders.
//
// The one constraint: the spinner is absolutely positioned, so the button is
// `relative`. Two buttons in this codebase position themselves absolutely; both
// are synchronous close buttons and neither uses this component.
// ---------------------------------------------------------------------------

interface Props extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  /**
   * Return the promise. A concise arrow body (`() => save(id)`) already does;
   * an `async` handler does; a block body needs an explicit `return`. Returning
   * nothing is fine and simply means the button never enters the busy state.
   */
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => unknown
  /**
   * Force the busy state from outside — for work that starts somewhere else, or
   * for a handler whose promise this button cannot see. OR'd with the derived
   * state rather than replacing it.
   */
  pending?: boolean
  /**
   * What a screen reader hears while the button runs. It is announced politely,
   * so it does not interrupt whatever is being read.
   */
  busyLabel?: string
  /** Spinner size. Match the button's own icons; `sm` suits `text-xs` controls. */
  spinnerSize?: 'sm' | 'md'
}

export const AsyncButton = forwardRef<HTMLButtonElement, Props>(function AsyncButton({
  onClick, pending, busyLabel = 'Working…', spinnerSize = 'sm',
  className, children, disabled, ...rest
}, ref) {
  const [running, setRunning] = useState(false)
  const busy = running || !!pending

  // Resolving after the row has been filtered away, the modal closed or the
  // page navigated is the common case here, not the exotic one.
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  // Guarded by a ref, not by `busy`: two clicks inside one frame both read the
  // pre-render value of the state, and the second one gets through.
  const inFlight = useRef(false)

  const handle = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    if (inFlight.current || disabled || pending) return
    const result = onClick?.(e)
    if (!isThenable(result)) return
    inFlight.current = true
    setRunning(true)
    // The promise is observed, never swallowed: the caller's own `.catch` still
    // runs, and an unhandled rejection stays unhandled and visible in the
    // console rather than being quietly absorbed by the button.
    result.then(
      () => { inFlight.current = false; if (alive.current) setRunning(false) },
      () => { inFlight.current = false; if (alive.current) setRunning(false) },
    )
  }, [onClick, disabled, pending])

  return (
    <button
      {...rest}
      ref={ref}
      onClick={handle}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={clsx('relative', busy && 'cursor-wait', className)}
    >
      {/* `invisible` rather than removed: the button keeps the exact size it
          had, so nothing around it moves while the request is in flight. */}
      <span className={clsx('contents', busy && 'invisible')}>{children}</span>
      {busy && (
        <>
          <span className="absolute inset-0 flex items-center justify-center">
            <Loader2 className={clsx(
              'animate-spin',
              spinnerSize === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4',
            )} />
          </span>
          <span className="sr-only" role="status">{busyLabel}</span>
        </>
      )}
    </button>
  )
})

/**
 * The same derivation, for work that is not a button.
 *
 * Form submits, `<select>` changes, drag-drop handlers and the "retry" links in
 * error panels all need to say they are working, and none of them are a
 * `<button>`. `run` wraps the async function; `pending` is true while it is in
 * flight. Rejections propagate — this reports, it does not handle.
 *
 *     const { run, pending } = useAsyncAction()
 *     <form onSubmit={e => { e.preventDefault(); run(() => save(form)) }}>
 */
export function useAsyncAction() {
  const [pending, setPending] = useState(false)
  const alive = useRef(true)
  const inFlight = useRef(false)
  useEffect(() => () => { alive.current = false }, [])

  const run = useCallback(async <T,>(fn: () => Promise<T> | T): Promise<T | undefined> => {
    if (inFlight.current) return undefined
    inFlight.current = true
    setPending(true)
    try {
      return await fn()
    } finally {
      inFlight.current = false
      if (alive.current) setPending(false)
    }
  }, [])

  return { run, pending }
}

/**
 * Busy state for one row of a list.
 *
 * `AsyncButton` gives each rendered button its own state, which is what a
 * per-row action wants — but a row sometimes has to show more than the button
 * (a dimmed card, a disabled sibling). This keys the pending flag by record id
 * so the row can read it, and replaces the `downloadingId` / `busyId` pattern
 * that was being rewritten on every list screen.
 */
export function useAsyncKeyed<K extends string | number = string>() {
  const [key, setKey] = useState<K | null>(null)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const run = useCallback(async <T,>(k: K, fn: () => Promise<T> | T): Promise<T | undefined> => {
    setKey(k)
    try {
      return await fn()
    } finally {
      if (alive.current) setKey(null)
    }
  }, [])

  return { run, pendingKey: key, isPending: (k: K) => key === k }
}

/**
 * The same courtesy, for navigation.
 *
 * A control that changes page is a control that can leave someone waiting, and
 * a `<Link>` gives no sign it was pressed — the sidebar entry stays exactly as
 * it was while the next screen is fetched, so on a slow connection the operator
 * clicks it again, or decides the system is broken. This swaps the entry's own
 * icon for a spinner until the new page is ready.
 *
 * Must be rendered INSIDE the `<Link>` it reports on: `useLinkStatus` reads the
 * nearest Link above it in the tree, and returns a permanently idle status if
 * there isn't one.
 *
 * Both icons stay mounted and only their classes change. The obvious version —
 * `pending ? <Loader2/> : <Icon/>` — is what crashed the application: it makes
 * React remove one node and insert another in its place, and the sidebar entry
 * this renders in has a bare text node (the label) immediately after it. React
 * therefore inserts the spinner with `parent.insertBefore(spinner, labelText)`,
 * at the precise moment a navigation is rewriting the tree around it. Any
 * disagreement between React's record of that label node and the one actually
 * in the document — a translation extension swapping text nodes for `<font>`
 * elements is the usual one — makes the call throw
 *
 *     NotFoundError: Failed to execute 'insertBefore' on 'Node'
 *
 * and take the whole page down with it, from a decorative spinner. Nothing is
 * added or removed here, so there is no insertion left to fail: the swap is two
 * class changes on nodes that never move.
 *
 * The spinner is absolutely positioned over the icon rather than replacing it
 * in the layout, so the entry does not reflow when it starts loading — the same
 * reason `AsyncButton` keeps its children in the flow.
 */
export function LinkIcon({ icon: Icon, className }: {
  icon: React.ComponentType<{ className?: string }>
  className?: string
}) {
  const { pending } = useLinkStatus()
  return (
    // The wrapper takes its size from the icon inside it, so `left-0 top-0`
    // lands the spinner exactly on top. `shrink-0` because the wrapper is now
    // the flex child that the caller's own `shrink-0` used to apply to.
    <span className="relative inline-flex shrink-0 items-center justify-center" aria-hidden>
      <Icon className={clsx(className, pending && 'invisible')} />
      <Loader2 className={clsx(
        className,
        'absolute left-0 top-0 animate-spin',
        // `hidden`, not `invisible`: an idle spinner should not be animating.
        !pending && 'hidden',
      )} />
    </span>
  )
}

/**
 * `pending` from the enclosing `<Link>`, for callers that want to style more
 * than the icon. Same placement rule as `LinkIcon`.
 */
export function useNavPending(): boolean {
  return useLinkStatus().pending
}

function isThenable(v: unknown): v is Promise<unknown> {
  return typeof (v as Promise<unknown> | null)?.then === 'function'
}
