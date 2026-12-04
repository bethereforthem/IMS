'use client'

/**
 * Profile control in the global header.
 *
 * Click opens a menu with the signed-in identity, then My Profile, Settings and
 * Sign Out. Identity is repeated inside the menu because the header only has
 * room for initials on narrow screens, and an officer acting on a record needs
 * to be able to confirm which account they are acting as.
 */

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { LogOut, Settings, User, ChevronDown } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '@/hooks/useAuth'
import { AsyncButton } from './AsyncButton'
import { institutionBrand } from '@/lib/branding'

export function ProfileMenu({ className }: { className?: string }) {
  const { user, logout } = useAuth()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // Close on outside click and on Escape. Escape matters more than usual here:
  // the menu contains Sign Out, and a keyboard user must be able to back out of
  // it without tabbing across that button.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!user) return null

  const brand = institutionBrand(user.institution)
  const initials = (user.full_name ?? '')
    .split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?'

  // The menu deliberately stays open until the sign-out returns. Closing it
  // first unmounts the button, so its spinner never renders and the operator
  // gets a menu that vanishes followed by an unexplained pause. If the sign-out
  // fails the menu is still there to try again.
  const handleLogout = async () => {
    await logout()
    setOpen(false)
    router.push('/login')
  }

  return (
    <div ref={ref} className={clsx('relative', className)}>
      <button
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${user.full_name}`}
        className={clsx(
          'flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 transition',
          open ? 'bg-slate-800' : 'hover:bg-slate-800',
        )}
      >
        {/* Initials only. The full name and badge used to be spelled out beside
            this at `sm` and up; in a header that is now carrying two enlarged
            crests, that was the widest element competing for the space. The
            identity has not gone anywhere — it is one click away in the menu
            below, which is where an officer confirms which account they are
            acting as, and `aria-label` still announces the full name. */}
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500 text-sm font-bold text-white">
          {initials}
        </span>
        <ChevronDown className={clsx('h-4 w-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-2xl"
        >
          <div className="border-b border-slate-800 px-4 py-3">
            <p className="truncate text-sm font-semibold text-white">{user.full_name}</p>
            <p className="truncate text-xs text-slate-400">{user.badge_number} · {user.role}</p>
            <p className="mt-1 truncate text-[13px] text-slate-500">{brand.name}</p>
            {user.clearance_level && (
              <span className="mt-2 inline-block rounded bg-slate-800 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wider text-slate-300">
                {user.clearance_level}
              </span>
            )}
          </div>

          <div className="p-1.5">
            <Link
              href="/profile"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <User className="h-4 w-4" />
              My Profile
            </Link>
            <Link
              href="/settings"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <Settings className="h-4 w-4" />
              Settings
            </Link>
          </div>

          <div className="border-t border-slate-800 p-1.5">
            {/* Signing out clears the session server-side before it redirects,
                so there is a real wait here. Without a spinner the menu simply
                sits there and the operator clicks Sign Out again. */}
            <AsyncButton
              role="menuitem"
              onClick={handleLogout}
              busyLabel="Signing out…"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-400 transition hover:bg-red-950/60 hover:text-red-400"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </AsyncButton>
          </div>
        </div>
      )}
    </div>
  )
}
