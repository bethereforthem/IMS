'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer, Line, BarChart, Bar, PieChart, Pie, Cell,
  ComposedChart, Scatter,
} from 'recharts'
import {
  ChartGrid, ChartLegend, ChartTooltip, ChartXAxis, ChartYAxis,
} from '@/components/charts/ChartPrimitives'
import { adminPortalApi, type EstateStatistics as Data, type StatSlice } from '@/lib/api'
import { CATEGORICAL, RAMP, SERIES, rampFor, severityColor } from '@/lib/dashboard-palette'
import { Button } from '@/components/shared/Button'
import { errorMessage } from '@/lib/notify'
import { useChartTheme } from '@/lib/chart-theme'
import {
  Users, Building2, Briefcase, UserSearch, FileStack, Bell, ShieldCheck, Activity,
  RefreshCw, AlertTriangle, Loader2, TrendingUp, TrendingDown, Minus,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import { InfoDot, Tooltip } from '@/components/shared/Tooltip'

// ---------------------------------------------------------------------------
// The administrator's statistical picture of the whole estate.
//
// Every number and every mark on this screen is a live count from the database,
// fetched from GET /admin/statistics at load. Nothing is seeded, sampled or
// derived on the client — on a security system an invented figure is worse than
// a missing one, because the invented one gets quoted in a briefing.
//
// ── How the colour is assigned ────────────────────────────────────────────
//
// Each chart's colour does exactly one job, and the job is decided by what the
// data *is*, not by what looks lively:
//
//   magnitude (parts of one total)  → RAMP, one hue light→dark, darkest = biggest
//                                     Cases by status, suspects by status,
//                                     accounts by institution, clearance.
//   identity  (different kinds)     → CATEGORICAL, fixed order, never cycled
//                                     Only the stacked institution chart, whose
//                                     three segments are unlike kinds of record.
//   nominal, one series             → a single hue; the bar length is the value,
//                                     so spending the identity channel on it too
//                                     would be re-encoding what is already shown.
//                                     Case categories, roles, register sizes.
//   state                           → the reserved severity colours, never reused
//                                     Alert severity.
//   derived overlay                 → not a hue at all. The regression line is
//                                     dashed and drawn in muted ink, because it
//                                     is a statement *about* the series, not a
//                                     second series.
//
// Every pair that touches was checked with the dataviz validator in both light
// and dark: lightness band, chroma floor, CVD separation, normal-vision floor
// and contrast against the surface. See lib/dashboard-palette.
// ---------------------------------------------------------------------------

/** One hue for every single-series bar chart. The darkest ramp step. */
const SINGLE = RAMP[RAMP.length - 1]

export function EstateStatistics() {
  const chart = useChartTheme()
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /**
   * An axis title.
   *
   * Every plotted axis in this dashboard carries one. An unlabelled axis makes
   * the reader infer the unit from the numbers, and a reader who infers wrong
   * reads the whole chart wrong — "47" means something very different as a count
   * of records than as a percentage. The `fill` is taken from the chart theme
   * rather than a CSS variable because this becomes an SVG presentation
   * attribute, where `var()` does not resolve.
   */
  const axisTitle = (value: string, forY: boolean) => ({
    value,
    position: forY ? ('insideLeft' as const) : ('insideBottom' as const),
    angle: forY ? -90 : 0,
    offset: forY ? 10 : -6,
    style: { fill: chart.label, fontSize: 12, textAnchor: 'middle' as const },
  })

  const load = useCallback(() => {
    setLoading(true)
    adminPortalApi.getStatistics()
      .then(r => { setData(r.data); setError(null) })
      .catch(e => setError(errorMessage(e, 'Could not load the statistics.')))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-fg-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Counting the estate…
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
          Try again
        </Button>
      </div>
    )
  }

  if (!data) return null
  const s = data.summary

  return (
    <div className="space-y-6">

      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-fg">System Dashboard</h1>
          <p className="mt-0.5 text-sm text-fg-muted">
            Every figure is a live count taken from the database just now — nothing here
            is cached or estimated.
          </p>
        </div>
        <Button variant="subtle" size="sm" icon={RefreshCw} onClick={load} loading={loading}>
          Refresh
        </Button>
      </header>

      {/* ── The estate in numbers ──────────────────────────────────────── */}
      <section>
        <SectionTitle title="The estate in numbers"
                      hint="Accounts, files and records across every service." />
        <div className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-6">
          <Tile label="Operators" value={s.users_active} icon={Users}
                sub={`${s.users_total} accounts · ${s.users_disabled} disabled`}
                description="People who can currently sign in. The line below counts every account ever opened, including the disabled ones." />
          <Tile label="Institutions" value={s.institutions} icon={Building2}
                sub="with active personnel"
                description="Services with at least one person able to sign in. A service with no active accounts is not counted here even if its records exist." />
          <Tile label="Case files" value={s.cases_total} icon={Briefcase}
                sub={`${s.cases_open} open · ${s.cases_closed} closed`}
                description="Every investigation file across every service, whatever state it is in." />
          <Tile label="On the register" value={s.suspects_total} icon={UserSearch}
                sub={`${s.suspects_wanted} wanted · ${s.suspects_in_custody} in custody`}
                description="Everyone on the national register. Being on it is not a finding of guilt — the line below separates those actively sought from those held." />
          <Tile label="Total records" value={s.records_total} icon={FileStack}
                sub={`across ${s.registers_present} registers`}
                description="Every record the system holds, added up across all its registers — people, cases, warrants, custody, movement and the rest." />
          <Tile label="Unread alerts" value={s.alerts_unread} icon={Bell}
                sub={`${s.alerts_critical} critical`} emphasis={s.alerts_critical > 0}
                description="Alerts nobody anywhere in the system has opened. The critical figure below is the part that needs attention now." />
        </div>
      </section>

      <section>
        <SectionTitle title="Activity and access"
                      hint="What the audit log has recorded, and the state of the accounts behind it." />
        <div className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-6">
          <Tile label="Audited actions" value={s.audit_events_total} icon={Activity}
                sub="since the system opened"
                description="Every action anybody has taken since the system started, each one attributable to a named account." />
          <Tile label="Actions today" value={s.audit_events_24h} icon={Activity}
                sub="last 24 hours"
                description="Audited actions in the last twenty-four hours — roughly, how busy the system has been today." />
          <Tile label="Actions this week" value={s.audit_events_7d} icon={Activity}
                sub="last 7 days"
                description="Audited actions over the last seven days. Compare it with today to see whether activity is unusual." />
          <Tile label="Active warrants" value={s.warrants_active} icon={ShieldCheck}
                description="Court-issued warrants still in force nationally. Expired and executed warrants are not counted." />
          <Tile label="Locked accounts" value={s.users_locked} icon={Users}
                sub="failed sign-ins" emphasis={s.users_locked > 0}
                description="Accounts the system locked itself after repeated failed sign-ins. The owner cannot get in until an administrator unlocks it." />
          <Tile label="Disabled accounts" value={s.users_disabled} icon={Users}
                description="Accounts an administrator switched off. The person cannot sign in, and their past actions stay in the audit log." />
        </div>
      </section>

      {/* ── Usage over time, with its fitted trend ─────────────────────── */}
      <UsagePanel data={data} />

      {/* ── Breakdowns ─────────────────────────────────────────────────── */}
      <section className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Case files by status"
               hint="Every case in the system, as parts of one total.">
          <Donut data={data.cases_by_status} total={s.cases_total} totalLabel="cases" />
        </Panel>
        <Panel title="Register by person status"
               hint="What the register says about each person on it.">
          <Donut data={data.suspects_by_status} total={s.suspects_total} totalLabel="people" />
        </Panel>
        <Panel title="Operators by institution"
               hint="Where the estate's active accounts are posted.">
          <Donut data={data.users_by_institution} total={s.users_active} totalLabel="operators" />
        </Panel>
      </section>

      {/* ── Records held per institution ─────────────────────────────────
          `items-start`, not the default stretch: the register list is twice the
          height of the chart beside it, and stretching left the chart panel with
          a fixed-height plot floating in ~350px of empty card. Panels that differ
          this much in content are better at their own heights than aligned and
          hollow. */}
      <section className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Records held by each institution"
               hint="Suspects, case files and warrants attributed to the service that owns them.">
          {data.records_by_institution.length === 0
            ? <Empty>No institution owns a record yet.</Empty>
            : (
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={data.records_by_institution}
                          margin={{ top: 8, right: 16, bottom: 28, left: 14 }}>
                  <ChartGrid vertical={false} />
                  <ChartXAxis dataKey="name" label={axisTitle('Institution', false)} />
                  <ChartYAxis allowDecimals={false} width={58}
                              label={axisTitle('Records held (count)', true)} />
                  <ChartTooltip />
                  <ChartLegend />
                  {/* Stacked, so the segments touch — which is why the three hues
                      were validated as an adjacent set, in this order. The 2px
                      surface gap between segments is the spacer the mark spec
                      asks for; without it two fills read as one. */}
                  <Bar dataKey="suspects" name="Suspects" stackId="r" fill={CATEGORICAL[0]} />
                  <Bar dataKey="cases"    name="Case files" stackId="r" fill={CATEGORICAL[1]} />
                  <Bar dataKey="warrants" name="Warrants" stackId="r" fill={CATEGORICAL[2]}
                       radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
        </Panel>

        <Panel title="Every register, by size"
               hint="How many records each operational register holds.">
          <RankedBars data={data.registers.map(r => ({ name: r.name, value: r.count }))} />
        </Panel>
      </section>

      <section className="grid items-start gap-3 sm:gap-4 lg:grid-cols-3">
        <Panel title="Cases by crime category"
               hint="What the estate is actually investigating.">
          <RankedBars data={data.cases_by_category} />
        </Panel>
        <Panel title="Operators by role"
               hint="The shape of the workforce.">
          <RankedBars data={data.users_by_role} />
        </Panel>
        <Panel title="Operators by clearance"
               hint="How much of the register each tier of staff can reach.">
          <Donut data={data.users_by_clearance} total={s.users_active} totalLabel="operators" />
        </Panel>
      </section>

      <section className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Case files by institution"
               hint="Which service is leading each investigation.">
          <RankedBars data={data.cases_by_institution} />
        </Panel>
        <Panel title="Alerts by severity"
               hint="Reserved status colours — red means critical here and nowhere else.">
          <Donut data={data.alerts_by_severity} colorFor={r => severityColor(r.name)}
                 total={data.alerts_by_severity.reduce((a, r) => a + r.value, 0)}
                 totalLabel="alerts" />
        </Panel>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Usage over time
// ---------------------------------------------------------------------------

/**
 * Usage over the last 30 days, as three separate charts.
 *
 * These used to be one panel: a line, a regression overlay and a bar chart
 * stacked together with no axis titles. That mixture asked the reader to work out
 * for themselves which mark belonged to which question, and answered none of them
 * cleanly. They are now three charts, each answering one question, each with both
 * axes named:
 *
 *   1. How much work is done each day?   bars, date x actions
 *   2. Is the trend real?                observed points + fitted line, day index
 *                                        x actions, with the full regression
 *                                        output stated beside it
 *   3. How many people are working?      bars, date x distinct operators
 *
 * Chart 3 is deliberately not a second axis on chart 1. A dual-axis chart lets
 * whoever drew it choose where the two series appear to cross, and that crossing
 * is an artefact of the two chosen scales, not a fact about the data.
 */
function UsagePanel({ data }: { data: Data }) {
  // Recharts hands `stroke` and axis-label `fill` straight to the SVG element as
  // presentation attributes, and an SVG attribute does not resolve `var()` — the
  // colour simply does not apply. Anything drawn into SVG picks its colour in JS,
  // which is what useChartTheme is for. theme:verify catches this if it is missed.
  const chart = useChartTheme()
  const t = data.usage_trend

  const series = useMemo(() => data.usage_daily.map((d, i) => ({
    ...d,
    x: i,
    fit: t.available && t.intercept != null && t.slope != null
      ? Number((t.intercept + t.slope * i).toFixed(2))
      : null,
  })), [data.usage_daily, t])

  // Axis titles, built once. Both axes on every chart are named — an unlabelled
  // axis makes the reader guess the unit, and a reader who guesses wrong reads
  // the chart backwards.
  const axisLabel = (value: string, forY: boolean) => ({
    value,
    position: forY ? ('insideLeft' as const) : ('insideBottom' as const),
    angle: forY ? -90 : 0,
    offset: forY ? 10 : -6,
    style: { fill: chart.label, fontSize: 12, textAnchor: 'middle' as const },
  })

  if (series.length === 0) {
    return (
      <Panel title="System usage over the last 30 days" hint="Counted from the audit log.">
        <Empty>No audited activity in the window.</Empty>
      </Panel>
    )
  }

  return (
    <div className="space-y-3 sm:space-y-4">

      {/* ── 1. Daily volume ─────────────────────────────────────────────── */}
      <Panel
        title="Actions recorded per day"
        hint="Every action any operator took, counted from the audit log. Bars rather than a line: each day is a discrete tally, not a continuous reading."
      >
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={series} margin={{ top: 8, right: 16, bottom: 28, left: 14 }}>
            <ChartGrid vertical={false} />
            <ChartXAxis dataKey="label" interval="preserveStartEnd"
                        label={axisLabel('Date — one bar per day, last 30 days', false)} />
            <ChartYAxis allowDecimals={false} width={58}
                        label={axisLabel('Actions recorded (count)', true)} />
            <ChartTooltip />
            <Bar dataKey="events" name="Actions recorded" fill={SINGLE} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Panel>

      {/* ── 2. The regression, on its own ───────────────────────────────── */}
      <RegressionPanel series={series} trend={t} fitColor={chart.label} axisLabel={axisLabel} />

      {/* ── 3. People, not actions ──────────────────────────────────────── */}
      <Panel
        title="Distinct operators active per day"
        hint="How many different people did anything at all that day. A different measure on a different scale from the volume above, so it gets its own chart rather than a second y-axis."
      >
        <ResponsiveContainer width="100%" height={210}>
          <BarChart data={series} margin={{ top: 8, right: 16, bottom: 28, left: 14 }}>
            <ChartGrid vertical={false} />
            <ChartXAxis dataKey="label" interval="preserveStartEnd"
                        label={axisLabel('Date — one bar per day, last 30 days', false)} />
            <ChartYAxis allowDecimals={false} width={58}
                        label={axisLabel('Distinct operators (count)', true)} />
            <ChartTooltip />
            <Bar dataKey="actors" name="Distinct operators" fill={SERIES.mine}
                 radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  )
}

/**
 * The least-squares fit, presented as a regression rather than as decoration.
 *
 * Observed days are drawn as points and the model as a dashed line through them.
 * That is the form that lets a reader see the scatter the line was fitted to;
 * joining the observations into a curve as well would conceal exactly the thing
 * r-squared is about.
 *
 * The full regression output is stated — equation, r, r², standard error of the
 * slope, its t statistic, degrees of freedom, the two-tailed p, a 95% confidence
 * interval and the residual standard error — because a slope quoted without its
 * dispersion is an opinion. A plain-language reading sits underneath, so the
 * panel is usable by someone who does not want to interpret a p value and
 * complete for someone who does.
 */
function RegressionPanel({ series, trend, fitColor, axisLabel }: {
  series: Array<{ x: number; label: string; events: number; fit: number | null }>
  trend: Data['usage_trend']
  fitColor: string
  axisLabel: (value: string, forY: boolean) => object
}) {
  if (!trend.available) {
    return (
      <Panel title="Usage trend — linear regression"
             hint="Ordinary least squares over the daily counts.">
        <Empty>{trend.reason ?? 'Not enough data to fit a trend.'}</Empty>
      </Panel>
    )
  }

  const slope = trend.slope!
  const r2 = trend.r2!
  const p = trend.p_value!
  const significant = trend.significant_at_05 === true
  const pText = trend.p_below_threshold ? '< 0.0001' : p.toFixed(4)

  const Icon = trend.direction === 'RISING' ? TrendingUp
    : trend.direction === 'FALLING' ? TrendingDown : Minus
  const tone = trend.direction === 'RISING' ? 'text-accent-400'
    : trend.direction === 'FALLING' ? 'text-amber-400' : 'text-fg-muted'

  const strength = r2 >= 0.7 ? 'strong' : r2 >= 0.4 ? 'moderate' : 'weak'
  const verdict = significant
    ? `The slope is statistically distinguishable from zero (p ${pText}), so the direction is `
      + `real rather than an artefact of noise. The fit itself is ${strength}: the line accounts `
      + `for ${(r2 * 100).toFixed(0)}% of the day-to-day variation, leaving `
      + `${(100 - r2 * 100).toFixed(0)}% it does not explain.`
    : `The slope is not statistically distinguishable from zero (p = ${pText}, above the 0.05 `
      + `threshold), and the 95% confidence interval for it includes zero. On this evidence `
      + `usage is flat — the apparent ${String(trend.direction).toLowerCase()} direction is within `
      + `what random day-to-day variation alone would produce. The fit is ${strength} `
      + `(r² = ${r2.toFixed(2)}).`

  const sign = slope >= 0 ? '+' : '−'
  const lastX = series.length - 1

  return (
    <Panel
      title="Usage trend — linear regression"
      hint="Ordinary least squares of the daily action count on the day index. Each point is one observed day; the dashed line is the fitted model."
    >
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className={clsx('flex items-center gap-1.5 text-sm font-semibold', tone)}>
          <Icon className="h-4 w-4" /> {String(trend.direction).toLowerCase()}
        </span>
        <code className="rounded-lg border border-line bg-surface-raised px-2.5 py-1 font-mono text-sm text-fg">
          y = {trend.intercept!.toFixed(2)} {sign} {Math.abs(slope).toFixed(2)}·x
        </code>
        <span className="text-xs text-fg-subtle">
          x = day index (0 = {trend.days} days ago, {lastX} = today) · y = actions recorded that day
        </span>
      </div>

      <ResponsiveContainer width="100%" height={270}>
        <ComposedChart data={series} margin={{ top: 8, right: 16, bottom: 34, left: 14 }}>
          <ChartGrid vertical={false} />
          <ChartXAxis dataKey="x" type="number" domain={[0, lastX]} allowDecimals={false}
                      label={axisLabel(`x — day index (0 = oldest, ${lastX} = today)`, false)} />
          {/* Anchored at zero. The fitted line's intercept is slightly negative, and
              left to itself Recharts extended the axis to −300 — a scale showing
              negative counts of actions, which cannot happen, and which wasted a
              third of the plot on empty space below the data.
              `allowDataOverflow` is what actually enforces the floor: with the
              default (false) Recharts treats a domain bound as a hint and widens
              it to fit the data anyway. Nothing is concealed by the clip — the
              true intercept is stated in the equation and in the output grid. */}
          <ChartYAxis allowDecimals={false} width={58} domain={[0, 'auto']} allowDataOverflow
                      label={axisLabel('y — actions recorded (count)', true)} />
          <ChartTooltip />
          {/* Legend on top: at the bottom it sat on the x-axis title. */}
          <ChartLegend verticalAlign="top" wrapperStyle={{ paddingBottom: 10 }} />
          {/* Observed days as points, not a joined curve: the scatter around the
              line is what r² measures, and a curve would hide it. */}
          <Scatter dataKey="events" name="Observed — one point per day"
                   fill={SERIES.institution} />
          <Line type="linear" dataKey="fit" name="Least-squares fit (y = a + b·x)"
                stroke={fitColor} strokeWidth={2} strokeDasharray="6 4"
                dot={false} activeDot={false} legendType="plainline" />
        </ComposedChart>
      </ResponsiveContainer>

      <p className="mb-2 mt-4 text-xs font-bold uppercase tracking-wider text-fg-subtle">
        Regression output
      </p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-line bg-surface-raised p-3 sm:grid-cols-3 lg:grid-cols-4">
        <Stat label="Slope (b)" value={`${sign}${Math.abs(slope).toFixed(3)}`}
              note="actions per day" />
        <Stat label="Intercept (a)" value={trend.intercept!.toFixed(2)} note="fitted y at x = 0" />
        <Stat label="Correlation (r)" value={trend.r!.toFixed(3)} note="−1 to +1" />
        <Stat label="Determination (r²)" value={r2.toFixed(3)}
              note={`${(r2 * 100).toFixed(0)}% of variance explained`} />
        <Stat label="Std. error of b" value={trend.slope_se!.toFixed(3)} note="± on the slope" />
        <Stat label="t statistic" value={trend.t_statistic!.toFixed(2)}
              note={`df = ${trend.df}`} />
        <Stat label="p value (two-tailed)" value={pText}
              note={significant ? 'significant at α = 0.05' : 'not significant at α = 0.05'}
              tone={significant ? 'ok' : 'warn'} />
        <Stat label="95% CI for b"
              value={`[${trend.slope_ci_low!.toFixed(2)}, ${trend.slope_ci_high!.toFixed(2)}]`}
              note={significant ? 'excludes zero' : 'includes zero'}
              tone={significant ? 'ok' : 'warn'} />
        <Stat label="Residual std. error" value={trend.residual_se!.toFixed(2)}
              note="typical distance from the line" />
        <Stat label="Observations (n)" value={String(trend.days)} note="days in the window" />
        <Stat label="Mean per day" value={trend.mean_per_day!.toFixed(1)}
              note={`range ${trend.min_per_day} – ${trend.max_per_day}`} />
        <Stat label="Total in window" value={Number(trend.total_events).toLocaleString()}
              note="actions recorded" />
      </div>

      <p className="mt-3 text-sm leading-relaxed text-fg-muted">{verdict}</p>
    </Panel>
  )
}

/** One labelled figure in the regression output grid. */
function Stat({ label, value, note, tone }: {
  label: string; value: string; note?: string; tone?: 'ok' | 'warn'
}) {
  return (
    <div className="min-w-0">
      <p className="truncate text-xs uppercase tracking-wide text-fg-subtle" title={label}>{label}</p>
      <p className={clsx('font-mono text-sm font-bold tabular-nums',
        tone === 'ok' ? 'text-accent-400' : tone === 'warn' ? 'text-amber-400' : 'text-fg')}>
        {value}
      </p>
      {note && <p className="truncate text-xs text-fg-faint" title={note}>{note}</p>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pieces — the same shells the account dashboard uses, so the two screens read
// as one system rather than two products.
// ---------------------------------------------------------------------------

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-sm font-bold uppercase tracking-wider text-fg-body">{title}</h2>
      <p className="mt-0.5 text-xs text-fg-subtle">{hint}</p>
    </div>
  )
}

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

function Tile({ label, value, icon: Icon, sub, emphasis, description }: {
  label: string; value: number | undefined; icon: LucideIcon
  sub?: string; emphasis?: boolean
  /** Plain-language explanation of what the figure counts — see StatCard. */
  description?: string
}) {
  const body = (
    <div className={clsx(
      'group/tile relative flex h-full flex-col rounded-xl border bg-surface p-4 shadow-card',
      'transition-[border-color,background-color,box-shadow] duration-150',
      'hover:border-line-strong hover:bg-surface-raised',
      emphasis ? 'border-line border-l-4 border-l-accent-500' : 'border-line',
    )}>
      <span className={clsx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
        'bg-surface-raised text-fg-subtle transition-colors',
        'group-hover/tile:bg-surface-hover group-hover/tile:text-fg-body',
      )}>
        <Icon className="h-4 w-4" />
      </span>
      <p className="mt-3 text-2xl font-bold tabular-nums text-fg">
        {(value ?? 0).toLocaleString()}
      </p>
      <p className="mt-1 text-sm font-medium leading-snug text-fg-muted">{label}</p>
      {sub && <p className="mt-1 text-xs leading-snug text-fg-subtle">{sub}</p>}
      {description && (
        <InfoDot content={description} label={`What "${label}" means`}
                 className="absolute right-2 top-2" />
      )}
    </div>
  )
  return description ? <Tooltip content={description}>{body}</Tooltip> : body
}

/**
 * Horizontal magnitude bars, value written on each row.
 *
 * Direct labels rather than an axis: these breakdowns have few rows with long
 * names, and a reader comparing "UNDER INVESTIGATION 23" to "OPEN 11" should not
 * have to trace a bar back to a tick.
 */
function RankedBars({ data }: { data: StatSlice[] }) {
  const rows = useMemo(() => [...data].sort((a, b) => b.value - a.value), [data])
  const max = Math.max(1, ...rows.map(r => r.value))
  if (rows.length === 0) return <Empty>Nothing recorded yet.</Empty>

  return (
    <div className="-mx-2 space-y-0.5">
      {rows.map(r => (
        <div key={r.name}
             className="group/row rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-raised">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate text-sm text-fg-body">{pretty(r.name)}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-fg">
              {r.value.toLocaleString()}
            </span>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-raised transition-colors group-hover/row:bg-surface-hover">
            <div
              className="h-full rounded-full opacity-90 transition-opacity group-hover/row:opacity-100"
              style={{ width: `${(r.value / max) * 100}%`, background: SINGLE }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * A donut with the total in the hole.
 *
 * A donut rather than a pie because the hole carries the total, which is the
 * figure a reader actually wants, and because comparing arc lengths is easier
 * than comparing wedge areas. The legend is always present and every slice
 * carries its own count, so identity never rests on colour alone.
 */
function Donut({ data, total, totalLabel, colorFor }: {
  data: StatSlice[]
  total?: number
  totalLabel?: string
  colorFor?: (s: StatSlice) => string
}) {
  const rows = useMemo(() => [...data].sort((a, b) => b.value - a.value), [data])
  const ramp = rampFor(rows.length)
  const sum = rows.reduce((a, r) => a + r.value, 0)
  if (rows.length === 0 || sum === 0) return <Empty>Nothing recorded yet.</Empty>

  return (
    <div>
      <div className="relative">
        <ResponsiveContainer width="100%" height={168}>
          <PieChart>
            <Pie data={rows} dataKey="value" nameKey="name"
                 innerRadius={52} outerRadius={78} paddingAngle={2}
                 stroke="none" isAnimationActive={false}>
              {rows.map((r, i) => (
                <Cell key={r.name} fill={colorFor ? colorFor(r) : ramp[i]} />
              ))}
            </Pie>
            <ChartTooltip />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums text-fg">
            {(total ?? sum).toLocaleString()}
          </span>
          {totalLabel && (
            <span className="text-xs uppercase tracking-wide text-fg-subtle">{totalLabel}</span>
          )}
        </div>
      </div>
      {/* No height cap and no inner scroll. A capped legend clipped its last row
          mid-glyph — "COLD 2" showing as a sliver — which reads as a rendering
          fault, and quietly hid categories from a reader who had no reason to
          suspect there were more. The panel is allowed to be as tall as its data;
          the grid row stretches its neighbours to match. */}
      <ul className="-mx-2 mt-3 space-y-0.5">
        {rows.map((r, i) => (
          <li key={r.name}
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-raised">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: colorFor ? colorFor(r) : ramp[i] }} />
            <span className="min-w-0 flex-1 truncate text-sm text-fg-body">{pretty(r.name)}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-fg">
              {r.value.toLocaleString()}
            </span>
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
