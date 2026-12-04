import { NextResponse } from 'next/server'

/**
 * Is the Java backend able to serve a login yet?
 *
 * The browser cannot ask the Spring Boot service directly: only `/api/v1/:path*` is
 * rewritten to it (next.config.js), and `/actuator/health` is not under that prefix.
 * This route probes it server-side so the sign-in screen can tell "the backend is
 * still starting" apart from "your badge was rejected" — the two were indistinguishable
 * from the browser, and the second message was shown for both.
 *
 * `/actuator/health` is permitAll in SecurityConfig and covers the datasource, so an UP
 * here answers the question that actually matters rather than the weaker "is something
 * holding port 8080".
 *
 * Deliberately kept outside `/api/v1`, which the rewrite would hand to the very service
 * this route exists to check on.
 */

const BACKEND = (process.env.IMS_BACKEND_URL || 'http://localhost:8080').replace(/\/$/, '')

// The whole point is a live reading; a cached one would keep reporting a backend that
// has since come up as still down.
export const dynamic = 'force-dynamic'

export async function GET() {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), 3000)

  try {
    const res = await fetch(`${BACKEND}/actuator/health`, {
      signal: ac.signal,
      cache: 'no-store',
    })
    const body = (await res.json().catch(() => null)) as { status?: string } | null
    return NextResponse.json({
      ready: res.ok && body?.status === 'UP',
      status: body?.status ?? null,
      backend: BACKEND,
    })
  } catch {
    // Connection refused while the JVM boots, or the 3s probe timing out, are both
    // just "not ready". They are not failures of this route.
    return NextResponse.json({ ready: false, status: null, backend: BACKEND })
  } finally {
    clearTimeout(timer)
  }
}
