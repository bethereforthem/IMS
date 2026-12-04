'use client'
// Right panel, Properties tab: everything about the selected map object.
import { useEffect, useState } from 'react'
import { Copy, Grid3x3, RotateCw, Save, Target, Trash2 } from 'lucide-react'
import clsx from 'clsx'
import { format } from 'date-fns'
import { useTranslation } from '@/components/shared/I18nProvider'
import {
  AFFILIATIONS, AFFILIATION_COLORS, ECHELONS, ROUTE_PURPOSES, SYMBOL_BY_CODE, UNIT_INSTITUTIONS, CLASSIFICATION_COLORS,
} from '@/lib/ops/symbols'
import { formatArea, formatDistance, measureObject } from '@/lib/ops/geometry'
import { toInput, type Classification, type MapObject, type ObjectInput, type Phase } from '@/lib/ops/types'
import type { TranslationKey } from '@/lib/i18n'
import { fromLocalInput, inputCls, labelCls, toLocalInput } from './dialogs'

interface Props {
  object: MapObject | null
  phases: Phase[]
  institutions: string[]
  classifications: Classification[]
  userInstitution: string
  editable: boolean
  onSave(next: ObjectInput): void
  onDelete(): void
  onDuplicate(): void
  onCordons(inner: number, outer: number): void
  onGrid(cellM: number): void
  onRotate(): void
  defaultCordon: { inner: number; outer: number }
}

