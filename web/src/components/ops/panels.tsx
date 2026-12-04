'use client'
// Right-panel tabs other than Properties, and the coordinate bar.
import { useEffect, useState } from 'react'
import { CheckSquare, Square, Eye, RotateCcw, Search, Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import { useTranslation } from '@/components/shared/I18nProvider'
import { api, apiErrorMessage } from '@/lib/api'
import { AFFILIATIONS, AFFILIATION_COLORS } from '@/lib/ops/symbols'
import { formatLatLng, formatUtm, parseCoordinate, toMgrs, toUtm } from '@/lib/ops/coords'
import type { ChecklistRow } from '@/lib/ops/templates'
import type { VersionInfo } from '@/lib/ops/types'
import type { TranslationKey } from '@/lib/i18n'
import { BASE_MAPS, type LayerKey, type LayerState } from './OpsMap'
import { SymbolIcon } from './SymbolIcon'
import { inputCls } from './dialogs'

// ── Layers + legend ───────────────────────────────────────────────────────────

const OVERLAYS: { key: LayerKey; label: TranslationKey }[] = [
  { key: 'symbols',  label: 'ops.layer.symbols' },
  { key: 'areas',    label: 'ops.layer.areas' },
  { key: 'graphics', label: 'ops.layer.graphics' },
  { key: 'routes',   label: 'ops.layer.routes' },
  { key: 'labels',   label: 'ops.layer.labels' },
]

export function LayersPanel({ layers, setLayers, baseMap, setBaseMap }: {
  layers: LayerState; setLayers(l: LayerState): void; baseMap: string; setBaseMap(b: string): void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-5 p-4 text-sm">
      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('ops.layer.base')}</h3>
        <div className="grid grid-cols-2 gap-1">
          {BASE_MAPS.map(b => (
            <button key={b.name} type="button" onClick={() => setBaseMap(b.name)}
              className={clsx('rounded-lg border px-2 py-1.5 text-xs',
                baseMap === b.name ? 'border-blue-500 bg-blue-600/20 text-blue-100' : 'border-slate-800 text-slate-300 hover:border-slate-600')}>
              {t(b.key)}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('ops.layer.overlays')}</h3>
        <div className="space-y-2">
          {OVERLAYS.map(o => (
            <div key={o.key} className="flex items-center gap-2">
              <label className="flex flex-1 items-center gap-2 text-slate-200">
                <input type="checkbox" checked={layers[o.key].on}
                  onChange={e => setLayers({ ...layers, [o.key]: { ...layers[o.key], on: e.target.checked } })} />
                {t(o.label)}
              </label>
              <input type="range" min={0.2} max={1} step={0.1} value={layers[o.key].opacity}
                aria-label={`${t(o.label)} — ${t('ops.layer.opacity')}`}
                className="w-20 accent-blue-500"
                onChange={e => setLayers({ ...layers, [o.key]: { ...layers[o.key], opacity: Number(e.target.value) } })} />
            </div>
          ))}
          <label className="flex items-center gap-2 text-slate-200">
            <input type="checkbox" checked={layers.grid} onChange={e => setLayers({ ...layers, grid: e.target.checked })} />
            {t('ops.layer.grid')} <span className="text-xs text-slate-500">(G)</span>
          </label>
        </div>
      </section>

      <Legend />
    </div>
  )
}

export function Legend() {
  const { t } = useTranslation()
  return (
    <section>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('ops.legend.title')}</h3>
      <div className="space-y-1.5">
        {AFFILIATIONS.map(a => (
          <div key={a} className="flex items-center gap-2 text-xs text-slate-300">
            <SymbolIcon code="CUSTOM" customText=" " affiliation={a} status="PRESENT" size={22} />
            <span className="h-0 w-5 border-t-[3px]" style={{ borderColor: AFFILIATION_COLORS[a].line }} />
            {t(AFFILIATION_COLORS[a].label)}
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1 text-xs text-slate-300">
          <span className="w-8 border-t-2 border-slate-200" /> {t('ops.legend.solid')}
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span className="w-8 border-t-2 border-dashed border-slate-200" /> {t('ops.legend.dashed')}
        </div>
      </div>
    </section>
  )
}

// ── Checklist ────────────────────────────────────────────────────────────────

export function ChecklistPanel({ rows, editable, onToggle }: {
  rows: ChecklistRow[]; editable: boolean; onToggle(key: string, done: boolean): void
}) {
  const { t } = useTranslation()
  const done = rows.filter(r => r.done).length
  return (
    <div className="p-4 text-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('ops.check.title')}</h3>
        <span className="font-mono text-xs text-slate-400">{done}/{rows.length}</span>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div className="h-full bg-green-500 transition-all" style={{ width: `${rows.length ? (100 * done) / rows.length : 0}%` }} />
      </div>
      <ul className="space-y-1">
        {rows.map(r => {
          const Icon = r.done ? CheckSquare : Square
          return (
            <li key={r.key}>
              <button type="button" disabled={r.auto || !editable} onClick={() => onToggle(r.key, !r.done)}
                className={clsx('flex w-full items-start gap-2 rounded px-1 py-1 text-left',
                  !r.auto && editable && 'hover:bg-slate-800')}>
                <Icon className={clsx('mt-0.5 h-4 w-4 shrink-0', r.done ? 'text-green-400' : 'text-slate-500')} />
                <span className={clsx(r.done ? 'text-slate-400 line-through decoration-slate-600' : 'text-slate-200')}>
                  {t(r.label)}
                  {r.auto && <span className="ml-1 text-[10px] text-slate-500">· {t('ops.check.auto')}</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ── History ──────────────────────────────────────────────────────────────────

/** Human wording for the change codes the backend stores. */
export function changeLabel(t: (k: TranslationKey, v?: Record<string, string | number>) => string, change: string): string {
  if (change === 'operation.create') return t('ops.change.create')
  if (change === 'operation.update') return t('ops.change.details')
  if (change === 'phases.update') return t('ops.change.phases')
  if (change === 'object.save') return t('ops.change.objectSave')
  if (change === 'object.delete') return t('ops.change.objectDelete')
  if (change.startsWith('restore:')) return t('ops.change.restore', { v: change.slice(8) })
  if (change.startsWith('status:')) {
    const to = change.split('->')[1] ?? ''
    return t('ops.change.status', { status: t(`ops.status.${to}` as TranslationKey) })
  }
  const m = change.match(/^objects\.(save|delete):(\d+)(?:,delete:(\d+))?$/)
  if (m) return t('ops.change.objects', { n: Number(m[2]) + Number(m[3] ?? 0) })
  return change
}

export function HistoryPanel({ versions, loading, current, canRestore, onView, onRestore }: {
  versions: VersionInfo[]; loading: boolean; current: number; canRestore: boolean
  onView(v: number): void; onRestore(v: number): void
}) {
  const { t } = useTranslation()
  if (loading && versions.length === 0) {
    return <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />{t('ops.loading')}</p>
  }
  return (
    <ol className="divide-y divide-slate-800 text-sm">
      {versions.map(v => (
        <li key={v.version} className="px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs text-slate-400">v{v.version}</span>
            {v.is_amendment && (
              <span className="rounded bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                {t('ops.hist.amendment', { n: v.amendment_no ?? '' })}
              </span>
            )}
            <span className="ml-auto text-[11px] text-slate-500">{format(new Date(v.created_at), 'dd MMM HH:mm')}</span>
          </div>
          <p className="text-slate-200">{changeLabel(t, v.change)}</p>
          <p className="text-xs text-slate-500">{v.created_by_name ?? '—'}</p>
          {v.reason && <p className="mt-0.5 text-xs italic text-slate-400">“{v.reason}”</p>}
          {v.version !== current && (
            <div className="mt-1 flex gap-3">
              <button type="button" onClick={() => onView(v.version)} className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300">
                <Eye className="h-3 w-3" /> {t('ops.hist.view')}
              </button>
              {canRestore && (
                <button type="button" onClick={() => onRestore(v.version)} className="flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300">
                  <RotateCcw className="h-3 w-3" /> {t('ops.hist.restore')}
                </button>
              )}
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

// ── Coordinates: cursor readout + go-to ──────────────────────────────────────

export function CursorReadout({ lat, lng }: { lat: number; lng: number }) {
  let utm = '', grid = ''
  try { utm = formatUtm(toUtm(lat, lng)); grid = toMgrs(lat, lng, 5) } catch { /* outside UTM coverage */ }
  return (
    <div className="pointer-events-none flex flex-wrap gap-x-4 gap-y-0.5 rounded-md bg-slate-950/85 px-3 py-1 font-mono text-[11px] text-slate-200 shadow">
      <span>{formatLatLng(lat, lng)}</span>
      {utm && <span className="text-slate-400">UTM {utm}</span>}
      {grid && <span className="text-amber-200">MGRS {grid}</span>}
    </div>
  )
}

export function GoTo({ onGo }: { onGo(lat: number, lng: number, label: string): void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [results, setResults] = useState<{ name: string; lat: number; lng: number }[]>([])
  useEffect(() => { setMsg('') }, [q])

  const go = async () => {
    const text = q.trim()
    if (!text) return
    const c = parseCoordinate(text)
    if (c) { onGo(c.lat, c.lng, text); setResults([]); return }
    setBusy(true)
    try {
      const { data } = await api.get<{ results: { name: string; lat: number; lng: number }[] }>('/geo/search', { params: { q: text } })
      const list = data.results ?? []
      if (list.length === 0) setMsg(t('ops.coord.notFound', { q: text }))
      else if (list.length === 1) { onGo(list[0].lat, list[0].lng, list[0].name); setResults([]) }
      else setResults(list.slice(0, 6))
    } catch (e) {
      setMsg(apiErrorMessage(e, t('ops.coord.notFound', { q: text })))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="w-72">
      <form onSubmit={e => { e.preventDefault(); void go() }} className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/90 px-2 shadow">
        {busy ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> : <Search className="h-4 w-4 text-slate-400" />}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('ops.coord.goto')}
          className={clsx(inputCls, 'border-0 bg-transparent px-1 py-1.5 focus:ring-0')} />
      </form>
      {msg && <p className="mt-1 rounded bg-slate-950/90 px-2 py-1 text-xs text-amber-300">{msg}</p>}
      {results.length > 0 && (
        <ul className="mt-1 overflow-hidden rounded-lg border border-slate-700 bg-slate-950/95 text-xs">
          {results.map((r, i) => (
            <li key={i}>
              <button type="button" className="block w-full px-2 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                onClick={() => { onGo(r.lat, r.lng, r.name); setResults([]) }}>
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
