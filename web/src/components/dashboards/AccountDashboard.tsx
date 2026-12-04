'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
} from 'recharts'
import {
  ChartGrid, ChartLegend, ChartTooltip, ChartXAxis, ChartYAxis,
} from '@/components/charts/ChartPrimitives'
import { accountApi, apiErrorMessage, type AccountDashboard as Data } from '@/lib/api'
import { SERIES, rampFor, severityColor } from '@/lib/dashboard-palette'
import { Button } from '@/components/shared/Button'
import { InfoDot, Tooltip } from '@/components/shared/Tooltip'
import { LinkIcon } from '@/components/shared/AsyncButton'
import { ClearanceCheck } from '@/components/shared/ClearanceCheck'
import { useAuth } from '@/hooks/useAuth'
import { useTranslation } from '@/components/shared/I18nProvider'
import {
  Users, Briefcase, Bell, FileText, ShieldCheck, Building2, Gavel, Activity,
  RefreshCw, AlertTriangle, Loader2, ArrowUpRight,
} from 'lucide-react'
import { formatDistanceToNow, parseISO } from 'date-fns'
import type { LucideIcon } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// The dashboard every signed-in officer lands on, in every institution.
//
// It answers two questions, and keeps them apart on the page because conflating
// them is what made the old per-institution dashboards unreadable:
//
//   "What have I done?"      — the account's own contribution, top of page.
//   "What is the picture?"   — the whole system, clearance-scoped, below it.
//
// Every figure is a live count from the database via GET /dashboard/account.
// Nothing here is seeded, derived on the client, or padded to fill a card: an
// empty section says it is empty rather than showing a plausible zero-shaped
// chart, because a security dashboard that invents numbers is worse than none.
//
// Charts follow lib/dashboard-palette: a validated two-hue pair for the one
// genuine comparison, a single-hue ramp for the magnitude breakdowns, and the
// reserved status colours for severity. See that file for why the chrome blue
// is not reused as a mark colour.
// ---------------------------------------------------------------------------

interface Props {
  /** Institution route prefix, e.g. `/rib` — the tiles link into its pages. */
  base: string
}

