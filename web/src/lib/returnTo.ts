// ---------------------------------------------------------------------------
// Where to go after signing in, for a page that sent the user to /login.
//
// Only an operation-plan join link is ever remembered. Anything else is
// refused, so this can never be turned into an open redirect: the value comes
// back out of sessionStorage, which a page could have written to.
// ---------------------------------------------------------------------------

const KEY = 'ims.returnTo'
const ALLOWED = /^\/operations\/join\/[A-Za-z0-9_-]{43}$/

export function rememberReturnTo(path: string): void {
  if (!ALLOWED.test(path)) return
  try { sessionStorage.setItem(KEY, path) } catch { /* storage blocked: the user re-opens the link */ }
}

/** The remembered path, if it is still an allowed one. Left in place until cleared. */
export function peekReturnTo(): string | null {
  try {
    const v = sessionStorage.getItem(KEY)
    return v && ALLOWED.test(v) ? v : null
  } catch {
    return null
  }
}

export function clearReturnTo(): void {
  try { sessionStorage.removeItem(KEY) } catch { /* nothing to clear */ }
}
