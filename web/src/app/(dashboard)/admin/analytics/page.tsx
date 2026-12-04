'use client'

import { useEffect, useState } from 'react'
import { adminPortalApi, type AdminAnalytics } from '@/lib/api'
import { BarChart3 } from 'lucide-react'
import { InfoDot, Tooltip } from '@/components/shared/Tooltip'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  Tooltip as ReTooltip,
  LineChart,
  Line,
} from 'recharts'
import {
  ChartGrid,
  ChartLegend,
  ChartXAxis,
  ChartYAxis,
} from '@/components/charts/ChartPrimitives'

const INST_COLORS = ['#3b82f6', '#22c55e', '#e11d48', '#f97316', '#a855f7', 'rgb(var(--c-slate-500))', '#f59e0b']
const SEV_COLORS  = ['#ef4444', '#f97316', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', 'rgb(var(--c-slate-500))']

export default function AdminAnalyticsPage() {
  const [data,    setData]    = useState<AdminAnalytics | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    adminPortalApi.getAnalytics()
      .then(r => setData(r.data ?? null))
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'rgb(var(--c-slate-500))' }}>
        Loading analytics…
      </div>
    )
  }

  if (!data) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: 'rgb(var(--c-slate-500))' }}>
        Failed to load analytics data.
      </div>
    )
  }

  // `desc` is plain language, not a definition of the metric. Whoever reads this
  // console is often not the person who asked for the number.
  const card = (label: string, value: string | number, color: string, desc: string) => (
    <Tooltip key={label} content={desc}>
      <div style={{
        background: 'rgb(var(--c-slate-900))', border: `1px solid ${color}33`,
        borderRadius: '10px', padding: '16px 20px',
        boxShadow: `0 0 16px ${color}18`, position: 'relative',
      }}>
        <div style={{ fontSize: '12px', fontWeight: 700, color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '8px' }}>{label}</div>
        <div style={{ fontSize: '28px', fontWeight: 900, color, lineHeight: 1 }}>{value}</div>
        <InfoDot content={desc} label={`What "${label}" means`}
                 className="absolute right-1.5 top-1.5" side="bottom" />
      </div>
    </Tooltip>
  )

  const chartBox = (title: string, children: React.ReactNode) => (
    <div style={{ background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', padding: '16px' }}>
      <div style={{ fontSize: '15px', fontWeight: 700, color: 'rgb(var(--c-slate-200))', marginBottom: '16px' }}>{title}</div>
      {children}
    </div>
  )

  const { summary, daily_logins, by_institution, by_role, by_incident_type, top_pages, daily_incidents, sessions_by_institution, hourly_heatmap } = data

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
        <BarChart3 style={{ width: 22, height: 22, color: '#3b82f6' }} />
        <div>
          <h1 style={{ fontSize: '20px', fontWeight: 800, color: 'rgb(var(--c-slate-100))', margin: 0 }}>Analytics</h1>
          <p style={{ fontSize: '14px', color: 'rgb(var(--c-slate-500))', margin: 0 }}>System-wide intelligence dashboard</p>
        </div>
      </div>

      {data.charts_truncated && (
        <div role="alert" style={{
          background: '#451a03', border: '1px solid #f59e0b', borderRadius: '8px',
          padding: '10px 14px', marginBottom: '14px', color: '#fde68a', fontSize: '14px',
        }}>
          Charts below are capped at {data.chart_row_limit.toLocaleString()} records and are missing
          older history for this period. The summary figures above remain exact.
        </div>
      )}

      {/* Summary cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '14px', marginBottom: '24px' }}>
        {card('Active Users', summary.total_active_users, '#3b82f6',
          'Accounts that are enabled and can sign in. It counts people who hold an account, not people who are working right now.')}
        {card('Live Sessions', summary.active_sessions, '#8b5cf6',
          'People signed in at this moment. One person working from a desk and a phone counts twice.')}
        {card('Logins (24h)', summary.total_logins_24h, '#22c55e',
          'Successful sign-ins over the last day. A busy shift produces many sign-ins from the same small group of people.')}
        {card('Failed Logins (24h)', summary.failed_logins_24h, '#f97316',
          'Sign-ins refused over the last day. Most are forgotten passwords; a sharp rise against one account is worth looking at.')}
        {card('Open IDS Incidents', summary.unresolved_incidents, '#ef4444',
          'Security incidents the intrusion detection system raised that nobody has closed yet. Each one needs a person to decide what it was.')}
      </div>

      {/* Row 1: Area chart — daily logins */}
      <div style={{ marginBottom: '20px' }}>
        {chartBox('Login Activity — Last 30 Days',
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={daily_logins} margin={{ top: 0, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="lgSuccess" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="lgFailed" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                </linearGradient>
              </defs>
              <ChartGrid strokeDasharray="3 3" />
              <ChartXAxis dataKey="date" tick={{ fontSize: 11 }} tickLine={false} />
              <ChartYAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <ReTooltip contentStyle={{ fontSize: 13 }} />
              <Area type="monotone" dataKey="success" stroke="#22c55e" fill="url(#lgSuccess)" strokeWidth={2} name="Successful" />
              <Area type="monotone" dataKey="failed"  stroke="#ef4444" fill="url(#lgFailed)"  strokeWidth={2} name="Failed" />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Row 2: two columns */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' }}>

        {/* Pie — users by institution */}
        {chartBox('Active Users by Institution',
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie data={by_institution} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`} labelLine={false}>
                {by_institution.map((_, idx) => (
                  <Cell key={idx} fill={INST_COLORS[idx % INST_COLORS.length]} />
                ))}
              </Pie>
              <ReTooltip contentStyle={{ fontSize: 13 }} />
            </PieChart>
          </ResponsiveContainer>
        )}

        {/* Bar — sessions by institution */}
        {chartBox('Live Sessions by Institution',
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={sessions_by_institution} margin={{ top: 0, right: 10, left: -20, bottom: 0 }}>
              <ChartGrid strokeDasharray="3 3" />
              <ChartXAxis dataKey="name" tick={{ fontSize: 12 }} tickLine={false} />
              <ChartYAxis tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
              <ReTooltip contentStyle={{ fontSize: 13 }} />
              <Bar dataKey="value" name="Sessions" radius={[4, 4, 0, 0]}>
                {sessions_by_institution.map((_, idx) => (
                  <Cell key={idx} fill={INST_COLORS[idx % INST_COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Row 3: security incidents trend + by type */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' }}>

        {/* Line — daily incidents */}
        {chartBox('Security Incidents — Last 30 Days',
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={daily_incidents} margin={{ top: 0, right: 10, left: -20, bottom: 0 }}>
              <ChartGrid strokeDasharray="3 3" />
              <ChartXAxis dataKey="date" tick={{ fontSize: 11 }} tickLine={false} />
              <ChartYAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <ReTooltip contentStyle={{ fontSize: 13 }} />
              <Line type="monotone" dataKey="count" stroke="#ef4444" strokeWidth={2} dot={false} name="Incidents" />
            </LineChart>
          </ResponsiveContainer>
        )}

        {/* Pie — by incident type */}
        {chartBox('Incident Types (Unresolved)',
          by_incident_type.length === 0
            ? <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 200, color: 'rgb(var(--c-slate-500))', fontSize: 15 }}>No open incidents</div>
            : <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie data={by_incident_type} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={70}>
                    {by_incident_type.map((_, idx) => <Cell key={idx} fill={SEV_COLORS[idx % SEV_COLORS.length]} />)}
                  </Pie>
                  <ReTooltip contentStyle={{ fontSize: 13 }} />
                  <ChartLegend iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
        )}
      </div>

      {/* Row 4: top pages + roles */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' }}>

        {/* Bar — top pages */}
        {chartBox('Top Pages — Last 7 Days',
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={top_pages.slice(0, 10)} layout="vertical" margin={{ top: 0, right: 20, left: 60, bottom: 0 }}>
              <ChartGrid strokeDasharray="3 3" horizontal={false} />
              <ChartXAxis type="number" tick={{ fontSize: 11 }} tickLine={false} />
              <ChartYAxis type="category" dataKey="path" tick={{ fontSize: 11 }} tickLine={false} width={80} />
              <ReTooltip contentStyle={{ fontSize: 13 }} />
              <Bar dataKey="visits" fill="#3b82f6" radius={[0, 4, 4, 0]} name="Visits" />
            </BarChart>
          </ResponsiveContainer>
        )}

        {/* Pie — users by role */}
        {chartBox('Users by Role',
          <ResponsiveContainer width="100%" height={200}>
            <PieChart>
              <Pie data={by_role} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={50} outerRadius={80}>
                {by_role.map((_, idx) => <Cell key={idx} fill={INST_COLORS[idx % INST_COLORS.length]} />)}
              </Pie>
              <ReTooltip contentStyle={{ fontSize: 13 }} />
              <ChartLegend iconSize={8} wrapperStyle={{ fontSize: 11 }} />
            </PieChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Row 5: Hourly activity heatmap */}
      {chartBox('Login Activity Heatmap — Hour of Day vs Day of Week (Last 30 Days)',
        <HourlyHeatmap data={hourly_heatmap ?? []} />
      )}
    </div>
  )
}

// ── Hourly heatmap component (CSS grid — no extra deps) ──────────────────────

const DAYS  = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const HOURS = Array.from({ length: 24 }, (_, i) => i)

function HourlyHeatmap({ data }: { data: Array<{ day: string; hour: number; value: number }> }) {
  // Build lookup: day → hour → value
  const lookup: Record<string, Record<number, number>> = {}
  for (const d of data) {
    if (!lookup[d.day]) lookup[d.day] = {}
    lookup[d.day][d.hour] = d.value
  }
  const maxVal = Math.max(...data.map(d => d.value), 1)

  function cellColor(value: number): string {
    if (value === 0) return 'rgb(var(--c-slate-800))'
    const intensity = value / maxVal
    if (intensity > 0.75) return '#1d4ed8'
    if (intensity > 0.5)  return '#2563eb'
    if (intensity > 0.25) return '#3b82f6'
    return '#93c5fd'
  }

  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 600, padding: '4px 0' }}>
        {/* Hour labels */}
        <div style={{ display: 'flex', marginLeft: 36, marginBottom: 4 }}>
          {HOURS.map(h => (
            <div key={h} style={{ flex: 1, textAlign: 'center', fontSize: 10, color: 'rgb(var(--c-slate-600))' }}>
              {h % 3 === 0 ? `${h}h` : ''}
            </div>
          ))}
        </div>
        {/* Rows */}
        {DAYS.map(day => (
          <div key={day} style={{ display: 'flex', alignItems: 'center', gap: 2, marginBottom: 2 }}>
            <span style={{ width: 32, fontSize: 11, color: 'rgb(var(--c-slate-500))', textAlign: 'right', paddingRight: 4, flexShrink: 0 }}>{day}</span>
            {HOURS.map(h => {
              const val = lookup[day]?.[h] ?? 0
              return (
                <div
                  key={h}
                  title={`${day} ${h}:00 — ${val} login${val !== 1 ? 's' : ''}`}
                  style={{
                    flex: 1, height: 18, borderRadius: 2,
                    background: cellColor(val),
                    cursor: val > 0 ? 'default' : undefined,
                    transition: 'background 0.2s',
                  }}
                />
              )
            })}
          </div>
        ))}
        {/* Legend */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, justifyContent: 'flex-end' }}>
          <span style={{ fontSize: 11, color: 'rgb(var(--c-slate-600))' }}>Low</span>
          {['#93c5fd', '#3b82f6', '#2563eb', '#1d4ed8'].map(c => (
            <div key={c} style={{ width: 14, height: 10, borderRadius: 2, background: c }} />
          ))}
          <span style={{ fontSize: 11, color: 'rgb(var(--c-slate-600))' }}>High</span>
        </div>
      </div>
    </div>
  )
}
