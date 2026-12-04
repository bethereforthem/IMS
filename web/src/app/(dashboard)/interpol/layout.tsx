'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { DashboardShell } from '@/components/shared/DashboardShell'
import { buildNav } from '@/lib/nav'

// The INTERPOL liaison desk. Same shell, same nav builder and same palette as
// every other institution — what differs is the intake, which is driven by a
// travel document rather than a Rwandan National ID.
const ALLOWED_ROLES = ['INTERPOL_OFFICER']

export default function InterpolLayout({ children }: { children: React.ReactNode }) {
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
      nav={buildNav({ role: user.role, base: '/interpol' })}
    >
      {children}
    </DashboardShell>
  )
}
