'use client'
// Operations: the list, and "New operation" from a template.
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import clsx from 'clsx'
import { formatDistanceToNow } from 'date-fns'
import { Plus, Loader2, Map as MapIcon } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { hasPermission } from '@/lib/rbac'
import { apiErrorMessage } from '@/lib/api'
import { useTranslation } from '@/components/shared/I18nProvider'
import { opsApi } from '@/lib/ops/api'
import { TEMPLATES, TEMPLATE_ORDER } from '@/lib/ops/templates'
import { CLASSIFICATION_COLORS } from '@/lib/ops/symbols'
import type { Classification, OpStatus, OpType, Operation, OpsInstitution } from '@/lib/ops/types'
import { SymbolIcon } from '@/components/ops/SymbolIcon'
import {
  ClassificationPicker, InstitutionPicker, Modal, fromLocalInput, ghostBtn, inputCls, labelCls, primaryBtn,
} from '@/components/ops/dialogs'

const STATUSES: (OpStatus | 'ALL')[] = ['ALL', 'DRAFT', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'COMPLETED', 'ARCHIVED']

export default function OperationsPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [ops, setOps] = useState<Operation[] | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<OpStatus | 'ALL'>('ALL')
  const [creating, setCreating] = useState(false)
  const canPlan = !!user && hasPermission(user.role, 'ops:plan')

  useEffect(() => {
    setOps(null)
    opsApi.list(status === 'ALL' ? undefined : status)
      .then(r => { setOps(r.data.operations); setError('') })
      .catch(e => { setOps([]); setError(apiErrorMessage(e, t('ops.loadFailed'))) })
  }, [status, t])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">{t('ops.title')}</h1>
          <p className="mt-0.5 text-sm text-slate-400">{t('ops.subtitle')}</p>
        </div>
        {canPlan && (
          <button type="button" onClick={() => setCreating(true)} className={clsx(primaryBtn, 'flex items-center gap-1.5')}>
            <Plus className="h-4 w-4" /> {t('ops.new')}
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1">
        {STATUSES.map(s => (
          <button key={s} type="button" onClick={() => setStatus(s)}
            className={clsx('rounded-full px-3 py-1 text-xs', status === s ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-300 hover:bg-slate-800')}>
            {s === 'ALL' ? t('ops.filter.all') : t(`ops.status.${s}`)}
          </button>
        ))}
      </div>

      {error && <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 px-4 py-3 text-sm text-amber-200">{error}</div>}

      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        {ops === null ? (
          <p className="flex items-center gap-2 p-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />{t('ops.loading')}</p>
        ) : ops.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <MapIcon className="mx-auto mb-2 h-8 w-8 text-slate-700" />
            {t('ops.empty')}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-950/60 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">{t('ops.col.codeName')}</th>
                <th className="px-4 py-2">{t('ops.col.type')}</th>
                <th className="px-4 py-2">{t('ops.col.status')}</th>
                <th className="hidden px-4 py-2 md:table-cell">{t('ops.col.lead')}</th>
                <th className="hidden px-4 py-2 md:table-cell">{t('ops.col.classification')}</th>
                <th className="hidden px-4 py-2 sm:table-cell">{t('ops.col.updated')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {ops.map(o => (
                <tr key={o.id} className="hover:bg-slate-800/50">
                  <td className="px-4 py-2.5">
                    <Link href={`/operations/${o.id}`} className="font-semibold text-blue-300 hover:underline">{o.code_name}</Link>
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">{t(`ops.type.${o.op_type}`)}</td>
                  <td className="px-4 py-2.5 text-slate-200">{t(`ops.status.${o.status}`)}</td>
                  <td className="hidden px-4 py-2.5 text-slate-300 md:table-cell">
                    {o.lead_institution}{o.participating_institutions.length > 0 && <span className="text-slate-500"> + {o.participating_institutions.join(', ')}</span>}
                  </td>
                  <td className="hidden px-4 py-2.5 md:table-cell">
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase"
                      style={{ background: CLASSIFICATION_COLORS[o.classification].bg, color: CLASSIFICATION_COLORS[o.classification].fg }}>
                      {t(CLASSIFICATION_COLORS[o.classification].label)}
                    </span>
                  </td>
                  <td className="hidden px-4 py-2.5 text-slate-500 sm:table-cell">{formatDistanceToNow(new Date(o.updated_at), { addSuffix: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && <CreateDialog onClose={() => setCreating(false)} />}
    </div>
  )
}

function CreateDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation()
  const router = useRouter()
  const [type, setType] = useState<OpType>('CORDON_SEARCH')
  const [codeName, setCodeName] = useState('')
  const [partners, setPartners] = useState<OpsInstitution[]>([])
  const [classifications, setClassifications] = useState<Classification[]>(['UNCLASSIFIED', 'CONFIDENTIAL'])
  const [institutions, setInstitutions] = useState<OpsInstitution[]>(['RNP', 'RIB', 'RDF', 'NISS', 'RCS'])
  const [lead, setLead] = useState('')
  const [classification, setClassification] = useState<Classification>('CONFIDENTIAL')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [mission, setMission] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    opsApi.meta().then(r => {
      setClassifications(r.data.classifications)
      setInstitutions(r.data.institutions)
      setLead(r.data.institution)
      if (!r.data.classifications.includes('CONFIDENTIAL')) setClassification(r.data.classifications.at(-1) ?? 'UNCLASSIFIED')
    }).catch(() => {})
  }, [])

  const tpl = TEMPLATES[type]
  const phaseNames = useMemo(() => tpl.phases.map(k => t(k)), [tpl, t])

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const { data } = await opsApi.create({
        code_name: codeName.trim(),
        op_type: type,
        participating_institutions: partners,
        classification,
        mission: mission.trim() || undefined,
        starts_at: fromLocalInput(start),
        ends_at: fromLocalInput(end),
        phases: phaseNames,
        checklist: tpl.checklist.filter(c => !c.rule).map(c => c.key),
      })
      router.push(`/operations/${data.operation.id}`)
    } catch (e) {
      setError(apiErrorMessage(e, t('ops.saveFailedGeneric')))
      setBusy(false)
    }
  }

  return (
    <Modal title={t('ops.create.title')} onClose={onClose} wide>
      <p className={labelCls}>{t('ops.create.template')}</p>
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        {TEMPLATE_ORDER.map(k => (
          <button key={k} type="button" onClick={() => setType(k)}
            className={clsx('rounded-lg border p-2.5 text-left', type === k ? 'border-blue-500 bg-blue-600/15' : 'border-slate-800 hover:border-slate-600')}>
            <div className="mb-1 flex gap-0.5">
              {TEMPLATES[k].palette.slice(0, 3).map(c => <SymbolIcon key={c} code={c} affiliation={c === 'OBJECTIVE' || c === 'SUSPECT_LKP' || c === 'VEHICLE_OI' ? 'HOSTILE' : 'FRIEND'} status="PRESENT" institution={lead || 'RNP'} size={22} />)}
            </div>
            <p className="text-xs font-semibold text-slate-100">{t(`ops.type.${k}`)}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{t(`ops.typedesc.${k}`)}</p>
          </button>
        ))}
      </div>

      <div className="space-y-4">
        <div>
          <label className={labelCls}>{t('ops.create.codeName')}</label>
          <input className={inputCls} value={codeName} maxLength={120} autoFocus
            placeholder={t('ops.create.codeNameHint')} onChange={e => setCodeName(e.target.value.toUpperCase())} />
        </div>
        <div>
          <label className={labelCls}>{t('ops.create.partners')} <span className="text-slate-600">({t('ops.create.leadIs', { lead: lead || '—' })})</span></label>
          <InstitutionPicker all={institutions} lead={lead} value={partners} onChange={setPartners} />
        </div>
        <div>
          <label className={labelCls}>{t('ops.create.classification')}</label>
          <ClassificationPicker options={classifications} value={classification} onChange={setClassification} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls}>{t('ops.create.start')}</label>
            <input type="datetime-local" className={inputCls} value={start} onChange={e => setStart(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>{t('ops.create.end')}</label>
            <input type="datetime-local" className={inputCls} value={end} onChange={e => setEnd(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls}>{t('ops.create.mission')}</label>
          <textarea className={inputCls} rows={2} maxLength={4000} value={mission} onChange={e => setMission(e.target.value)} />
        </div>
        <div className="rounded-lg bg-slate-950 px-3 py-2 text-xs text-slate-400">
          <span className="font-semibold text-slate-300">{t('ops.create.phasesPreview')}:</span> {phaseNames.join(' → ')}
        </div>
      </div>

      {error && <p className="mt-3 rounded bg-red-950/50 px-3 py-2 text-sm text-red-200">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className={ghostBtn} onClick={onClose}>{t('ops.cancel')}</button>
        <button className={primaryBtn} disabled={busy || codeName.trim().length < 2} onClick={() => void submit()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t('ops.create.submit')}
        </button>
      </div>
    </Modal>
  )
}