export function AccountDashboard({ base }: Props) {
  const { user } = useAuth()
  const { t } = useTranslation()
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    accountApi.dashboard()
      .then(r => { setData(r.data); setError(null) })
      .catch(e => setError(apiErrorMessage(e, t('dashboard.loadFailed'))))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-fg-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('dashboard.loading')}
      </div>
    )
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-900 bg-red-950/40 p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
        <Button variant="subtle" size="sm" icon={RefreshCw} className="mt-3" onClick={load}>
          {t('action.retry')}
        </Button>
      </div>
    )
  }

  if (!data) return null

  const { account, mine, system } = data

  return (
    <div className="space-y-6">

      {/* ── Who is looking ─────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold text-fg">
            {account.full_name || user?.full_name}
          </h1>
          <p className="mt-0.5 text-sm text-fg-muted">
            {t('dashboard.clearanceLine', {
              badge: account.badge_number,
              role: String(account.role || '').replace(/_/g, ' '),
              institution: account.institution,
              clearance: account.clearance_level,
            })}
          </p>
          {account.last_login_at && (
            <p className="mt-1 text-xs text-fg-subtle">
              {t('dashboard.previousSignIn', { when: relative(account.last_login_at) })}
              {account.member_since
                ? ` · ${t('dashboard.accountOpened', { date: account.member_since })}`
                : ''}
            </p>
          )}
        </div>
        <Button variant="subtle" size="sm" icon={RefreshCw} onClick={load} loading={loading}>
          {t('action.refresh')}
        </Button>
      </header>

      {/* ── My contribution ────────────────────────────────────────────── */}
      <section>
        <SectionTitle
          title={t('dashboard.myRecord')}
          hint={t('dashboard.myRecordHint')}
        />
        <div className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-6">
          <Tile label={t('dashboard.suspectsRegistered')} value={mine.suspects_registered} icon={Users}
                href={`${base}/suspects`} description={t('dashboard.descSuspectsRegistered')} />
          <Tile label={t('dashboard.casesLed')} value={mine.cases_led} icon={Briefcase}
                sub={t('dashboard.casesStillOpen', { count: mine.cases_open ?? 0 })} href={`${base}/cases`}
                description={t('dashboard.descCasesLed')} />
          <Tile label={t('dashboard.reportsFiled')} value={mine.reports_filed} icon={FileText}
                href={`${base}/incidents`} description={t('dashboard.descReportsFiled')} />
          <Tile label={t('dashboard.eventsRecorded')} value={mine.events_recorded} icon={Activity}
                description={t('dashboard.descEventsRecorded')} />
          <Tile label={t('dashboard.actions30d')} value={mine.actions_30d} icon={Gavel}
                sub={t('dashboard.auditedActivity')} description={t('dashboard.descActions30d')} />
          {/* Only rendered for reviewers — for everyone else the figure is
              structurally zero and a permanent "0 to review" tile is noise. */}
          {(mine.amendments_to_review ?? 0) >= 0 && canReview(user?.role) ? (
            <Tile
              label={t('dashboard.amendmentsToReview')} value={mine.amendments_to_review} icon={ShieldCheck}
              href={`${base}/suspects/approvals`}
              emphasis={(mine.amendments_to_review ?? 0) > 0}
              sub={(mine.amendments_to_review ?? 0) > 0 ? t('dashboard.waitingOnYou') : t('dashboard.queueClear')}
              description={t('dashboard.descAmendmentsToReview')}
            />
          ) : (
            <Tile label={t('dashboard.myAmendmentsPending')} value={mine.amendments_pending} icon={ShieldCheck}
                  sub={t('dashboard.awaitingSupervisor')} description={t('dashboard.descMyAmendmentsPending')} />
          )}
        </div>
      </section>

      {/* ── Is this person clear? ──────────────────────────────────────
          Every dashboard carries this. It is the one control an officer needs
          without navigating anywhere, and it belongs above the analysis rather
          than below it — the question is usually why they opened the screen. */}
      <ClearanceCheck />

      {/* ── Activity over time ─────────────────────────────────────────── */}
      <section className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title={t('dashboard.activityTitle')}
          hint={t('dashboard.activityHint')}
        >
          {data.activity_trend.some(p => p.mine || p.institution) ? (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={data.activity_trend} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
                <ChartGrid vertical={false} />
                <ChartXAxis dataKey="date" interval="preserveStartEnd" />
                <ChartYAxis allowDecimals={false} width={38} />
                <ChartTooltip />
                <ChartLegend />
                {/* Green is always this operator's own figure — the same
                    assignment as every other chart on the page, so the colour
                    means one thing throughout. */}
                <Line type="monotone" dataKey="institution" name={t('dashboard.seriesInstitution', { institution: account.institution })}
                      stroke={SERIES.institution} strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="mine" name={t('dashboard.seriesMine')}
                      stroke={SERIES.mine} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <Empty>{t('dashboard.activityEmpty')}</Empty>
          )}
        </Panel>

        <Panel title={t('dashboard.alertsBySeverity')} hint={t('dashboard.alertsBySeverityHint')}>
          <Donut
            data={data.alert_severity}
            colorFor={s => severityColor(s.name)}
            total={system.alerts_unread}
            totalLabel={t('dashboard.unread')}
          />
        </Panel>
      </section>

      {/* ── The whole picture ──────────────────────────────────────────── */}
      <section>
        <SectionTitle
          title={t('dashboard.systemOverview')}
          hint={t('dashboard.systemOverviewHint', { clearance: account.clearance_level })}
        />
        <div className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-6">
          <Tile label={t('dashboard.suspectsOnRegister')} value={system.suspects} icon={Users}
                href={`${base}/suspects`} description={t('dashboard.descSuspectsOnRegister')} />
          <Tile label={t('dashboard.wanted')} value={system.wanted} icon={AlertTriangle}
                emphasis={system.wanted > 0} description={t('dashboard.descWanted')} />
          <Tile label={t('dashboard.inCustody')} value={system.in_custody} icon={Building2}
                description={t('dashboard.descInCustody')} />
          <Tile label={t('dashboard.cases')} value={system.cases} icon={Briefcase}
                sub={t('dashboard.casesOpen', { count: system.cases_open })} href={`${base}/cases`}
                description={t('dashboard.descCases')} />
          <Tile label={t('dashboard.activeWarrants')} value={system.active_warrants} icon={FileText}
                description={t('dashboard.descActiveWarrants')} />
          <Tile label={t('dashboard.criticalAlerts')} value={system.alerts_critical} icon={Bell}
                href={`${base}/alerts`} emphasis={system.alerts_critical > 0}
                description={t('dashboard.descCriticalAlerts')} />
        </div>
      </section>

      {/* ── Breakdowns ─────────────────────────────────────────────────── */}
      <section className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title={t('dashboard.casesByStatus')} hint={t('dashboard.casesByStatusHint')}>
          <RankedBars data={data.case_status} />
        </Panel>
        <Panel title={t('dashboard.suspectsByStatus')} hint={t('dashboard.suspectsByStatusHint')}>
          <Donut data={data.suspect_status} total={system.suspects} totalLabel={t('dashboard.records')} />
        </Panel>
        <Panel title={t('dashboard.byInstitution')}
               hint={t('dashboard.byInstitutionHint')}>
          <RankedBars data={data.institution_split} />
        </Panel>
      </section>

      {/* The account's own action log used to sit here. It is an audit trail, and
          an audit trail is evidence about a person — it belongs to the people who
          oversee the system, not to the person being logged, who has an obvious
          interest in knowing exactly what was recorded about them. It now lives
          only in /admin/audit, behind `admin:read` (SYSTEM_ADMIN alone), and the
          server no longer sends it to anyone else — see AccountDashboardService. */}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/** Roles that hold suspects:amend:approve — mirrors lib/rbac. */
function canReview(role?: string | null): boolean {
  return !!role && ['NISS_DIRECTOR', 'RNP_COMMANDER', 'RIB_INVESTIGATOR',
    'RDF_COMMANDER', 'RCS_SUPERINTENDENT'].includes(role)
}

function relative(iso: string): string {
  try { return formatDistanceToNow(parseISO(iso), { addSuffix: true }) }
  catch { return iso }
}

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-sm font-bold uppercase tracking-wider text-fg-body">{title}</h2>
      <p className="mt-0.5 text-xs text-fg-subtle">{hint}</p>
    </div>
  )
}

