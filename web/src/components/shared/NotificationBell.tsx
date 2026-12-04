'use client'

/**
 * Unread-alert indicator for the global header.
 *
 * Reads the same `is_read=false` alert feed the dashboards use, and links to the
 * caller's own institution alerts page — there is no shared /alerts route, each
 * institution owns its own.
 *
 * A failed poll renders as "no badge", never as zero. Zero is a claim that
 * nothing needs attention; on a security system that claim must not be made by
 * a request that failed.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Bell } from 'lucide-react'
import clsx from 'clsx'
import { alertsApi } from '@/lib/api'

const POLL_MS = 60_000

// The alerts endpoint returns rows, not a count, so the badge is capped by
// whatever we ask for. Fetching exactly this many back means there are at least
// this many — the badge then shows "99+" rather than asserting a precise number
// that is really just our own page size. (It first shipped at 50 and displayed a
// confident "50" against a register holding 122 unread alerts.)
const FETCH_LIMIT = 100
const DISPLAY_CAP = 99

interface Props {
  /** Institution alerts route, e.g. "/rib/alerts". */
  href: string
  className?: string
}

export function NotificationBell({ href, className }: Props) {
  const [count, setCount] = useState<number | null>(null)
  const [critical, setCritical] = useState(false)

  const [atLeast, setAtLeast] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await alertsApi.list({ is_read: false, limit: FETCH_LIMIT })
      const alerts = res.data?.alerts ?? []
      setCount(alerts.length)
      setAtLeast(alerts.length >= FETCH_LIMIT)
      setCritical(alerts.some(a => a.severity === 'CRITICAL'))
    } catch {
      // Unknown, not zero.
      setCount(null)
    }
  }, [])

  useEffect(() => {
    load()
    const id = setInterval(load, POLL_MS)
    return () => clearInterval(id)
  }, [load])

  const label = count === null
    ? 'Alerts (unread count unavailable)'
    : atLeast
      ? `At least ${count} unread alerts`
      : `${count} unread alert${count === 1 ? '' : 's'}`

  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={clsx(
        'relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white',
        className,
      )}
    >
      <Bell className="h-5 w-5" />
      {count !== null && count > 0 && (
        <span
          className={clsx(
            'absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[12px] font-bold text-white',
            critical ? 'bg-red-500' : 'bg-amber-500',
          )}
        >
          {count > DISPLAY_CAP || atLeast ? `${DISPLAY_CAP}+` : count}
        </span>
      )}
    </Link>
  )
}
