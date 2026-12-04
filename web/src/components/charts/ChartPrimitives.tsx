'use client'
import {
  CartesianGrid, XAxis, YAxis, Tooltip, Legend,
  PolarGrid, PolarAngleAxis, PolarRadiusAxis,
} from 'recharts'
import { useChartTheme } from '@/lib/chart-theme'

/**
 * Themed Recharts chrome.
 *
 * Recharts renders grids, axes and tooltips from props — SVG attributes and
 * inline style objects — so a stylesheet cannot reach them and every dashboard
 * had the same greys pasted in by hand. These wrappers forward every prop
 * through to the real component and then apply the active theme's colours on
 * top, which means a chart written as
 *
 *     <ChartGrid /> <ChartXAxis dataKey="week" /> <ChartTooltip />
 *
 * follows the theme with no further thought. Only chrome is themed here —
 * series colours stay with the chart, since they carry meaning.
 *
 * The theme is applied *after* the spread so it wins over a stale literal;
 * callers that genuinely need a one-off colour should pass it to the plain
 * Recharts component instead.
 *
 * ── Why every wrapper carries a `displayName` ──────────────────────────────
 *
 * Recharts does not render its children as ordinary React elements. A chart
 * inspects them, decides which are axes, grids, tooltips and series, and then
 * renders each itself — and it identifies them by the component's `displayName`,
 * through `findAllByType`. A wrapper's displayName is its own name, so to
 * Recharts `<ChartXAxis/>` was not an axis at all: it was an unknown child,
 * silently dropped.
 *
 * The result was that EVERY Cartesian chart in this application rendered with no
 * axes whatsoever — no ticks, no scale, no labels — on the account dashboard and
 * everywhere else, for as long as these wrappers have existed. The charts drew
 * their marks, which is why it read as a styling choice rather than a fault.
 *
 * Borrowing the real component's displayName is what makes the wrapper visible
 * to that machinery. It is load-bearing, not cosmetic — deleting these four
 * lines makes every axis in the system disappear again, silently.
 */

type GridProps = Omit<React.ComponentProps<typeof CartesianGrid>, 'ref'>
export function ChartGrid(props: GridProps) {
  const t = useChartTheme()
  return <CartesianGrid strokeDasharray="3 3" {...props} stroke={t.grid} />
}

type XProps = Omit<React.ComponentProps<typeof XAxis>, 'ref'>
export function ChartXAxis({ tick, ...props }: XProps) {
  const t = useChartTheme()
  const base = typeof tick === 'object' && tick !== null ? tick : {}
  return (
    <XAxis
      tickLine={false}
      {...props}
      stroke={t.axis}
      tick={{ fontSize: 12, ...base, fill: t.label }}
    />
  )
}

type YProps = Omit<React.ComponentProps<typeof YAxis>, 'ref'>
export function ChartYAxis({ tick, ...props }: YProps) {
  const t = useChartTheme()
  const base = typeof tick === 'object' && tick !== null ? tick : {}
  return (
    <YAxis
      tickLine={false}
      {...props}
      stroke={t.axis}
      tick={{ fontSize: 12, ...base, fill: t.label }}
    />
  )
}

// See the class comment: Recharts finds its children by displayName. Without
// these, none of the wrapped chrome is recognised and none of it renders.
ChartGrid.displayName = CartesianGrid.displayName
ChartXAxis.displayName = XAxis.displayName
ChartYAxis.displayName = YAxis.displayName

// ...and the displayName alone is not enough.
//
// Recharts reads an axis's configuration off the ELEMENT it found — `xAxisId`,
// `type`, `orientation`, `allowDuplicatedCategory` and the rest. Those normally
// arrive from `XAxis.defaultProps`, which React applies to `<XAxis>`, not to a
// wrapper around it. With the displayName fixed but the defaults missing, the
// axis registered under `xAxisId: undefined` while every series still asked for
// `0`, and Recharts threw:
//
//   Invariant failed: Specifying a(n) xAxisId requires a corresponding xAxisId
//   on the targeted graphical component Line
//
// Borrowing the real defaults makes the element Recharts inspects identical to
// the one it expects. React 18 still honours defaultProps on function
// components; if this project moves to React 19, which ignores them, these
// wrappers must instead default the ids inside the function body.
// Only the axes need this. CartesianGrid carries no ids Recharts must match, and
// its type does not declare defaultProps at all.
ChartXAxis.defaultProps = XAxis.defaultProps
ChartYAxis.defaultProps = YAxis.defaultProps

type TooltipProps = Omit<React.ComponentProps<typeof Tooltip>, 'ref'>
export function ChartTooltip(props: TooltipProps) {
  const t = useChartTheme()
  return (
    <Tooltip
      cursor={{ fill: t.cursor, stroke: t.cursor }}
      {...props}
      contentStyle={{ ...t.tooltip.contentStyle, ...(props.contentStyle ?? {}) }}
      labelStyle={{ ...t.tooltip.labelStyle, ...(props.labelStyle ?? {}) }}
      itemStyle={{ ...t.tooltip.itemStyle, ...(props.itemStyle ?? {}) }}
    />
  )
}

type LegendProps = Omit<React.ComponentProps<typeof Legend>, 'ref'>
export function ChartLegend({ wrapperStyle, ...props }: LegendProps) {
  const t = useChartTheme()
  return (
    <Legend
      {...props}
      wrapperStyle={{ fontSize: 13, ...(wrapperStyle ?? {}), color: t.label }}
    />
  )
}

ChartTooltip.displayName = Tooltip.displayName
ChartLegend.displayName = Legend.displayName

type PolarGridProps = Omit<React.ComponentProps<typeof PolarGrid>, 'ref'>
export function ChartPolarGrid(props: PolarGridProps) {
  const t = useChartTheme()
  return <PolarGrid {...props} stroke={t.grid} />
}

type PolarAngleProps = Omit<React.ComponentProps<typeof PolarAngleAxis>, 'ref'>
export function ChartPolarAngleAxis({ tick, ...props }: PolarAngleProps) {
  const t = useChartTheme()
  const base = typeof tick === 'object' && tick !== null ? tick : {}
  return <PolarAngleAxis {...props} tick={{ fontSize: 12, ...base, fill: t.label }} />
}

type PolarRadiusProps = Omit<React.ComponentProps<typeof PolarRadiusAxis>, 'ref'>
export function ChartPolarRadiusAxis({ tick, ...props }: PolarRadiusProps) {
  const t = useChartTheme()
  const base = typeof tick === 'object' && tick !== null ? tick : {}
  return (
    <PolarRadiusAxis
      {...props}
      stroke={t.grid}
      tick={{ fontSize: 12, ...base, fill: t.label }}
    />
  )
}

ChartPolarGrid.displayName = PolarGrid.displayName
ChartPolarAngleAxis.displayName = PolarAngleAxis.displayName
ChartPolarRadiusAxis.displayName = PolarRadiusAxis.displayName
