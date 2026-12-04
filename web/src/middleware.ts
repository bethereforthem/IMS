import { NextRequest, NextResponse } from 'next/server'

/**
 * Carries the caller's IP address across the rewrite into the Java backend.
 *
 * Next.js resolves the client address and exposes it here as `x-forwarded-for`, but the
 * `/api/v1/:path*` rewrite in next.config.js proxies the *browser's original* headers to
 * :8080 — not the ones Next derived. So unless the browser happened to send the header
 * itself, the backend only ever saw the address of the Next.js process, and every row in
 * the audit log recorded loopback instead of the officer who caused it.
 *
 * Handing the headers back explicitly is what makes them survive the hop; without this
 * call the derived `x-forwarded-for` is computed and then discarded.
 *
 * Trust note: the backend decides whether to believe this, via
 * `ims.security.trusted-proxies`. It has to, because a directly-exposed Next.js server
 * cannot tell a header it derived from one the client invented — Next replaces its own
 * value with the client's when both exist. In production this app must therefore sit
 * behind a reverse proxy that overwrites X-Forwarded-For, that being the only layer
 * which can see the real socket.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers)

  // The browser's own Origin must not cross into the backend.
  //
  // A same-origin POST to this proxy always carries `Origin: <this app>`, and the
  // rewrite forwards headers as they arrive — so :8080 saw a browser Origin and
  // answered with Spring's `403 Invalid CORS request` before a controller ran.
  // Every sign-in therefore failed as "invalid credentials", while the same call
  // from curl (no Origin) succeeded, which is what made it look like a password bug.
  //
  // CORS here is scoped to the mobile clients only (see IMS_CORS_ORIGINS in
  // backend/.env); the web tier is same-origin *by proxy*, i.e. server-to-server
  // once it leaves this process. Dropping the header restores that meaning instead
  // of widening the allowlist to whatever port the dev server happens to use.
  headers.delete('origin')

  return NextResponse.next({ request: { headers } })
}

export const config = {
  // Only the proxied API surface needs this; pages and static assets are untouched.
  matcher: '/api/v1/:path*',
}
