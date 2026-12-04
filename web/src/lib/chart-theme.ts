'use client'
import { useMemo } from 'react'
import { useTheme } from '@/components/shared/ThemeProvider'
import type { ResolvedTheme } from '@/lib/theme'

/**
 * chart-theme.ts — chart chrome for both themes.
 *
 * Recharts takes its grid, axis and tooltip colours as inline `style` objects
 * and SVG attributes, so no stylesheet can re-theme a chart after render. Every
 * dashboard had these hexes pasted in (#1e293b grids, #0f172a tooltips…), which
 * is why charts were the one part of the UI that could not follow the theme.
 * They read from here instead.
 *
 * Values are literals rather than `var(--c-…)` lookups because SVG presentation
 * attributes and inline styles are resolved by Recharts in JS, and a
 * getComputedStyle round-trip would need an extra paint after every switch.
 */

export interface ChartTheme {
  /** Cartesian grid lines. */
  grid: string
  /** Axis lines and ticks. */
  axis: string
  /** Tick label text. */
  label: string
  /** Hover cursor band / crosshair. */
  cursor: string
  /** Ready-made props for <Tooltip />. */
  tooltip: {
    contentStyle: React.CSSProperties
    labelStyle: React.CSSProperties
    itemStyle: React.CSSProperties
  }
  /**
   * Categorical series colours, ordered. Mid-scale hues that hold up on both a
   * near-black and a white plot area, so a series keeps its identity across a
   * theme switch — operators recognise "the amber line", and it must not become
   * a different line in light mode.
   */
  series: string[]
  /** Semantic series colours for status breakdowns. */
  status: {
    critical: string; high: string; medium: string; low: string
    ok: string; info: string; neutral: string
  }
}

const THEMES: Record<ResolvedTheme, ChartTheme> = {
  dark: {
    grid: '#1e293b',
    axis: '#64748b',
    label: '#94a3b8',
    cursor: 'rgba(51,65,85,0.45)',
    tooltip: {
      contentStyle: {
        background: '#0f172a',
        border: '1px solid #334155',
        borderRadius: 8,
        color: '#e2e8f0',
        boxShadow: '0 10px 30px -8px rgba(0,0,0,0.7)',
      },
      labelStyle: { color: '#f1f5f9', fontWeight: 600 },
      itemStyle: { color: '#cbd5e1' },
    },
    series: ['#3b82f6', '#f59e0b', '#22c55e', '#a855f7', '#ef4444', '#06b6d4', '#ec4899', '#84cc16'],
    status: {
      critical: '#ef4444', high: '#f97316', medium: '#f59e0b', low: '#3b82f6',
      ok: '#22c55e', info: '#06b6d4', neutral: '#64748b',
    },
  },
  light: {
    grid: '#e2e8f0',
    axis: '#64748b',
    label: '#475569',
    cursor: 'rgba(148,163,184,0.25)',
    tooltip: {
      contentStyle: {
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: 8,
        color: '#0f172a',
        boxShadow: '0 10px 30px -8px rgba(15,23,42,0.18)',
      },
      labelStyle: { color: '#0f172a', fontWeight: 600 },
      itemStyle: { color: '#334155' },
    },
    // Same hues, one step deeper: a #22c55e line on white is thin and pale,
    // and these charts are read at a glance from across a control room.
    series: ['#2563eb', '#d97706', '#16a34a', '#9333ea', '#dc2626', '#0891b2', '#db2777', '#65a30d'],
    status: {
      critical: '#dc2626', high: '#ea580c', medium: '#d97706', low: '#2563eb',
      ok: '#16a34a', info: '#0891b2', neutral: '#64748b',
    },
  },
}

export function getChartTheme(theme: ResolvedTheme): ChartTheme {
  return THEMES[theme]
}

/** Chart chrome for the active theme. Re-renders the chart on a theme switch. */
export function useChartTheme(): ChartTheme {
  const { theme } = useTheme()
  return useMemo(() => getChartTheme(theme), [theme])
}

// ─── Node/link graph and map plots ───────────────────────────────────────────

/**
 * Colours for the intelligence graph and the map plot.
 *
 * These are separate from ChartTheme because they are consumed as *SVG
 * presentation attributes* and 2D-canvas fill styles, neither of which resolve
 * `var()`. Everything the graph draws therefore has to be selected in JS.
 */
export interface GraphTheme {
  /** Page colour behind the graph: also the text halo and the export backdrop. */
  bg: string
  edge: string
  edgeActive: string
  /** Inferred (shared-identifier) links, kept visually distinct from direct ones. */
  edgeInferred: string
  edgeInferredActive: string
  edgeLabel: string
  edgeLabelInferred: string
  arrow: string
  /** Outline separating a node from whatever it overlaps. */
  nodeOutline: string
  /** Text drawn on top of a saturated node fill. */
  onNode: string
  selectRing: string
  label: string
  labelSub: string
  labelFaint: string
  /** Redacted nodes: present in the graph, contents withheld. */
  restrictedFill: string
  restrictedStroke: string
  restrictedFg: string
  grid: string
}

const GRAPH: Record<ResolvedTheme, GraphTheme> = {
  dark: {
    bg: '#020617',
    edge: '#334155', edgeActive: '#94a3b8',
    edgeInferred: '#78350f', edgeInferredActive: '#f59e0b',
    edgeLabel: '#cbd5e1', edgeLabelInferred: '#fbbf24',
    arrow: '#475569',
    nodeOutline: '#0f172a', onNode: '#0f172a', selectRing: '#e2e8f0',
    label: '#e2e8f0', labelSub: '#94a3b8', labelFaint: '#64748b',
    restrictedFill: '#1e293b', restrictedStroke: '#64748b', restrictedFg: '#94a3b8',
    grid: '#1e293b',
  },
  light: {
    bg: '#ffffff',
    edge: '#cbd5e1', edgeActive: '#475569',
    edgeInferred: '#fcd34d', edgeInferredActive: '#d97706',
    edgeLabel: '#334155', edgeLabelInferred: '#b45309',
    arrow: '#94a3b8',
    // Node fills are the same saturated entity colours in both themes, so the
    // glyph on them stays dark; only the halo separating node from page flips.
    nodeOutline: '#ffffff', onNode: '#0f172a', selectRing: '#0f172a',
    label: '#0f172a', labelSub: '#475569', labelFaint: '#64748b',
    restrictedFill: '#e2e8f0', restrictedStroke: '#64748b', restrictedFg: '#475569',
    grid: '#e2e8f0',
  },
}

export function getGraphTheme(theme: ResolvedTheme): GraphTheme {
  return GRAPH[theme]
}

export function useGraphTheme(): GraphTheme {
  const { theme } = useTheme()
  return useMemo(() => getGraphTheme(theme), [theme])
}
