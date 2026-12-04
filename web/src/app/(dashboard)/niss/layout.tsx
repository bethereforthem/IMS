'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { DashboardShell } from '@/components/shared/DashboardShell'
import { buildNav } from '@/lib/nav'

// The nav is built by lib/nav.ts for every institution, so this layout only has
// to say who may be here and what the sidebar is called. See that file for why
// the entries are identical across services.
const ALLOWED_ROLES = ['NISS_DIRECTOR', 'NISS_OFFICER', 'SIEM_ANALYST', 'SYSTEM_ADMIN']

export default function NISSLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!loading && (!user || !ALLOWED_ROLES.includes(user.role))) {
      router.replace('/login')
    }
  }, [user, loading, router])

  if (loading || !user) return null

  return (
    <DashboardShell
      nav={buildNav({ role: user.role, base: '/niss' })}
    >
      {children}
    </DashboardShell>
  )
}
