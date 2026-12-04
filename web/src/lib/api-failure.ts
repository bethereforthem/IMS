/**
 * Why a request failed, at the only granularity that changes what we tell the operator.
 *
 * The distinction that matters is `unreachable` vs `rejected`. Every `/api/v1` call is
 * rewritten to the Spring Boot service (see next.config.js), so while that service is
 * down — or still inside its ~90s startup — no credential is ever assessed. Reporting
 * that as a rejection is what made a correct badge look wrong every morning: the login
 * screen's fallback message said "invalid credentials" for it.
 *
 * `unreachable` means the request never reached the backend, so nothing about the
 * credentials was examined. `rejected` means the backend answered for itself.
 *
 * Kept free of imports so `scripts/verify-login-failure.js` can exercise this exact
 * function rather than a copy of it — a re-implemented check is how the 502 assumption
 * below would have passed while the product stayed broken.
 */
export type FailureKind = 'unreachable' | 'timeout' | 'offline' | 'rejected'

export function classifyFailure(e: unknown): FailureKind {
  const err = e as { response?: { status?: number; data?: unknown }; code?: string }
  const res = err?.response

  // Nothing came back at all.
  if (!res) {
    if (err?.code === 'ECONNABORTED' || err?.code === 'ETIMEDOUT') return 'timeout'
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline'
    return 'unreachable'
  }

  // A 4xx is a verdict — the request was understood and refused. Only a live backend
  // produces one here, because a rewrite whose upstream is not listening fails as 5xx.
  const status = res.status ?? 0
  if (status >= 400 && status < 500) return 'rejected'

  // 5xx is the ambiguous case, and the status code alone cannot resolve it. Measured
  // against a stopped backend on 2026-09-03: Next answers a rewrite to a dead upstream
  // with **500 and the plain-text body "Internal Server Error"** — not the 502 one would
  // expect. Classifying by status would therefore have called a down backend a rejection
  // and gone on showing "invalid credentials", which is the whole bug.
  //
  // The body settles it. Every error the Java service emits is `{"error": "...", ...}`
  // JSON, so an object carrying a string `error` means the backend spoke for itself.
  const data = res.data as { error?: unknown } | string | null | undefined
  const spoke = typeof data === 'object' && data !== null && typeof data.error === 'string'
  return spoke ? 'rejected' : 'unreachable'
}
