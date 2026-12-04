'use client'

/**
 * My Profile — the signed-in officer's own identity record.
 *
 * Read-only by design. Badge number, role, institution and clearance are
 * assigned administratively; letting a user edit them here would be a privilege
 * escalation path. Changes go through an administrator, and the page says so
 * rather than showing disabled inputs that imply otherwise.
 */

import { BadgeCheck, Building2, Clock, Fingerprint, Shield, ShieldCheck, User } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { institutionBrand } from '@/lib/branding'
import { LogoMark } from '@/components/shared/LogoMark'

function Field({ icon: Icon, label, value, mono }: {
  icon: typeof User; label: string; value: string; mono?: boolean
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-900 px-4 py-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
      <div className="min-w-0">
        <p className="text-[12px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
        <p className={`truncate text-sm text-white ${mono ? 'font-mono' : 'font-medium'}`}>{value}</p>
      </div>
    </div>
  )
}

export default function ProfilePage() {
  const { user } = useAuth()
  if (!user) return null

  const brand = institutionBrand(user.institution)
  const expiresAt = user.exp ? new Date(user.exp * 1000) : null

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex items-center gap-4">
        <LogoMark
          src={brand.logo}
          alt={`${brand.name} crest`}
          fallback={brand.short}
          className="h-14 w-14"
        />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold text-white">{user.full_name}</h1>
          <p className="truncate text-sm text-slate-400">{brand.name}</p>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-2">
        <Field icon={User}        label="Full name"    value={user.full_name} />
        <Field icon={Fingerprint} label="Badge number" value={user.badge_number} mono />
        <Field icon={BadgeCheck}  label="Role"         value={user.role} />
        <Field icon={Building2}   label="Institution"  value={brand.name} />
        <Field icon={ShieldCheck} label="Clearance"    value={user.clearance_level ?? 'Not set'} />
        <Field
          icon={Clock}
          label="Session expires"
          value={expiresAt ? expiresAt.toLocaleString() : 'Unknown'}
        />
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-start gap-3">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          <div>
            <p className="text-sm font-semibold text-white">These details are administratively assigned</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Your badge number, role, institution and clearance level control what you can see and
              do in this system, so they cannot be changed from your own account. To correct any of
              them, contact your institution&apos;s system administrator. Every change is recorded in
              the audit log.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