/**
 * The card every block on this page sits in — the same shell ClearanceCheck
 * uses, so the panels and the control between them read as one surface rather
 * than three slightly different ones.
 */
function Panel({ title, hint, children, className }: {
  title: string; hint?: string; children: React.ReactNode; className?: string
}) {
  return (
    <div className={clsx(
      'rounded-xl border border-line bg-surface p-4 shadow-card transition-colors sm:p-5',
      'hover:border-line-strong',
      className,
    )}>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      {hint && <p className="mb-4 mt-1 text-xs text-fg-subtle">{hint}</p>}
      {children}
    </div>
  )
}

/**
 * A counter.
 *
 * Emphasis is a left rule in the action colour, not a coloured number — a red or
 * green figure reads as part of the value rather than as a flag on it.
 *
 * Two levels of hover, deliberately: every tile lifts its border and surface so
 * the pointer always has something to land on, but only a tile that navigates
 * gets the raise, the shadow and the travelling arrow. A card that rises under
 * the cursor and then does nothing when clicked is worse than a flat one.
 */
function Tile({ label, value, icon: Icon, sub, href, emphasis, description }: {
  label: string; value: number | undefined; icon: LucideIcon
  sub?: string; href?: string; emphasis?: boolean
  /** Plain-language explanation of what the number counts — see StatCard. */
  description?: string
}) {
  const body = (
    <div className={clsx(
      'group/tile relative flex h-full flex-col rounded-xl border bg-surface p-4 shadow-card',
      'transition-[border-color,background-color,box-shadow,transform] duration-150',
      'hover:border-line-strong hover:bg-surface-raised',
      emphasis ? 'border-line border-l-4 border-l-accent-500' : 'border-line',
      href && 'cursor-pointer hover:shadow-popover motion-safe:hover:-translate-y-0.5',
    )}>
      <div className="flex items-start justify-between gap-2">
        <span className={clsx(
          'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
          'bg-surface-raised text-fg-subtle transition-colors',
          'group-hover/tile:bg-surface-hover group-hover/tile:text-fg-body',
        )}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="flex items-center gap-1">
          {/* The dot sits inside the link, so it has to stop the click from
              reaching it — explaining a tile must not also navigate away from
              the page you are explaining. InfoDot does that itself. */}
          {description && (
            <InfoDot content={description} label={`What "${label}" means`} />
          )}
          {/* The travelling arrow becomes a spinner while the page it points at
              is loading. A tile that lifts under the pointer promises it does
              something; it has to show that the promise is being kept. */}
          {href && (
            <LinkIcon
              icon={ArrowUpRight}
              className={clsx(
                'h-4 w-4 shrink-0 text-fg-faint transition-[color,transform]',
                'group-hover/tile:text-fg-body',
                'motion-safe:group-hover/tile:-translate-y-0.5 motion-safe:group-hover/tile:translate-x-0.5',
              )}
            />
          )}
        </span>
      </div>
      <p className="mt-3 text-2xl font-bold tabular-nums text-fg">{value ?? 0}</p>
      <p className="mt-1 text-sm font-medium leading-snug text-fg-muted">{label}</p>
      {sub && <p className="mt-1 text-xs leading-snug text-fg-subtle">{sub}</p>}
    </div>
  )
  const tile = href ? (
    <Link
      href={href}
      className={clsx(
        'block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2',
        'focus-visible:ring-accent-500 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
      )}
    >
      {body}
    </Link>
  ) : body

  return description ? <Tooltip content={description}>{tile}</Tooltip> : tile
}

