'use client'
// The operation's committed field units: live GPS trackers, whether each is inside
// the area of interest, and committing or withdrawing your institution's trackers.
import { useState } from 'react'
import clsx from 'clsx'
import toast from 'react-hot-toast'
import { formatDistanceToNow } from 'date-fns'
import { Car, LocateFixed, Plus, User, X } from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { apiErrorMessage } from '@/lib/api'
import {
  STATE_COLOR, trackerName, trackerState, trackingApi, type OperationTrackers,
} from '@/lib/tracking/api'

export function UnitsPanel({ opId, data, onChange, onLocate }: {
  opId: string
  data: OperationTrackers | null
  onChange(d: OperationTrackers): void
  onLocate(lat: number, lng: number): void
}) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState('')
  if (!data) return <p className="p-3 text-xs text-slate-500">{t('ops.loading')}</p>

  const run = async (fn: () => Promise<{ data: OperationTrackers }>) => {
    try { onChange((await fn()).data) } catch (e) { toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric'))) }
  }
  const none = new Set<string>()

  return (
    <div className="space-y-3 p-3">
      <p className="text-[11px] text-slate-400">{t('trk.units.intro')}</p>

      {data.trackers.length === 0 ? (
        <p className="text-xs text-slate-500">{t('trk.units.none')}</p>
      ) : (
        <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800">
          {data.trackers.map(({ device: d, outside_aoi }) => {
            const state = trackerState(d, none)
            return (
              <li key={d.id} className="flex items-center gap-2 px-2.5 py-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATE_COLOR[state] }} />
                {d.kind === 'VEHICLE' ? <Car className="h-4 w-4 shrink-0 text-slate-400" /> : <User className="h-4 w-4 shrink-0 text-slate-400" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-100">{trackerName(d)}</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {d.device_code} · {d.institution} · {t(`trk.state.${state}`)}
                    {d.last_fix_at && ` · ${formatDistanceToNow(new Date(d.last_fix_at), { addSuffix: true })}`}
                  </p>
                  {outside_aoi && <p className="text-[11px] font-semibold text-red-400">{t('trk.units.outside')}</p>}
                </div>
                {d.last_lat != null && (
                  <button type="button" title={t('trk.units.locate')} aria-label={t('trk.units.locate')}
                    onClick={() => onLocate(d.last_lat!, d.last_lng!)} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
                    <LocateFixed className="h-3.5 w-3.5" />
                  </button>
                )}
                {data.can_assign && (
                  <button type="button" title={t('trk.units.remove')} aria-label={t('trk.units.remove')}
                    onClick={() => void run(() => trackingApi.unassign(opId, d.id))}
                    className="rounded p-1 text-slate-500 hover:bg-red-950 hover:text-red-300">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {data.can_assign && (
        data.assignable.length === 0 ? (
          <p className="text-[11px] text-slate-500">{t('trk.units.noneToAdd')}</p>
        ) : (
          <div className="flex gap-2">
            <select value={adding} onChange={e => setAdding(e.target.value)} aria-label={t('trk.units.add')}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200">
              <option value="">{t('trk.units.pick')}</option>
              {data.assignable.map(d => <option key={d.id} value={d.id}>{trackerName(d)} · {d.device_code}</option>)}
            </select>
            <button type="button" disabled={!adding}
              onClick={() => void run(() => trackingApi.assign(opId, adding)).then(() => setAdding(''))}
              className={clsx('flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50')}>
              <Plus className="h-3.5 w-3.5" /> {t('trk.units.add')}
            </button>
          </div>
        )
      )}
    </div>
  )
}
