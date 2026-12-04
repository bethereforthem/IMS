'use client'
// Left toolbar: select, quick symbols, drawing and measuring tools, undo/redo.
// The template's most-used symbols sit directly on the bar, so a common symbol
// is two clicks: pick it, click the map.
import { useState } from 'react'
import {
  MousePointer2, Shapes, Spline, Pentagon, Square, Circle, PenLine, Type, Ruler, Radar, Undo2, Redo2, Flag,
} from 'lucide-react'
import clsx from 'clsx'
import { useTranslation } from '@/components/shared/I18nProvider'
import { SYMBOLS, SYMBOL_BY_CODE, SYMBOL_CATEGORIES, GRAPHICS, AFFILIATION_COLORS } from '@/lib/ops/symbols'
import { SymbolIcon } from './SymbolIcon'
import type { Tool } from './OpsMap'
import type { TranslationKey } from '@/lib/i18n'

interface Props {
  tool: Tool
  setTool(t: Tool): void
  palette: string[]
  canEdit: boolean
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  onUndo(): void
  onRedo(): void
}

function same(a: Tool, b: Tool): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function Toolbar(p: Props) {
  const { t } = useTranslation()
  const [flyout, setFlyout] = useState<'symbols' | 'graphics' | null>(null)

  const Btn = ({ tool, icon: Icon, label, keyHint, disabled }: {
    tool: Tool; icon: React.ComponentType<{ className?: string }>; label: TranslationKey; keyHint?: string; disabled?: boolean
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => { setFlyout(null); p.setTool(same(p.tool, tool) ? { type: 'select' } : tool) }}
      title={`${t(label)}${keyHint ? ` (${keyHint})` : ''}`}
      aria-label={t(label)}
      aria-pressed={same(p.tool, tool)}
      className={clsx(
        'flex h-10 w-10 items-center justify-center rounded-lg transition disabled:cursor-not-allowed disabled:opacity-30',
        same(p.tool, tool) ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white',
      )}
    >
      <Icon className="h-5 w-5" />
    </button>
  )

  const Sep = () => <div className="my-1 h-px w-8 bg-slate-800" />

  return (
    <div className="relative h-full w-14 shrink-0 border-r border-slate-800 bg-slate-900">
    <div className="flex h-full flex-col items-center gap-1 overflow-y-auto py-2">
      <Btn tool={{ type: 'select' }} icon={MousePointer2} label="ops.tool.select" keyHint="V" />
      {p.canEdit && (
        <>
          <Sep />
          {p.palette.map(code => {
            const def = SYMBOL_BY_CODE[code]
            if (!def) return null
            const tool: Tool = { type: 'place', symbol: code }
            return (
              <button key={code} type="button"
                onClick={() => { setFlyout(null); p.setTool(same(p.tool, tool) ? { type: 'select' } : tool) }}
                title={t(def.label)} aria-label={t(def.label)} aria-pressed={same(p.tool, tool)}
                className={clsx('flex h-10 w-10 items-center justify-center rounded-lg',
                  same(p.tool, tool) ? 'bg-blue-600/40 ring-2 ring-blue-500' : 'hover:bg-slate-800')}>
                <SymbolIcon code={code} affiliation={def.affiliation} status="PRESENT" institution="RNP" size={30} />
              </button>
            )
          })}
          <button type="button" onClick={() => setFlyout(f => (f === 'symbols' ? null : 'symbols'))}
            title={`${t('ops.tool.symbols')} (P)`} aria-label={t('ops.tool.symbols')}
            className={clsx('flex h-10 w-10 items-center justify-center rounded-lg', flyout === 'symbols' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800')}>
            <Shapes className="h-5 w-5" />
          </button>
          <Sep />
          <button type="button" onClick={() => setFlyout(f => (f === 'graphics' ? null : 'graphics'))}
            title={t('ops.tool.graphics')} aria-label={t('ops.tool.graphics')}
            className={clsx('flex h-10 w-10 items-center justify-center rounded-lg',
              flyout === 'graphics' || (p.tool.type === 'draw' && p.tool.graphic) ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800')}>
            <Flag className="h-5 w-5" />
          </button>
          <Btn tool={{ type: 'draw', kind: 'line' }} icon={Spline} label="ops.tool.line" keyHint="L" />
          <Btn tool={{ type: 'draw', kind: 'polygon' }} icon={Pentagon} label="ops.tool.polygon" keyHint="A" />
          <Btn tool={{ type: 'draw', kind: 'rectangle' }} icon={Square} label="ops.tool.rectangle" keyHint="R" />
          <Btn tool={{ type: 'draw', kind: 'circle' }} icon={Circle} label="ops.tool.circle" keyHint="C" />
          <Btn tool={{ type: 'freehand' }} icon={PenLine} label="ops.tool.freehand" keyHint="F" />
          <Btn tool={{ type: 'text' }} icon={Type} label="ops.tool.text" keyHint="T" />
        </>
      )}
      <Sep />
      <Btn tool={{ type: 'measure' }} icon={Ruler} label="ops.tool.measure" keyHint="M" />
      <Btn tool={{ type: 'rings' }} icon={Radar} label="ops.tool.rings" keyHint="N" />
      {p.canEdit && (
        <>
          <Sep />
          <button type="button" onClick={p.onUndo} disabled={!p.canUndo}
            title={`${t('ops.tool.undo')}${p.undoLabel ? `: ${p.undoLabel}` : ''} (Ctrl+Z)`} aria-label={t('ops.tool.undo')}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-30">
            <Undo2 className="h-5 w-5" />
          </button>
          <button type="button" onClick={p.onRedo} disabled={!p.canRedo}
            title={`${t('ops.tool.redo')}${p.redoLabel ? `: ${p.redoLabel}` : ''} (Ctrl+Y)`} aria-label={t('ops.tool.redo')}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-30">
            <Redo2 className="h-5 w-5" />
          </button>
        </>
      )}
    </div>

      {flyout === 'symbols' && (
        <div className="absolute left-full top-2 z-[1500] ml-2 max-h-[calc(100%-1rem)] w-80 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-2xl">
          {SYMBOL_CATEGORIES.map(cat => (
            <div key={cat.key} className="mb-3">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t(cat.label)}</p>
              <div className="grid grid-cols-4 gap-1">
                {SYMBOLS.filter(s => s.category === cat.key).map(s => (
                  <button key={s.code} type="button"
                    onClick={() => { setFlyout(null); p.setTool({ type: 'place', symbol: s.code }) }}
                    className="flex flex-col items-center gap-0.5 rounded-lg p-1.5 text-center hover:bg-slate-800"
                    title={t(s.label)}>
                    <SymbolIcon code={s.code} affiliation={s.affiliation} status="PRESENT" institution="RNP" size={32} />
                    <span className="line-clamp-2 text-[10px] leading-tight text-slate-300">{t(s.label)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {flyout === 'graphics' && (
        <div className="absolute left-full top-2 z-[1500] ml-2 w-64 rounded-xl border border-slate-700 bg-slate-900 p-2 shadow-2xl">
          {GRAPHICS.map(g => (
            <button key={g.type} type="button"
              onClick={() => { setFlyout(null); p.setTool({ type: 'draw', kind: g.kind, graphic: g.type }) }}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm text-slate-200 hover:bg-slate-800">
              <span className="inline-block h-0 w-6 border-t-[3px]"
                style={{ borderColor: AFFILIATION_COLORS[g.affiliation].line, borderStyle: g.type === 'NO_GO' ? 'double' : 'solid' }} />
              {t(g.label)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