/**
 * Horizontal magnitude bars with the value written on each row.
 *
 * Direct labels rather than an axis: these breakdowns have few rows with long
 * names, and a reader comparing "UNDER INVESTIGATION 23" to "OPEN 11" should not
 * have to trace a bar back to a tick.
 */
function RankedBars({ data }: { data: { name: string; value: number }[] }) {
  const { t } = useTranslation()
  const rows = useMemo(() => [...data].sort((a, b) => b.value - a.value), [data])
  const colors = rampFor(rows.length)
  const max = Math.max(1, ...rows.map(r => r.value))

  if (rows.length === 0) return <Empty>{t('state.empty')}</Empty>

  return (
    <div className="-mx-2 space-y-0.5">
      {rows.map((r, i) => (
        <div
          key={r.name}
          className="group/row rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-raised"
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate text-sm text-fg-body">{pretty(r.name)}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-fg">
              {r.value}
            </span>
          </div>
          {/* 4px rounded data-end, anchored to the baseline. The track lightens
              a step on row hover so it stays visible against the hover fill. */}
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-raised transition-colors group-hover/row:bg-surface-hover">
            <div
              className="h-full rounded-full opacity-90 transition-opacity group-hover/row:opacity-100"
              style={{ width: `${(r.value / max) * 100}%`, background: colors[i] }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * A donut with the total in the middle.
 *
 * A donut rather than a pie because the hole carries the total, which is the
 * figure a reader actually wants — and because comparing arc lengths is easier
 * than comparing wedge areas. The legend is always present, and every slice
 * carries its own count, so identity never rests on colour alone.
 */
function Donut({ data, total, totalLabel, colorFor }: {
  data: { name: string; value: number }[]
  total?: number
  totalLabel?: string
  colorFor?: (s: { name: string; value: number }) => string
}) {
  const { t } = useTranslation()
  const rows = useMemo(() => [...data].sort((a, b) => b.value - a.value), [data])
  const ramp = rampFor(rows.length)
  const sum = rows.reduce((a, r) => a + r.value, 0)

  if (rows.length === 0 || sum === 0) return <Empty>{t('state.empty')}</Empty>

  return (
    <div>
      <div className="relative">
        <ResponsiveContainer width="100%" height={168}>
          <PieChart>
            <Pie
              data={rows} dataKey="value" nameKey="name"
              innerRadius={52} outerRadius={78} paddingAngle={2}
              stroke="none" isAnimationActive={false}
            >
              {rows.map((r, i) => (
                <Cell key={r.name} fill={colorFor ? colorFor(r) : ramp[i]} />
              ))}
            </Pie>
            <ChartTooltip />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums text-fg">{total ?? sum}</span>
          {totalLabel && <span className="text-xs uppercase tracking-wide text-fg-subtle">{totalLabel}</span>}
        </div>
      </div>
      <ul className="-mx-2 mt-3 space-y-0.5">
        {rows.map((r, i) => (
          <li key={r.name}
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-raised">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: colorFor ? colorFor(r) : ramp[i] }} />
            <span className="min-w-0 flex-1 truncate text-sm text-fg-body">{pretty(r.name)}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-fg">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-xs italic text-fg-faint">{children}</p>
}

function pretty(v: string): string {
  return v.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}
