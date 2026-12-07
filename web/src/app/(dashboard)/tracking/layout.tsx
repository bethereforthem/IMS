'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { DashboardShell } from '@/components/shared/DashboardShell'
import { hasPermission, dashboardRouteForRole } from '@/lib/rbac'
import { buildNav } from '@/lib/nav'

// ---------------------------------------------------------------------------
// Live field trackers: shared across institutions like the operations map, so it
// sits outside any one institution's routes. Access is `tracking:read`; which
// trackers the caller sees (their institution's, or all for NISS) is decided by
// the backend.
// ---------------------------------------------------------------------------
export default function TrackingLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const router = useRouter()
  const allowed = !!user && hasPermission(user.role, 'tracking:read')

  useEffect(() => {
    if (loading) return
    if (!user) { router.replace('/login'); return }
    if (!allowed) router.replace(dashboardRouteForRole(user.role))
  }, [user, loading, allowed, router])

  if (loading || !user || !allowed) return null

  return (
    <DashboardShell nav={buildNav({ role: user.role, base: dashboardRouteForRole(user.role) })}>
      {children}
    </DashboardShell>
  )
}
