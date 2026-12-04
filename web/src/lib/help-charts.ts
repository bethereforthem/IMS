/**
 * help-charts.ts — the assistant's second answer type: a chart drawn from the
 * operator's own data.
 *
 * Usage questions are answered from the knowledge base. Questions that ask for
 * NUMBERS about the register — "cases by month", "alerts by severity" — are
 * answered by reading the same /api/v1 endpoints the dashboards read and
 * aggregating here, in the browser. Nothing is modelled or predicted: the
 * chart is a count of records the operator is already cleared to see, scoped
 * by those endpoints' own institution filters. That is what makes it safe to
 * offer offline — no network beyond the app itself, no external service, and
 * no chance of a language model inventing a statistic.
 *
 * Intent matching is the same scoring as lib/help-knowledge: lower-case,
 * accent-free keywords, phrase beats single word, best score wins.
 */
import { api } from '@/lib/api'
import {
  ALERT_SEVERITY, CASE_STATUS, SUSPECT_STATUS,
  type Glossary,
} from '@/lib/glossary'
import { matchWithKeywords, normaliseQuestion } from './help-knowledge'
import type { TranslationKey } from '@/lib/i18n'

export type HelpChartType = 'bar' | 'line' | 'pie'
/** How the bars/slices are coloured: semantic sets come from chart-theme. */
export type HelpPalette = 'series' | 'severity' | 'caseStatus' | 'suspectStatus'

export interface HelpChartSpec {
  chartType: HelpChartType
  /** Axis caption / chart heading, translated at render. */
  titleKey: TranslationKey
  labels: string[]
  values: number[]
  palette: HelpPalette
  /**
   * The raw enum code behind each label, when the label was translated from
   * one. Colours are keyed by CODE, not by position: an intent drops zero
   * counts, and colouring "LOW" with MEDIUM's colour because MEDIUM was
   * absent would misstate the chart.
   */
  codes?: string[]
  /** Horizontal bars suit long labels (districts, categories). */
  horizontal?: boolean
}

export interface HelpChartContext {
  t: (key: TranslationKey) => string
  /** Intl locale string, e.g. 'fr-RW' — month names must follow the operator. */
  intlLocale: string
}

export interface HelpChartIntent {
  id: string
  keywords: string[]
  /** Fetch + aggregate into a spec. Throws when the data cannot be read. */
  load: (ctx: HelpChartContext) => Promise<HelpChartSpec>
}

// ── Fetching ────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>

/**
 * Page through a list endpoint until `total` is reached or `maxPages` is hit.
 *
 * Page size differs per endpoint on purpose: /api/v1/alerts caps its window at
 * 100 rows, and asking it for 200 would leave a 100-row hole between pages.
 */
