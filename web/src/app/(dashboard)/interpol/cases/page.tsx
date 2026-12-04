'use client'

import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { casesApi } from '@/lib/api'
import { hasPermission } from '@/lib/rbac'
import { CaseDetailModal } from '@/components/shared/CaseDetailModal'
import { AddCaseModal } from '@/components/shared/AddCaseModal'
import { formatDistanceToNow } from 'date-fns'
import {
  Briefcase, Search, Scale, CheckCircle, Clock, FolderOpen, ExternalLink, ShieldAlert,
} from 'lucide-react'
import clsx from 'clsx'
import type { Case, ClearanceLevel } from '@/types'
import { Tooltip } from '@/components/shared/Tooltip'
import { CASE_STATUS, CLASSIFICATION, useGlossary } from '@/lib/glossary'

type CaseStatus = 'ALL' | 'OPEN' | 'UNDER_INVESTIGATION' | 'PROSECUTION' | 'CLOSED' | 'COLD'
type ClassFilter = ClearanceLevel | 'ALL' | 'UNCLASSIFIED'

const STATUS_FILTERS: CaseStatus[] = ['ALL', 'OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION', 'CLOSED', 'COLD']
const CLASS_FILTERS: (ClassFilter)[] = ['ALL', 'TOP_SECRET', 'SECRET', 'CONFIDENTIAL', 'UNCLASSIFIED']

const statusBadge: Record<string, string> = {
  OPEN: 'bg-blue-500/20 text-blue-400',
  UNDER_INVESTIGATION: 'bg-amber-500/20 text-amber-400',
  PROSECUTION: 'bg-orange-500/20 text-orange-400',
  CLOSED: 'bg-green-500/20 text-green-400',
  COLD: 'bg-slate-500/20 text-slate-400',
}

const statusIcon: Record<string, React.ElementType> = {
  OPEN: FolderOpen,
  UNDER_INVESTIGATION: Search,
  PROSECUTION: Scale,
  CLOSED: CheckCircle,
}

const classBadge: Record<string, string> = {
  TOP_SECRET: 'bg-red-500/10 text-red-400 border border-red-500/20',
  SECRET: 'bg-amber-500/10 text-amber-400 border border-amber-500/20',
  CONFIDENTIAL: 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/20',
  UNCLASSIFIED: 'bg-green-500/10 text-green-400 border border-green-500/20',
}

/**
 * A national-security case is a NISS-led case held at TOP_SECRET (mandate 2e).
 *
 * Defined by those two existing fields rather than a new column or enum value:
 * the pair already carries the meaning, and inventing a third way to say
 * "classified NISS case" would give the compartment two definitions that could
 * disagree.
 */
function isNationalSecurity(c: Case): boolean {
  return c.lead_institution === 'NISS' && c.classification === 'TOP_SECRET'
}

