'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { DashboardShell } from '@/components/shared/DashboardShell'
import { hasPermission, dashboardRouteForRole } from '@/lib/rbac'
import { buildNav } from '@/lib/nav'

// ---------------------------------------------------------------------------
// Operations planning map: a shared workspace, like Crime Mapping.
//
// Not nested under one institution's routes because a joint operation belongs to
// several. The sidebar is the caller's own institution nav, so the furniture
// never moves. Access is by permission (`ops:read`); which operations and which
// objects the caller then sees is decided per record by the backend.
// ---------------------------------------------------------------------------
export default function OperationsLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const router = useRouter()
  const allowed = !!user && hasPermission(user.role, 'ops:read')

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
