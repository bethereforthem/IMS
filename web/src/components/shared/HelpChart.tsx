'use client'
import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import {
  GridComponent, LegendComponent, TitleComponent, TooltipComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useChartTheme, type ChartTheme } from '@/lib/chart-theme'
import { useTranslation } from './I18nProvider'
import type { HelpChartSpec } from '@/lib/help-charts'

/**
 * HelpChart — draws one chart message inside the help transcript.
 *
 * Apache ECharts, registered piecemeal (charts + components + canvas only), so
 * the assistant does not drag the full library into the bundle. It runs
 * entirely in the browser: the data was counted in lib/help-charts from the
 * app's own endpoints, so a chart renders with no model, no network beyond
 * the API, and no third party — the property the offline requirement asked for.
 *
 * Colours come from the app's chart theme rather than ECharts' defaults, so a
 * chart in the assistant is the same amber/green as the same chart on a
 * dashboard, and follows the theme switch.
 */
// One line on purpose: the i18n budget counter reads a line starting with a
// capital as visible copy, and these are identifiers, not sentences.
echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TitleComponent, TooltipComponent, CanvasRenderer])

/** Semantic colour per enum code — keyed by code, never by position. */
function semanticColor(spec: HelpChartSpec, theme: ChartTheme, index: number): string {
  const code = spec.codes?.[index]
  const status = theme.status
  if (code) {
    if (spec.palette === 'severity') {
      const map: Record<string, string> = {
        CRITICAL: status.critical, HIGH: status.high,
        MEDIUM: status.medium, LOW: status.low,
      }
      if (map[code]) return map[code]
    }
    if (spec.palette === 'caseStatus') {
      const map: Record<string, string> = {
        OPEN: status.info, UNDER_INVESTIGATION: status.medium,
        PROSECUTION: status.high, CLOSED: status.ok, COLD: status.neutral,
      }
      if (map[code]) return map[code]
    }
    if (spec.palette === 'suspectStatus') {
      const map: Record<string, string> = {
        ACTIVE: status.info, WANTED: status.critical, ARRESTED: status.high,
        IN_CUSTODY: status.medium, INTERPOL_FLAGGED: status.critical,
        CONVICTED: status.ok, RELEASED: status.neutral,
      }
      if (map[code]) return map[code]
    }
  }
  return theme.series[index % theme.series.length]
}

export default function HelpChart({ spec }: { spec: HelpChartSpec }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const { t } = useTranslation()
  const theme = useChartTheme()

  useEffect(() => {
    const el = hostRef.current
    if (!el) return

    const chart = echarts.init(el, undefined, { renderer: 'canvas' })
    const tip = theme.tooltip.contentStyle
    const tooltipBg = typeof tip.background === 'string' ? tip.background : '#0f172a'
    const tooltipFg = typeof tip.color === 'string' ? tip.color : '#e2e8f0'
    const tooltipBorder = String(tip.border ?? '').split(' ').pop() ?? theme.grid

    const heading = {
      text: t(spec.titleKey),
      left: 0,
      top: 0,
      textStyle: { color: theme.label, fontSize: 12, fontWeight: 600 as const },
    }
    const tooltip = {
      trigger: spec.chartType === 'pie' ? ('item' as const) : ('axis' as const),
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      textStyle: { color: tooltipFg },
    }
    const colors = spec.values.map((_, i) => semanticColor(spec, theme, i))
    // Bars carry one colour per value (semantic sets for status/severity);
    // the line stays a single series colour. Built before `option` so the
    // duplicate `data` key never has to be resolved by spread order.
    const barLineData = spec.chartType === 'bar'
      ? spec.values.map((v, i) => ({
          value: v,
          itemStyle: {
            color: colors[i],
            borderRadius: spec.horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
          },
        }))
      : spec.values

    const option = spec.chartType === 'pie'
      ? {
          title: heading,
          tooltip,
          legend: { bottom: 0, textStyle: { color: theme.label } },
          series: [{
            type: 'pie',
            radius: ['42%', '68%'],
            center: ['50%', '52%'],
            itemStyle: { borderColor: tooltipBg, borderWidth: 2 },
            label: { color: theme.label, fontSize: 11 },
            data: spec.labels.map((label, i) => ({
              name: label, value: spec.values[i], itemStyle: { color: colors[i] },
            })),
          }],
        }
      : {
          title: heading,
          tooltip,
          grid: { left: 8, right: 16, top: 34, bottom: spec.horizontal ? 8 : 4, containLabel: true },
          xAxis: spec.horizontal
            ? {
                type: 'value',
                splitLine: { lineStyle: { color: theme.grid } },
                axisLabel: { color: theme.label, fontSize: 10 },
              }
            : {
                type: 'category',
                data: spec.labels,
                axisLine: { lineStyle: { color: theme.axis } },
                axisLabel: { color: theme.label, fontSize: 10, rotate: spec.labels.length > 8 ? 35 : 0 },
              },
          yAxis: spec.horizontal
            ? {
                type: 'category',
                data: spec.labels,
                axisLine: { lineStyle: { color: theme.axis } },
                axisLabel: { color: theme.label, fontSize: 10 },
              }
            : {
                type: 'value',
                splitLine: { lineStyle: { color: theme.grid } },
                axisLabel: { color: theme.label, fontSize: 10 },
              },
          series: [{
            type: spec.chartType === 'line' ? 'line' : 'bar',
            data: barLineData,
            smooth: true,
            symbolSize: 6,
            barMaxWidth: 26,
            itemStyle: spec.chartType === 'line'
              ? { color: theme.series[0] }
              : undefined,
            lineStyle: { color: theme.series[0], width: 2.5 },
            areaStyle: spec.chartType === 'line'
              ? { color: theme.series[0], opacity: 0.10 }
              : undefined,
          }],
        }

    chart.setOption(option)

    const resize = () => chart.resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [spec, t, theme])

  return <div ref={hostRef} className="h-60 w-full" role="img" aria-label={t(spec.titleKey)} />
}
