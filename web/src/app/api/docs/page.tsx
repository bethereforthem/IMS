import type { Metadata } from 'next'
import { ShieldAlert } from 'lucide-react'
import spec from '@/generated/openapi.json'
import SwaggerViewer from './SwaggerViewer'
import { ThemeToggle } from '@/components/shared/ThemeToggle'

/**
 * GET /api/docs — the standalone API reference.
 *
 * Deliberately outside the (dashboard) route group: no sign-in, no institution
 * shell, no role check. A developer or tester opens this URL and reads the API.
 *
 * The spec is imported at build time and passed straight to the viewer, so this
 * page makes no network call and cannot fail on a spec fetch. Re-run
 * `npm run docs` after changing a route to refresh it.
 *
 * Note that "Try it out" still calls the real API, which is authenticated —
 * paste an access token into **Authorize** to exercise an endpoint.
 */
export const metadata: Metadata = {
  // The root layout's template appends "· Sentinel", so naming the system here
  // too rendered "Sentinel API Reference · Sentinel".
  title: 'API Reference',
  description: 'REST API reference for the Sentinel — National Intelligence Platform.',
}

export default function ApiDocsPage() {
  return (
    <div className="min-h-screen bg-slate-950">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">Sentinel API Reference</h1>
            <p className="text-xs text-slate-500">
              Sentinel — National Intelligence Platform · v{spec.info.version} · generated from the route handlers
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              RESTRICTED
            </span>
            <ThemeToggle variant="compact" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 rounded border border-slate-700 bg-slate-900 px-4 py-3 text-xs leading-relaxed text-slate-400">
          <p className="mb-1 font-semibold text-slate-300">Testing an endpoint</p>
          <p>
            Reading the docs needs no account. To call an endpoint, get a token from{' '}
            <code className="rounded bg-slate-800 px-1 py-0.5 text-slate-300">POST /auth/login</code>{' '}
            using your badge number and password, then press{' '}
            <strong className="text-slate-300">Authorize</strong> and paste the{' '}
            <code className="rounded bg-slate-800 px-1 py-0.5 text-slate-300">access_token</code>.
          </p>
          <p className="mt-1.5">
            Requests go to the live API — the same permission, clearance and audit rules apply,
            and write operations really do change data.
          </p>
        </div>

        <div className="ims-swagger rounded-lg bg-[#ffffff] p-2">
          <SwaggerViewer spec={spec} />
        </div>
      </main>
    </div>
  )
}
