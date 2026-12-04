'use client'
// Small modal dialogs for the operations workspace.
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import type { Classification, Operation, OpsInstitution, Phase } from '@/lib/ops/types'
import { CLASSIFICATION_COLORS } from '@/lib/ops/symbols'

export function Modal({ title, onClose, children, wide = false }: {
  title: string; onClose(): void; children: React.ReactNode; wide?: boolean
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal aria-label={title}>
      <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[90vh] overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl`}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  )
}

export const inputCls = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-600 focus:border-blue-500 focus:outline-none'
export const labelCls = 'mb-1 block text-xs font-medium text-slate-400'
export const primaryBtn = 'rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50'
export const ghostBtn = 'rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800'

/** Ask for a free-text reason. Resolves null if cancelled. */
export function ReasonDialog({ title, message, initial = '', onDone }: {
  title: string; message: string; initial?: string; onDone(reason: string | null): void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  const ok = text.trim().length >= 3
  return (
    <Modal title={title} onClose={() => onDone(null)}>
      <p className="mb-3 text-sm text-slate-300">{message}</p>
      <textarea
        ref={ref}
        value={text}
        onChange={e => setText(e.target.value)}
        rows={3}
        maxLength={2000}
        className={inputCls}
        placeholder={t('ops.reason.placeholder')}
        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ok) onDone(text.trim()) }}
      />
      <div className="mt-4 flex justify-end gap-2">
        <button className={ghostBtn} onClick={() => onDone(null)}>{t('ops.cancel')}</button>
        <button className={primaryBtn} disabled={!ok} onClick={() => onDone(text.trim())}>{t('ops.reason.ok')}</button>
      </div>
    </Modal>
  )
}

type PhaseDraft = Pick<Phase, 'id' | 'name' | 'starts_at' | 'ends_at' | 'description'>

export function PhasesDialog({ phases, onSave, onClose }: {
  phases: Phase[]; onSave(p: PhaseDraft[]): Promise<void>; onClose(): void
}) {
  const { t } = useTranslation()
  const [list, setList] = useState<PhaseDraft[]>(phases.map(p => ({ ...p })))
  const [busy, setBusy] = useState(false)
  const move = (i: number, d: number) => setList(l => {
    const n = [...l]
    const j = i + d
    if (j < 0 || j >= n.length) return l
    ;[n[i], n[j]] = [n[j], n[i]]
    return n
  })
  return (
    <Modal title={t('ops.phase.edit')} onClose={onClose}>
      <div className="space-y-2">
        {list.map((p, i) => (
          <div key={p.id} className="flex items-center gap-2">
            <span className="w-6 text-right font-mono text-xs text-slate-500">{i + 1}</span>
            <input className={inputCls} value={p.name} maxLength={120}
              onChange={e => setList(l => l.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
            <button className="p-1 text-slate-400 hover:text-white disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Up"><ArrowUp className="h-4 w-4" /></button>
            <button className="p-1 text-slate-400 hover:text-white disabled:opacity-30" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Down"><ArrowDown className="h-4 w-4" /></button>
            <button className="p-1 text-slate-400 hover:text-red-400" onClick={() => setList(l => l.filter((_, k) => k !== i))} aria-label={t('ops.prop.delete')}><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button
          className="mt-1 flex items-center gap-1 text-sm text-blue-400 hover:text-blue-300 disabled:opacity-40"
          disabled={list.length >= 20}
          onClick={() => setList(l => [...l, { id: crypto.randomUUID(), name: t('ops.phase.defaultName', { n: l.length + 1 }), starts_at: null, ends_at: null, description: null }])}
        >
          <Plus className="h-4 w-4" /> {t('ops.phase.add')}
        </button>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className={ghostBtn} onClick={onClose}>{t('ops.cancel')}</button>
        <button className={primaryBtn} disabled={busy || list.some(p => !p.name.trim())}
          onClick={async () => { setBusy(true); try { await onSave(list) } finally { setBusy(false) } }}>
          {t('ops.save')}
        </button>
      </div>
    </Modal>
  )
}

/** ISO string ⇄ <input type="datetime-local"> value, in local time. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export function fromLocalInput(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export interface DetailsValue {
  code_name: string
  participating_institutions: OpsInstitution[]
  classification: Classification
  mission: string
  starts_at: string | null
  ends_at: string | null
}

export function InstitutionPicker({ all, lead, value, onChange }: {
  all: OpsInstitution[]; lead: string; value: OpsInstitution[]; onChange(v: OpsInstitution[]): void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {all.filter(i => i !== lead).map(i => {
        const on = value.includes(i)
        return (
          <button key={i} type="button"
            onClick={() => onChange(on ? value.filter(x => x !== i) : [...value, i])}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${on ? 'border-blue-500 bg-blue-600/20 text-blue-200' : 'border-slate-700 text-slate-400 hover:border-slate-500'}`}>
            {i}
          </button>
        )
      })}
    </div>
  )
}

