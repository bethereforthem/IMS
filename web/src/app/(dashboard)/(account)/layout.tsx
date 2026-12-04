'use client'

/**
 * Layout for the account pages (/profile, /settings).
 *
 * These are the only routes in the app that belong to every institution at
 * once, so they cannot use an institution's nav. They get their own short nav
 * plus a link back to whichever dashboard the signed-in role owns — the shell,
 * header and sidebar styling are otherwise identical to everywhere else.
 */

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Settings, User } from 'lucide-react'
import { useAuth, dashboardRoute } from '@/hooks/useAuth'
import { DashboardShell, NavItem } from '@/components/shared/DashboardShell'

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!loading && !user) router.replace('/login')
  }, [user, loading, router])

  if (loading || !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-sm text-slate-500">
        Loading…
      </div>
    )
  }

  const nav: NavItem[] = [
    { labelKey: 'nav.backToDashboard', href: dashboardRoute(user.role), icon: ArrowLeft },
    { labelKey: 'nav.myProfile',       href: '/profile',                icon: User },
    { labelKey: 'nav.accountSettings', href: '/settings',               icon: Settings },
  ]

  return (
    <DashboardShell nav={nav}>
      {children}
    </DashboardShell>
  )
}
