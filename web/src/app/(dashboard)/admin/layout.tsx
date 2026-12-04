'use client'
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { DashboardShell, NavItem } from '@/components/shared/DashboardShell'
import { adminPortalApi } from '@/lib/api'
import { LayoutDashboard, Users, Users2, ShieldAlert, BarChart3, Settings, ScrollText, FileText, Activity, RadioTower, DatabaseBackup, KeyRound } from 'lucide-react'

const nav: NavItem[] = [
  // "Dashboard", not "Overview" — every other institution's first entry is called
  // Dashboard, and the administrator's landing page is the same kind of thing.
  { labelKey: 'nav.dashboard',       href: '/admin',            icon: LayoutDashboard },
  { labelKey: 'nav.systemHealth',    href: '/admin/health',     icon: Activity },
  { labelKey: 'nav.liveActivity',    href: '/admin/activity',   icon: RadioTower },
  { labelKey: 'nav.userManagement',  href: '/admin/users',      icon: Users },
  // Directly under User Management: it is the same subject — who holds an account,
  // and who may hand one out.
  { labelKey: 'nav.accountDelegation', href: '/admin/delegation', icon: Users2 },
  // Beside the two account screens because it is the same subject seen from the
  // other end: people who cannot get in. It is also the only queue in this nav
  // where somebody is waiting on the administrator rather than the reverse,
  // which is why the pending count is surfaced in the header below.
  { labelKey: 'nav.accessRequests',  href: '/admin/access-requests', icon: KeyRound },
  { labelKey: 'nav.securityIds',   href: '/admin/security',   icon: ShieldAlert },
  { labelKey: 'nav.analytics',        href: '/admin/analytics',  icon: BarChart3 },
  { labelKey: 'nav.systemControls',  href: '/admin/controls',   icon: Settings },
  { labelKey: 'nav.auditLog',        href: '/admin/audit',      icon: ScrollText },
  { labelKey: 'nav.backupRecovery',  href: '/admin/backup',     icon: DatabaseBackup },
  { labelKey: 'nav.policies',         href: '/admin/policies',   icon: FileText },
]

/**
 * How often the outstanding-request count is refreshed.
 *
 * Matches NotificationBell's poll. A locked-out officer is already waiting on a
 * phone call, so a minute's latency on the badge costs nothing — and this runs on
 * every admin screen, so anything tighter is a request per second per open tab for
 * a number that changes a few times a day.
 */
const POLL_MS = 60_000

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const router = useRouter()

  /**
   * Outstanding access requests, shown as the header badge.
   *
   * `null` is "not known", and it renders as no badge at all — never as zero.
   * Zero is a claim that nobody is locked out, and a failed poll must not be
   * allowed to make that claim: an administrator who sees a confident 0 stops
   * looking, and the officer waiting on them is the person who pays for it.
   */
  const [pending, setPending] = useState<number | null>(null)

  useEffect(() => {
    if (!loading && (!user || user.role !== 'SYSTEM_ADMIN')) {
      router.replace('/login')
    }
  }, [user, loading, router])

  const poll = useCallback(async () => {
    try {
      const r = await adminPortalApi.listPasswordResetRequests(false)
      setPending(r.data.pending ?? 0)
    } catch {
      setPending(null)
    }
  }, [])

  useEffect(() => {
    if (!user || user.role !== 'SYSTEM_ADMIN') return
    void poll()
    const id = setInterval(() => { void poll() }, POLL_MS)
    return () => clearInterval(id)
  }, [user, poll])

  if (loading || !user) return null

  return (
    <DashboardShell
      nav={nav}
      // Never `critical`: somebody being locked out is urgent for them and
      // routine for the estate, and spending the red state on it would dull the
      // one colour that has to still mean "intrusion" when it next appears.
      badge={pending ? {
        count: pending,
        critical: false,
        labelKey: 'accessRequests.pendingCount',
        href: '/admin/access-requests',
      } : undefined}
    >
      {children}
    </DashboardShell>
  )
}