export function ClassificationPicker({ options, value, onChange }: {
  options: Classification[]; value: Classification; onChange(v: Classification): void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(c => {
        const col = CLASSIFICATION_COLORS[c]
        const on = c === value
        return (
          <button key={c} type="button" onClick={() => onChange(c)}
            className={`rounded px-3 py-1 text-xs font-bold uppercase tracking-wide ${on ? '' : 'opacity-40 hover:opacity-70'}`}
            style={{ background: col.bg, color: col.fg }}>
            {t(col.label)}
          </button>
        )
      })}
    </div>
  )
}

export function DetailsDialog({ op, institutions, classifications, onSave, onClose }: {
  op: Operation
  institutions: OpsInstitution[]
  classifications: Classification[]
  onSave(v: DetailsValue): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const [v, setV] = useState<DetailsValue>({
    code_name: op.code_name,
    participating_institutions: op.participating_institutions,
    classification: op.classification,
    mission: op.mission ?? '',
    starts_at: op.starts_at,
    ends_at: op.ends_at,
  })
  const [busy, setBusy] = useState(false)
  return (
    <Modal title={t('ops.details.title')} onClose={onClose} wide>
      <div className="space-y-4">
        <div>
          <label className={labelCls}>{t('ops.create.codeName')}</label>
          <input className={inputCls} value={v.code_name} maxLength={120} onChange={e => setV({ ...v, code_name: e.target.value })} />
        </div>
        <div>
          <label className={labelCls}>{t('ops.create.partners')}</label>
          <InstitutionPicker all={institutions} lead={op.lead_institution} value={v.participating_institutions}
            onChange={x => setV({ ...v, participating_institutions: x })} />
        </div>
        <div>
          <label className={labelCls}>{t('ops.create.classification')}</label>
          <ClassificationPicker options={classifications.length ? classifications : [op.classification]}
            value={v.classification} onChange={x => setV({ ...v, classification: x })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls}>{t('ops.create.start')}</label>
            <input type="datetime-local" className={inputCls} value={toLocalInput(v.starts_at)}
              onChange={e => setV({ ...v, starts_at: fromLocalInput(e.target.value) })} />
          </div>
          <div>
            <label className={labelCls}>{t('ops.create.end')}</label>
            <input type="datetime-local" className={inputCls} value={toLocalInput(v.ends_at)}
              onChange={e => setV({ ...v, ends_at: fromLocalInput(e.target.value) })} />
          </div>
        </div>
        <div>
          <label className={labelCls}>{t('ops.create.mission')}</label>
          <textarea className={inputCls} rows={4} maxLength={4000} value={v.mission} onChange={e => setV({ ...v, mission: e.target.value })} />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className={ghostBtn} onClick={onClose}>{t('ops.cancel')}</button>
        <button className={primaryBtn} disabled={busy || v.code_name.trim().length < 2}
          onClick={async () => { setBusy(true); try { await onSave(v) } finally { setBusy(false) } }}>
          {t('ops.save')}
        </button>
      </div>
    </Modal>
  )
}