export function PropertiesPanel(p: Props) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<ObjectInput | null>(null)
  const [inner, setInner] = useState(p.defaultCordon.inner)
  const [outer, setOuter] = useState(p.defaultCordon.outer)
  const [cell, setCell] = useState(100)

  // Reset the form whenever a different object, or a newer save of it, is shown.
  useEffect(() => {
    setDraft(p.object ? toInput(p.object) : null)
  }, [p.object?.id, p.object?.rev]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!p.object || !draft) {
    return <p className="p-4 text-sm text-slate-500">{t('ops.prop.none')}</p>
  }
  const o = p.object
  const ro = !p.editable
  const dirty = JSON.stringify(toInput(o)) !== JSON.stringify(draft)
  const set = (patch: Partial<ObjectInput>) => setDraft({ ...draft, ...patch })
  const setProp = (k: string, v: unknown) => setDraft({ ...draft, properties: { ...draft.properties, [k]: v === '' ? undefined : v } })
  const sym = o.symbol_code ? SYMBOL_BY_CODE[o.symbol_code] : null
  const typeLabel: TranslationKey = sym ? sym.label
    : o.graphic_type ? (`ops.graphic.${o.graphic_type}` as TranslationKey)
    : (`ops.kind.${o.kind}` as TranslationKey)
  const m = measureObject(o)
  const isPoint = o.geometry.type === 'Point' && o.kind === 'symbol'
  const isArea = o.geometry.type === 'Polygon' && o.graphic_type !== 'SEARCH_CELL'
  const canRotate = !ro && (o.geometry.type === 'Polygon' || o.geometry.type === 'LineString')
  const ownInstitution = o.owner_institution === p.userInstitution

  return (
    <div className="space-y-4 p-4 text-sm">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t(typeLabel)}</p>
        {ro && <p className="mt-1 text-xs text-amber-300/80">{t('ops.prop.readOnly')}</p>}
      </div>

      <div>
        <label className={labelCls}>{t('ops.prop.name')}</label>
        <input className={inputCls} value={draft.label ?? ''} maxLength={200} disabled={ro}
          placeholder={o.graphic_type === 'PHASE_LINE' ? 'BLUE' : ''}
          onChange={e => set({ label: e.target.value || null })} />
      </div>

      <div>
        <label className={labelCls}>{t('ops.prop.affiliation')}</label>
        <div className="grid grid-cols-2 gap-1">
          {AFFILIATIONS.map(a => (
            <button key={a} type="button" disabled={ro} onClick={() => set({ affiliation: a })}
              className={clsx('flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs',
                draft.affiliation === a ? 'border-slate-300 bg-slate-800 text-white' : 'border-slate-800 text-slate-400 hover:border-slate-600')}>
              <span className="h-3 w-3 rounded-sm" style={{ background: AFFILIATION_COLORS[a].line }} />
              {t(AFFILIATION_COLORS[a].label)}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className={labelCls}>{t('ops.prop.status')}</label>
        <div className="grid grid-cols-2 gap-1">
          {(['PRESENT', 'PLANNED'] as const).map(s => (
            <button key={s} type="button" disabled={ro} onClick={() => set({ status: s })}
              className={clsx('flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs',
                draft.status === s ? 'border-slate-300 bg-slate-800 text-white' : 'border-slate-800 text-slate-400 hover:border-slate-600')}>
              <span className="w-5 border-t-2 border-slate-200" style={{ borderStyle: s === 'PLANNED' ? 'dashed' : 'solid' }} />
              {t(`ops.objstatus.${s}`)}
            </button>
          ))}
        </div>
      </div>

      {o.symbol_code === 'UNIT' && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>{t('ops.prop.institution')}</label>
            <select className={inputCls} disabled={ro} value={draft.properties.institution ?? 'RNP'}
              onChange={e => setProp('institution', e.target.value)}>
              {UNIT_INSTITUTIONS.map(i => <option key={i} value={i}>{i === 'COMMUNITY' ? t('ops.prop.community') : i}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>{t('ops.prop.echelon')}</label>
            <select className={inputCls} disabled={ro} value={draft.properties.echelon ?? 'SECTION'}
              onChange={e => setProp('echelon', e.target.value)}>
              {ECHELONS.map(x => <option key={x} value={x}>{t(`ops.echelon.${x}`)}</option>)}
            </select>
          </div>
        </div>
      )}

      {o.symbol_code === 'CUSTOM' && (
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <label className={labelCls}>{t('ops.prop.customText')}</label>
            <input className={inputCls} disabled={ro} maxLength={4} value={draft.properties.custom_text ?? ''}
              onChange={e => setProp('custom_text', e.target.value.toUpperCase())} />
          </div>
          <div>
            <label className={labelCls}>{t('ops.prop.color')}</label>
            <input type="color" disabled={ro} className="h-9 w-12 rounded border border-slate-700 bg-slate-950"
              value={draft.properties.custom_color ?? '#ffff80'} onChange={e => setProp('custom_color', e.target.value)} />
          </div>
        </div>
      )}

      {o.kind === 'circle' && (
        <div>
          <label className={labelCls}>{t('ops.prop.radius')}</label>
          <input type="number" min={1} max={200000} step={10} className={inputCls} disabled={ro}
            value={draft.radius_m ?? ''} onChange={e => set({ radius_m: Number(e.target.value) || null })} />
        </div>
      )}

      {o.graphic_type === 'ROUTE' && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelCls}>{t('ops.prop.purpose')}</label>
            <select className={inputCls} disabled={ro} value={draft.properties.purpose ?? 'APPROACH'}
              onChange={e => setProp('purpose', e.target.value)}>
              {ROUTE_PURPOSES.map(x => <option key={x} value={x}>{t(`ops.route.${x}`)}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>{t('ops.prop.routeRole')}</label>
            <select className={inputCls} disabled={ro} value={draft.properties.primary === false ? 'alt' : 'primary'}
              onChange={e => setProp('primary', e.target.value === 'primary')}>
              <option value="primary">{t('ops.route.primary')}</option>
              <option value="alt">{t('ops.route.alternate')}</option>
            </select>
          </div>
        </div>
      )}

      {o.graphic_type === 'SEARCH_CELL' && (
        <label className="flex items-center gap-2 text-slate-200">
          <input type="checkbox" disabled={ro} checked={!!draft.properties.cleared}
            onChange={e => setProp('cleared', e.target.checked || undefined)} />
          {t('ops.prop.cleared')}
        </label>
      )}

      <div>
        <label className={labelCls}>{t('ops.prop.phase')}</label>
        <select className={inputCls} disabled={ro} value={draft.phase_id ?? ''}
          onChange={e => set({ phase_id: e.target.value || null })}>
          <option value="">{t('ops.phase.all')}</option>
          {p.phases.map(ph => <option key={ph.id} value={ph.id}>{ph.ord}. {ph.name}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">
          <label className={labelCls}>{t('ops.prop.units')}</label>
          <input className={inputCls} disabled={ro} maxLength={300} value={draft.properties.assigned_units ?? ''}
            placeholder={t('ops.prop.unitsHint')} onChange={e => setProp('assigned_units', e.target.value)} />
        </div>
        <div className="col-span-2">
          <label className={labelCls}>{t('ops.prop.callSign')}</label>
          <input className={inputCls} disabled={ro} maxLength={40} value={draft.properties.call_sign ?? ''}
            onChange={e => setProp('call_sign', e.target.value.toUpperCase())} />
        </div>
        <div>
          <label className={labelCls}>{t('ops.prop.from')}</label>
          <input type="datetime-local" className={inputCls} disabled={ro} value={toLocalInput(draft.properties.time_from)}
            onChange={e => setProp('time_from', fromLocalInput(e.target.value))} />
        </div>
        <div>
          <label className={labelCls}>{t('ops.prop.to')}</label>
          <input type="datetime-local" className={inputCls} disabled={ro} value={toLocalInput(draft.properties.time_to)}
            onChange={e => setProp('time_to', fromLocalInput(e.target.value))} />
        </div>
      </div>

      <div>
        <label className={labelCls}>{t('ops.prop.notes')}</label>
        <textarea className={inputCls} rows={3} disabled={ro} maxLength={2000} value={draft.properties.notes ?? ''}
          onChange={e => setProp('notes', e.target.value)} />
      </div>

      <div>
        <label className={labelCls}>{t('ops.prop.classification')}</label>
        <select className={inputCls} disabled={ro} value={draft.classification ?? o.classification}
          onChange={e => set({ classification: e.target.value as Classification })}>
          {(p.classifications.includes(o.classification) ? p.classifications : [o.classification, ...p.classifications]).map(c => (
            <option key={c} value={c}>{t(CLASSIFICATION_COLORS[c].label)}</option>
          ))}
        </select>
      </div>

      {ownInstitution && (
        <div>
          <label className={labelCls}>{t('ops.prop.releasable')}</label>
          <label className="mb-1 flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" disabled={ro} checked={draft.releasable_to === null}
              onChange={e => set({ releasable_to: e.target.checked ? null : [] })} />
            {t('ops.prop.releasableAll')}
          </label>
          {draft.releasable_to !== null && (
            <div className="flex flex-wrap gap-2 pl-5">
              {p.institutions.filter(i => i !== p.userInstitution).map(i => (
                <label key={i} className="flex items-center gap-1 text-xs text-slate-300">
                  <input type="checkbox" disabled={ro} checked={draft.releasable_to!.includes(i)}
                    onChange={e => set({
                      releasable_to: e.target.checked ? [...draft.releasable_to!, i] : draft.releasable_to!.filter(x => x !== i),
                    })} />
                  {i}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {(m.lengthM || m.areaM2 || m.radiusM) && (
        <div className="rounded-lg bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300">
          {m.lengthM != null && <div>{t('ops.measure.distance')}: {formatDistance(m.lengthM)}</div>}
          {m.radiusM != null && <div>{t('ops.prop.radius')}: {formatDistance(m.radiusM)}</div>}
          {m.areaM2 != null && <div>{t('ops.measure.area')}: {formatArea(m.areaM2)}</div>}
        </div>
      )}

      {!ro && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!dirty} onClick={() => p.onSave(draft)}
            className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40">
            <Save className="h-3.5 w-3.5" /> {t('ops.save')}
          </button>
          <button type="button" onClick={p.onDuplicate}
            className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800">
            <Copy className="h-3.5 w-3.5" /> {t('ops.prop.duplicate')}
          </button>
          {canRotate && (
            <button type="button" onClick={p.onRotate}
              className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800">
              <RotateCw className="h-3.5 w-3.5" /> {t('ops.prop.rotate')}
            </button>
          )}
          <button type="button" onClick={p.onDelete}
            className="flex items-center gap-1 rounded-lg border border-red-900 px-3 py-1.5 text-xs text-red-300 hover:bg-red-950">
            <Trash2 className="h-3.5 w-3.5" /> {t('ops.prop.delete')}
          </button>
        </div>
      )}

      {!ro && isPoint && (
        <div className="rounded-lg border border-slate-800 p-3">
          <p className="mb-2 flex items-center gap-1 text-xs font-semibold text-slate-300"><Target className="h-3.5 w-3.5" /> {t('ops.prop.addCordons')}</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelCls}>{t('ops.prop.innerRadius')}</label>
              <input type="number" className={inputCls} value={inner} min={10} step={10} onChange={e => setInner(Number(e.target.value))} />
            </div>
            <div>
              <label className={labelCls}>{t('ops.prop.outerRadius')}</label>
              <input type="number" className={inputCls} value={outer} min={30} step={10} onChange={e => setOuter(Number(e.target.value))} />
            </div>
          </div>
          <button type="button" onClick={() => p.onCordons(inner, outer)}
            className="mt-2 w-full rounded-lg border border-blue-700 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-950">
            {t('ops.prop.addCordonsBtn')}
          </button>
        </div>
      )}

      {!ro && isArea && (
        <div className="rounded-lg border border-slate-800 p-3">
          <p className="mb-2 flex items-center gap-1 text-xs font-semibold text-slate-300"><Grid3x3 className="h-3.5 w-3.5" /> {t('ops.prop.splitGrid')}</p>
          <label className={labelCls}>{t('ops.prop.cellSize')}</label>
          <input type="number" className={inputCls} value={cell} min={10} step={10} onChange={e => setCell(Number(e.target.value))} />
          <button type="button" onClick={() => p.onGrid(cell)}
            className="mt-2 w-full rounded-lg border border-blue-700 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-950">
            {t('ops.prop.splitGridBtn')}
          </button>
        </div>
      )}

      <dl className="space-y-1 border-t border-slate-800 pt-3 text-xs text-slate-500">
        <div className="flex justify-between gap-2"><dt>{t('ops.prop.owner')}</dt><dd className="text-slate-300">{o.owner_institution}</dd></div>
        {o.created_at && (
          <div className="flex justify-between gap-2"><dt>{t('ops.prop.created')}</dt>
            <dd className="text-right text-slate-300">{o.created_by_name ?? '—'} · {format(new Date(o.created_at), 'dd MMM HH:mm')}</dd></div>
        )}
        {o.updated_at && o.updated_at !== o.created_at && (
          <div className="flex justify-between gap-2"><dt>{t('ops.prop.updated')}</dt>
            <dd className="text-right text-slate-300">{o.updated_by_name ?? '—'} · {format(new Date(o.updated_at), 'dd MMM HH:mm')}</dd></div>
        )}
      </dl>
    </div>
  )
}