export default function NISSCasesPage() {
  const describe = useGlossary()
  const { user } = useAuth()
  const [classFilter, setClassFilter] = useState<ClassFilter>('ALL')
  const [statusFilter, setStatusFilter] = useState<CaseStatus>('ALL')
  const [nationalSecurityOnly, setNationalSecurityOnly] = useState(false)
  const [cases, setCases] = useState<Case[]>([])
  const [openCaseId, setOpenCaseId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(() => {
    casesApi.list({ limit: 100 }).then((r) => {
      if (Array.isArray(r.data?.cases)) setCases(r.data.cases)
    }).catch(() => {})
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = cases.filter((c) => {
    if (nationalSecurityOnly && !isNationalSecurity(c)) return false
    if (classFilter !== 'ALL' && c.classification !== classFilter) return false
    if (statusFilter !== 'ALL' && c.status !== statusFilter) return false
    return true
  })

  const nationalSecurityCount = cases.filter(isNationalSecurity).length
  // Only counts what this list already contains, so it cannot disclose a case the
  // server withheld — the list is clearance-filtered in SQL before it arrives.
  const canOpenNationalSecurity = !!user && hasPermission(user.role, 'cases:write')
    && user.clearance_level === 'TOP_SECRET'

  const underInvestigation = cases.filter((c) => c.status === 'UNDER_INVESTIGATION').length
  const pendingProsecution = cases.filter((c) => c.status === 'PROSECUTION').length
  const closed = cases.filter((c) => c.status === 'CLOSED').length

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">CASES OVERVIEW</h1>
          <p className="text-sm text-slate-400 mt-0.5">{user?.full_name} · {user?.clearance_level} clearance</p>
        </div>
        <div className="flex items-center gap-2">
          {canOpenNationalSecurity && (
            <button
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-red-900/60 hover:bg-red-900
                         border border-red-800 px-3 py-2 text-sm font-medium text-red-100"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden />
              Open National Security Case
            </button>
          )}
          <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-800 px-3 py-1.5 rounded-lg">
            <div className="h-1.5 w-1.5 rounded-full bg-niss animate-pulse" />
            NISS — National Intelligence
          </div>
        </div>
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Cases', value: cases.length, icon: Briefcase, cls: 'text-slate-300' },
          { label: 'Under Investigation', value: underInvestigation, icon: Search, cls: 'text-amber-400' },
          { label: 'Pending Prosecution', value: pendingProsecution, icon: Scale, cls: 'text-blue-400' },
          { label: 'Closed', value: closed, icon: CheckCircle, cls: 'text-slate-400' },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-center gap-2 mb-2">
              <s.icon className={clsx('h-4 w-4', s.cls)} />
              <span className="text-xs text-slate-500">{s.label}</span>
            </div>
            <p className={clsx('text-2xl font-bold', s.cls)}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="space-y-2">
        {/* The national-security compartment (mandate 2e): NISS-led, TOP_SECRET.
            Everything below it is already clearance-filtered server-side, so this
            narrows what is shown rather than reaching for anything new. */}
        <button
          onClick={() => setNationalSecurityOnly(v => !v)}
          aria-pressed={nationalSecurityOnly}
          className={clsx(
            'inline-flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-lg font-medium transition-colors',
            nationalSecurityOnly
              ? 'bg-red-900/70 text-red-100 border border-red-700'
              : 'bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-700',
          )}
        >
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
          National Security only
          <span className="text-[12px] opacity-70">({nationalSecurityCount})</span>
        </button>

        <div className="flex flex-wrap gap-1.5">
          {CLASS_FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setClassFilter(f)}
              className={clsx(
                'text-xs px-2.5 py-1 rounded-lg font-medium transition-colors',
                classFilter === f ? 'bg-niss text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              )}
            >
              {f.replace('_', ' ')}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setStatusFilter(f)}
              className={clsx(
                'text-xs px-2.5 py-1 rounded-lg font-medium transition-colors',
                statusFilter === f ? 'bg-niss text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              )}
            >
              {f.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-800 text-left">
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider">Reference</th>
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider">Title</th>
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider">Status</th>
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider">Classification</th>
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider">Lead</th>
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider">Opened</th>
                <th className="px-4 py-3 text-[13px] font-semibold text-slate-500 uppercase tracking-wider" />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-600">
                    No cases match the current filters.
                  </td>
                </tr>
              )}
              {filtered.map((c) => {
                const SIcon = statusIcon[c.status] ?? Clock
                return (
                  <tr key={c.id} className="border-b border-slate-800/50 text-xs hover:bg-slate-800/20">
                    <td className="px-4 py-3">
                      <span className="font-mono text-niss">{c.case_reference}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-200 font-medium max-w-[220px]">{c.title}</td>
                    <td className="px-4 py-3">
                      <Tooltip content={describe(CASE_STATUS, c.status)}>
                        <span className={clsx('inline-flex items-center gap-1.5 text-[12px] font-bold uppercase px-1.5 py-0.5 rounded cursor-help', statusBadge[c.status])}>
                          <SIcon className="h-2.5 w-2.5" />
                          {c.status.replace(/_/g, ' ')}
                        </span>
                      </Tooltip>
                    </td>
                    <td className="px-4 py-3">
                      <Tooltip content={describe(CLASSIFICATION, c.classification)}>
                        <span className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded cursor-help', classBadge[c.classification])}>
                          {c.classification.replace('_', ' ')}
                        </span>
                      </Tooltip>
                    </td>
                    <td className="px-4 py-3">
                      <span className="bg-slate-800 text-slate-300 text-[12px] px-2 py-0.5 rounded-full">
                        {c.lead_institution}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => setOpenCaseId(c.id)}
                        className="flex items-center gap-1 text-[12px] font-semibold text-niss border border-niss/30 rounded px-2 py-0.5 hover:bg-niss/10 transition-colors"
                      >
                        <ExternalLink className="h-3 w-3" />
                        View
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Case detail modal */}
      {creating && (
        <AddCaseModal
          title="Open National Security Case"
          defaults={{
            clearance_level: 'TOP_SECRET',
            lead_institution: 'NISS',
            status: 'UNDER_INVESTIGATION',
          }}
          onClose={() => setCreating(false)}
          onSuccess={() => { setCreating(false); load() }}
        />
      )}

      {openCaseId && (
        <CaseDetailModal caseId={openCaseId} onClose={() => setOpenCaseId(null)} />
      )}
    </div>
  )
}
