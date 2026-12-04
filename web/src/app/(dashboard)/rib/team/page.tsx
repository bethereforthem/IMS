'use client'
import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { teamApi, apiErrorMessage, type TeamMember } from '@/lib/api'
import { StatCard } from '@/components/shared/StatCard'
import {
  BarChart,
  Bar,
  ResponsiveContainer,
} from 'recharts'
import {
  ChartGrid,
  ChartTooltip,
  ChartXAxis,
  ChartYAxis,
} from '@/components/charts/ChartPrimitives'
import { formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { Users, Shield, Briefcase, Activity, Search, AlertTriangle, RefreshCw } from 'lucide-react'
import { Tooltip } from '@/components/shared/Tooltip'

type MemberStatus = 'ON_DUTY' | 'OFF_DUTY'
type StatusFilter = MemberStatus | 'ALL'

// A member is considered on duty if they logged in within the last 24 hours
const ON_DUTY_WINDOW_MS = 24 * 60 * 60 * 1000

function dutyStatus(m: TeamMember): MemberStatus {
  if (!m.last_login_at) return 'OFF_DUTY'
  return Date.now() - new Date(m.last_login_at).getTime() < ON_DUTY_WINDOW_MS
    ? 'ON_DUTY'
    : 'OFF_DUTY'
}

function initials(name: string) {
  return name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase()
}

function shortFirstName(name: string) {
  const parts = name.split(' ')
  return parts.length > 1 ? parts[parts.length - 1] : parts[0]
}

const STATUS_FILTERS: StatusFilter[] = ['ALL', 'ON_DUTY', 'OFF_DUTY']

type RoleFilter = 'ALL' | 'RIB_INVESTIGATOR' | 'RIB_ANALYST'
type SortField = 'badge' | 'name' | 'cases' | 'activity'
const SORTS: { field: SortField; label: string }[] = [
  { field: 'badge',    label: 'Badge' },
  { field: 'name',     label: 'Name' },
  { field: 'cases',    label: 'Caseload' },
  { field: 'activity', label: 'Last active' },
]

const ROLE_BADGE: Record<string, string> = {
  RIB_INVESTIGATOR: 'text-teal-400 bg-teal-950 border border-teal-900/40',
  RIB_ANALYST:      'text-purple-400 bg-purple-950 border border-purple-900/40',
}

const ROLE_LABEL: Record<string, string> = {
  RIB_INVESTIGATOR: 'Investigator',
  RIB_ANALYST:      'Analyst',
}

function MemberCard({ m }: { m: TeamMember }) {
  const status = dutyStatus(m)
  return (
    <Tooltip content="One officer in your unit. It shows their role, whether the system has seen them on duty recently, and how many open cases they are carrying.">
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 flex gap-4 hover:border-rib/20 transition-colors">
        {/* Avatar */}
        <div className="shrink-0 h-11 w-11 rounded-full bg-rib/20 text-rib flex items-center justify-center font-bold text-sm">
          {initials(m.full_name)}
        </div>

        {/* Info */}
        <div className="flex-1 min-w-0 space-y-2">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold text-slate-100 truncate">{m.full_name}</p>
              <div className={clsx(
                'h-2 w-2 rounded-full shrink-0',
                status === 'ON_DUTY' ? 'bg-green-500' : 'bg-slate-600'
              )} title={status.replace('_', ' ')} />
            </div>
            <p className="text-[13px] text-slate-500 font-mono">{m.badge_number}</p>
          </div>

          <div className="flex flex-wrap gap-1.5 items-center">
            <span className={clsx(
              'text-[12px] font-bold uppercase px-1.5 py-0.5 rounded',
              ROLE_BADGE[m.role] ?? 'text-slate-400 bg-slate-800 border border-slate-700'
            )}>
              {ROLE_LABEL[m.role] ?? m.role.replace(/_/g, ' ')}
            </span>
            <span className="text-[12px] text-slate-500 bg-slate-800 px-1.5 py-0.5 rounded">
              {m.institution} Intel Unit
            </span>
          </div>

          <div className="flex items-center gap-3 text-[13px] text-slate-500">
            <span>
              Active Cases:{' '}
              <span className={clsx(
                'font-bold ml-0.5',
                m.active_cases > 0 ? 'text-amber-400' : 'text-slate-500'
              )}>
                {m.active_cases}
              </span>
            </span>
            <span className="text-slate-600">·</span>
            <span>Clearance: <span className="text-amber-400 font-semibold">{m.clearance_level}</span></span>
          </div>

          <div className="flex items-center justify-between text-[12px] text-slate-600">
            <span className={clsx(
              'font-semibold',
              status === 'ON_DUTY' ? 'text-green-500' : 'text-slate-500'
            )}>
              {status.replace('_', ' ')}
            </span>
            <span>
              {m.last_login_at
                ? `Last active ${formatDistanceToNow(new Date(m.last_login_at), { addSuffix: true })}`
                : 'Never logged in'}
            </span>
          </div>
        </div>
      </div>
    </Tooltip>
  )
}

export default function RIBTeamPage() {
  const { user } = useAuth()
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortField>('badge')
  const [order, setOrder] = useState<'asc' | 'desc'>('asc')
  const [team, setTeam] = useState<TeamMember[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    teamApi.list()
      .then(r => setTeam(r.data?.members ?? []))
      // A failed roster fetch used to be logged to the console and rendered as
      // "No team members match the selected filter".
      .catch(err => {
        setError(apiErrorMessage(err, 'Could not load the team roster.'))
        setTeam([])
      })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  // The roster is a single institution-scoped request, so filtering, search and
  // sort stay in the browser — there is no second page to miss.
  const q = search.trim().toLowerCase()
  const filtered = team
    .filter(m => statusFilter === 'ALL' || dutyStatus(m) === statusFilter)
    .filter(m => roleFilter === 'ALL' || m.role === roleFilter)
    .filter(m => !q ||
      m.full_name.toLowerCase().includes(q) ||
      m.badge_number.toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q))
    .sort((a, b) => {
      const dir = order === 'asc' ? 1 : -1
      switch (sort) {
        case 'name':     return dir * a.full_name.localeCompare(b.full_name)
        case 'cases':    return dir * (a.active_cases - b.active_cases)
        case 'activity': return dir * (
          new Date(a.last_login_at ?? 0).getTime() - new Date(b.last_login_at ?? 0).getTime())
        default:         return dir * a.badge_number.localeCompare(b.badge_number)
      }
    })

  const totalOfficers       = team.length
  const onDutyCount         = team.filter(m => dutyStatus(m) === 'ON_DUTY').length
  const activeInvestigators = team.filter(m => m.role === 'RIB_INVESTIGATOR' && dutyStatus(m) === 'ON_DUTY').length
  const totalActiveCases    = team.reduce((sum, m) => sum + m.active_cases, 0)

  const chartData = filtered.map(m => ({
    name: shortFirstName(m.full_name),
    cases: m.active_cases,
  }))

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">RIB Team</h1>
          <p className="text-sm text-slate-400 mt-0.5">{user?.full_name} · {user?.role?.replace('_', ' ')}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-400 hover:text-white hover:border-slate-500 transition disabled:opacity-50"
          >
            <RefreshCw className={clsx('h-3.5 w-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
          <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-800 px-3 py-1.5 rounded-lg">
            <div className="h-1.5 w-1.5 rounded-full bg-rib animate-pulse" />
            RIB Intel Unit
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-3 rounded-lg border border-red-700/60 bg-red-950/30 px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
          <button onClick={load} className="ml-auto text-xs underline hover:text-red-100">Retry</button>
        </div>
      )}

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Officers" value={totalOfficers} icon={Users} sub="Intelligence unit"
          description="Everyone with an account in this unit, on duty or not. It is the size of the team, not who is available right now." />
        <StatCard label="On Duty" value={onDutyCount} icon={Shield} sub="Active in last 24h"
          description="Officers who have used the system in the last twenty-four hours. It is inferred from activity, not from a duty roster — someone working without the system will not appear here." />
        <StatCard label="Active Investigators" value={activeInvestigators} icon={Briefcase} sub="On-duty investigators"
          description="Of the officers on duty, those who can lead a case. Support and analyst roles are excluded, so this is who you can hand a new file to." />
        <StatCard label="Active Cases" value={totalActiveCases} icon={Activity} variant="warn" sub="Across all officers"
          description="Open cases across the whole unit added together. Divide it by the investigators beside it to see how heavily the team is loaded." />
      </div>

      {/* Search + sort */}
      <div className="flex gap-3 flex-wrap items-center">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name, badge or role..."
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-lg text-slate-200 placeholder-slate-500 focus:outline-none focus:border-rib/50"
          />
        </div>
        <div className="flex gap-1 items-center flex-wrap">
          <span className="text-xs text-slate-500 px-1">Sort:</span>
          {SORTS.map(sf => (
            <button
              key={sf.field}
              onClick={() => {
                if (sort === sf.field) setOrder(o => (o === 'asc' ? 'desc' : 'asc'))
                else { setSort(sf.field); setOrder('asc') }
              }}
              className={clsx(
                'px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors',
                sort === sf.field ? 'bg-rib text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700'
              )}
            >
              {sf.label}{sort === sf.field ? (order === 'asc' ? ' ↑' : ' ↓') : ''}
            </button>
          ))}
        </div>
      </div>

      {/* Role filter */}
      <div className="flex items-center gap-2 flex-wrap">
        {(['ALL', 'RIB_INVESTIGATOR', 'RIB_ANALYST'] as RoleFilter[]).map(r => (
          <button
            key={r}
            onClick={() => setRoleFilter(r)}
            className={clsx(
              'text-[13px] font-semibold uppercase px-3 py-1 rounded-full border transition-colors',
              roleFilter === r
                ? 'bg-rib border-rib text-white'
                : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
            )}
          >
            {r === 'ALL' ? 'All Roles' : (ROLE_LABEL[r] ?? r)}
          </button>
        ))}
      </div>

      {/* Duty filter */}
      <div className="flex items-center gap-2 flex-wrap">
        {STATUS_FILTERS.map(s => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={clsx(
              'text-[13px] font-semibold uppercase px-3 py-1 rounded-full border transition-colors',
              statusFilter === s
                ? 'bg-rib border-rib text-white'
                : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
            )}
          >
            {s.replace('_', ' ')}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-500 bg-slate-800 px-2.5 py-1 rounded-full">
          {loading ? 'Loading...' : `${filtered.length} of ${team.length} on roster`}
        </span>
      </div>

      {/* Member grid */}
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-xl border border-slate-800 bg-slate-900 p-5 h-36 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {filtered.map(m => <MemberCard key={m.id} m={m} />)}
          {filtered.length === 0 && !error && (
            <div className="sm:col-span-2 rounded-xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-500 text-sm">
              <Users className="h-8 w-8 mx-auto mb-2 opacity-30" />
              {team.length === 0
                ? 'No active officers found for this unit.'
                : 'No team members match the selected filters.'}
            </div>
          )}
        </div>
      )}

      {/* Workload chart */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="mb-4 text-sm font-semibold text-slate-200">Team Workload — Active Cases</h2>
        {chartData.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">No team data available</p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={chartData} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
              <ChartGrid strokeDasharray="3 3" />
              <ChartXAxis dataKey="name" tick={{ fontSize: 13 }} />
              <ChartYAxis tick={{ fontSize: 13 }} allowDecimals={false} />
              <ChartTooltip
                cursor={{ fill: 'rgba(15,118,110,0.08)' }}
              />
              <Bar dataKey="cases" fill="#0F766E" radius={[4, 4, 0, 0]} name="Active Cases" />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}
