'use client'

import toast from 'react-hot-toast'

// ---------------------------------------------------------------------------
// One way to tell the operator what happened.
//
// Before this, an action might report success with a toast, an inline green
// panel, a status string in component state, or nothing at all — so "did that
// work?" was answered differently on every screen, and on several screens not
// at all. A silent success is the worst of those: the operator cannot tell a
// completed save from a dead button, so they press it again.
//
// Pair with `useConfirm()`. The rule the system now follows is:
//
//     confirm before → act → say what happened
// ---------------------------------------------------------------------------

/** It worked. Say concretely what was written, not "Success". */
export function notifySuccess(message: string): void {
  toast.success(message, { duration: 4000 })
}

/**
 * It failed. Say why.
 *
 * Axios reports "Request failed with status code 403", which tells the operator
 * nothing they can act on — the server almost always sent a real explanation in
 * the body, and this digs it out. `fallback` is used only when there genuinely
 * isn't one.
 */
export function notifyError(error: unknown, fallback = 'Something went wrong'): void {
  toast.error(errorMessage(error, fallback), { duration: 6000 })
}

/** The message text alone, for callers that render it inline instead. */
export function errorMessage(error: unknown, fallback = 'Something went wrong'): string {
  const body = (error as {
    response?: { data?: { error?: string; message?: string; detail?: string } }
  })?.response?.data
  return body?.error
    ?? body?.message
    ?? body?.detail
    ?? (error instanceof Error ? error.message : fallback)
}

/** Neutral acknowledgement — for things that are neither a win nor a failure. */
export function notifyInfo(message: string): void {
  toast(message, { duration: 4000 })
}
