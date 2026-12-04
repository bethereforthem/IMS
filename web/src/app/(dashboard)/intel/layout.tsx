'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { DashboardShell } from '@/components/shared/DashboardShell'
import { hasPermission, dashboardRouteForRole } from '@/lib/rbac'
import { buildNav } from '@/lib/nav'

// ---------------------------------------------------------------------------
// Crime mapping — the shared intelligence workspace.
//
// The workspace is deliberately NOT nested under one institution's route tree:
// it is the shared intelligence layer, reachable from every institution while
// each keeps its own dashboard, permissions and data ownership untouched.
//
// It does NOT get a sidebar of its own. It used to, and clicking "Crime Mapping"
// swapped the whole sidebar for a three-item one — so an officer arrived
// somewhere that looked like a different application and had to find their way
// back through a "Return to dashboard" link. The nav here is the caller's own
// institution nav, built by the same `buildNav` every other screen uses, so the
// furniture never moves and "Crime Mapping" simply shows as the active entry.
//
// Access is by permission, not institution: a role either holds
// `intelligence:search` or it does not. What the workspace then shows is
// filtered per record by the caller's clearance and institution scope.
// ---------------------------------------------------------------------------

export default function IntelLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const router = useRouter()

  const allowed = !!user && hasPermission(user.role, 'intelligence:search')

  useEffect(() => {
    if (loading) return
    if (!user) { router.replace('/login'); return }
    // Roles without the permission are returned to their own dashboard rather
    // than the login page — they are authenticated, just not cleared for this.
    if (!allowed) router.replace(dashboardRouteForRole(user.role))
  }, [user, loading, allowed, router])

  if (loading || !user || !allowed) return null

  // The caller's own institution route prefix — `/rib`, `/niss`, `/interpol`…
  // `dashboardRouteForRole` is the single source for it.
  const base = dashboardRouteForRole(user.role)

  return (
    <DashboardShell
      nav={buildNav({ role: user.role, base })}
    >
      {children}
    </DashboardShell>
  )
}