async function fetchAll(path: string, key: string, pageSize: number, maxPages = 6): Promise<Row[]> {
  const rows: Row[] = []
  for (let page = 1; page <= maxPages; page++) {
    const { data } = await api.get(path, { params: { page, page_size: pageSize } })
    const batch = (data?.[key] ?? []) as Row[]
    rows.push(...batch)
    const total = typeof data?.total === 'number' ? data.total : rows.length
    if (batch.length === 0 || rows.length >= total) break
  }
  return rows
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const dateOf = (r: Row): string => str(r.incident_date) || str(r.created_at) || ''

/**
 * The register said 403 — the operator's role may not read this table
 * (SYSTEM_ADMIN, for instance, administers accounts and is deliberately not
 * given `cases:read`). Not an error to swallow: it is an answer the assistant
 * must relay rather than dress up as a failure.
 */
export function isChartForbidden(e: unknown): boolean {
  if (e && typeof e === 'object' && (e as { name?: string }).name === 'ChartForbidden') return true
  const status = (e as { response?: { status?: number } })?.response?.status
  return status === 403
}

function chartForbidden(): never {
  const err = new Error('chart forbidden') as Error & { name: string }
  err.name = 'ChartForbidden'
  throw err
}

interface StatRow { name: string; value: number }

/**
 * `/admin/statistics` — the aggregate view every authenticated operator who
 * passes its own check can read, and the fallback when a role cannot read the
 * underlying register row by row. Same numbers, coarser grain.
 */
async function statsEntries(
  key: 'cases_by_category' | 'cases_by_status' | 'alerts_by_severity' | 'suspects_by_status',
  first: unknown,
): Promise<[string, number][]> {
  if (!isChartForbidden(first)) throw first
  const { data } = await api.get('/admin/statistics')
  const rows = (data?.[key] ?? []) as StatRow[]
  if (rows.length === 0) chartForbidden()
  return rows.map(r => [r.name, r.value])
}

function countBy(rows: Row[], keyOf: (r: Row) => string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const k = keyOf(row)
    if (!k) continue
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return counts
}

function sortedEntries(counts: Map<string, number>, order?: string[], limit?: number) {
  if (order) {
    const ordered = order
      .map(k => [k, counts.get(k) ?? 0] as [string, number])
      .filter(([, n]) => n > 0)
    const used = new Set(order)
    const extras = [...counts.entries()]
      .filter(([k]) => !used.has(k))
      .sort((a, b) => b[1] - a[1])
    return limit ? [...ordered, ...extras].slice(0, limit) : [...ordered, ...extras]
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  return limit ? sorted.slice(0, limit) : sorted
}

function withGlossaryLabels(entries: [string, number][], glossary: Glossary,
                             fallback: (code: string) => string, t: (k: TranslationKey) => string) {
  return {
    codes: entries.map(([code]) => code),
    labels: entries.map(([code]) => {
      const key = glossary[code]
      return key ? t(key) : fallback(code)
    }),
    values: entries.map(([, n]) => n),
  }
}

/** `Musanze District, Northern Province` -> `Musanze`. Empty when unparseable. */
function districtOf(locationName: string): string {
  if (!locationName) return ''
  const first = locationName.split(',')[0].trim()
  return first.replace(/\s+District$/i, '').trim()
}

const plain = (code: string) => code.replace(/_/g, ' ')

const MONTHS = 12

function lastMonthKeys(): string[] {
  const keys: string[] = []
  const now = new Date()
  for (let i = MONTHS - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return keys
}

function monthLabel(key: string, intlLocale: string): string {
  const [y, m] = key.split('-').map(Number)
  return new Intl.DateTimeFormat(intlLocale, { month: 'short', year: '2-digit' })
    .format(new Date(y, m - 1, 1))
}

// ── The intents ─────────────────────────────────────────────────────────────

export const HELP_CHART_INTENTS: HelpChartIntent[] = [
  {
    id: 'casesByMonth',
    keywords: [
      'cases by month', 'cases over time', 'cases per month', 'monthly cases',
      'case trend', 'how many cases', 'trend of cases', 'last 12 months',
      'affaires par mois', 'cas par mois', 'evolution des cas',
      'ibice ku mezi', 'igihe cy ibice',
    ],
    load: async ({ intlLocale }) => {
      const cases = await fetchAll('/cases', 'cases', 200, 6)
      const keys = lastMonthKeys()
      const counts = countBy(cases, r => dateOf(r).slice(0, 7))
      return {
        chartType: 'line',
        titleKey: 'help.chart.casesByMonth',
        labels: keys.map(k => monthLabel(k, intlLocale)),
        values: keys.map(k => counts.get(k) ?? 0),
        palette: 'series',
      }
    },
  },
  {
    id: 'casesByDistrict',
    keywords: [
      'cases by district', 'where are cases', 'most cases', 'top districts',
      'cases by province', 'hotspots', 'crime map', 'which district',
      'districts with', 'ou les cas', 'par district', 'aha ibice',
    ],
    load: async () => {
      const cases = await fetchAll('/cases', 'cases', 200, 6)
      const counts = countBy(cases, r => districtOf(str(r.location_name)))
      const top = sortedEntries(counts, undefined, 10).reverse()
      return {
        chartType: 'bar',
        titleKey: 'help.chart.casesByDistrict',
        labels: top.map(([d]) => d),
        values: top.map(([, n]) => n),
        palette: 'series',
        horizontal: true,
      }
    },
  },
  {
    id: 'casesByCategory',
    keywords: [
      'cases by category', 'by category', 'crime types', 'crime type',
      'category breakdown', 'which crimes', 'most common crime',
      'types of crime', 'par categorie', 'type de crime', 'ibyo bitera',
    ],
    load: async ({ t }) => {
      let entries: [string, number][]
      try {
        const cases = await fetchAll('/cases', 'cases', 200, 6)
        entries = sortedEntries(countBy(cases, r => str(r.category) || 'OTHER'))
      } catch (e) {
        entries = await statsEntries('cases_by_category', e)
      }
      return {
        chartType: 'bar',
        titleKey: 'help.chart.casesByCategory',
        labels: entries.map(([c]) => plain(c)),
        values: entries.map(([, n]) => n),
        palette: 'series',
        horizontal: true,
      }
    },
  },
  {
    id: 'casesByStatus',
    keywords: [
      'cases by status', 'open cases', 'closed cases', 'how many open',
      'status breakdown', 'case status', 'par statut', 'affaires ouvertes',
      'ibicewigize',
    ],
    load: async ({ t }) => {
      let entries: [string, number][]
      try {
        const cases = await fetchAll('/cases', 'cases', 200, 6)
        entries = sortedEntries(countBy(cases, r => str(r.status) || 'OPEN'))
      } catch (e) {
        entries = await statsEntries('cases_by_status', e)
      }
      entries = sortedEntries(new Map(entries),
        ['OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION', 'CLOSED'])
      const { codes, labels, values } = withGlossaryLabels(entries, CASE_STATUS, plain, t)
      return {
        chartType: 'bar',
        titleKey: 'help.chart.casesByStatus',
        codes, labels, values,
        palette: 'caseStatus',
      }
    },
  },
  {
    id: 'alertsBySeverity',
    keywords: [
      'alerts by severity', 'severity breakdown', 'critical alerts',
      'alerts by level', 'how many alerts', 'alert count',
      'par gravite', 'alertes par', 'imyanya abereka',
    ],
    load: async ({ t }) => {
      let entries: [string, number][]
      try {
        const alerts = await fetchAll('/alerts', 'alerts', 100, 10)
        entries = sortedEntries(countBy(alerts, r => str(r.severity) || 'MEDIUM'))
      } catch (e) {
        entries = await statsEntries('alerts_by_severity', e)
      }
      entries = sortedEntries(new Map(entries), ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'])
      const { codes, labels, values } = withGlossaryLabels(entries, ALERT_SEVERITY, plain, t)
      return {
        chartType: 'pie',
        titleKey: 'help.chart.alertsBySeverity',
        codes, labels, values,
        palette: 'severity',
      }
    },
  },
  {
    id: 'suspectsByStatus',
    keywords: [
      'suspects by status', 'suspects breakdown', 'how many suspects',
      'wanted suspects', 'in custody', 'suspect count', 'by suspect status',
      'par statut suspect', 'abanyepfatwa',
    ],
    load: async ({ t }) => {
      let entries: [string, number][]
      try {
        const suspects = await fetchAll('/suspects', 'suspects', 200, 6)
        entries = sortedEntries(countBy(suspects, r => str(r.status) || 'ACTIVE'))
      } catch (e) {
        entries = await statsEntries('suspects_by_status', e)
      }
      const { codes, labels, values } = withGlossaryLabels(entries, SUSPECT_STATUS, plain, t)
      return {
        chartType: 'bar',
        titleKey: 'help.chart.suspectsByStatus',
        codes, labels, values,
        palette: 'suspectStatus',
      }
    },
  },
]

/** Best-scoring chart intent for a question, or null. */
export function matchChartIntent(question: string): HelpChartIntent | null {
  return matchWithKeywords(normaliseQuestion(question), HELP_CHART_INTENTS)
}
