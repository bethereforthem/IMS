'use client'
// Side panels for the live tracker page: SOS queue, device list, device detail,
// and registering a tracker.
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import toast from 'react-hot-toast'
import { formatDistanceToNow } from 'date-fns'
import {
  AlertOctagon, BatteryMedium, Car, Check, Copy, KeyRound, Loader2, Power, Route, Search, Signal, User,
} from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { apiErrorMessage } from '@/lib/api'
import { Modal, ghostBtn, inputCls, labelCls, primaryBtn } from '@/components/ops/dialogs'
import {
  STATE_COLOR, trackerName, trackerState, trackingApi, type Provisioned, type SosAlert, type TrackerDevice,
  type TrackerKind, type TrackerOfficer, type TrackerState,
} from '@/lib/tracking/api'

const ago = (iso: string | null) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true }) : '—')

// ── SOS queue ─────────────────────────────────────────────────────────────

export function SosQueue({ sos, canHandle, onChanged, onLocate }: {
  sos: SosAlert[]; canHandle: boolean; onChanged(): void; onLocate(deviceId: string): void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [resolving, setResolving] = useState<SosAlert | null>(null)
  const open = sos.filter(s => s.status !== 'RESOLVED')
  if (open.length === 0) return null

  const ack = async (s: SosAlert) => {
    setBusy(s.id)
    try { await trackingApi.acknowledge(s.id); toast.success(t('trk.sos.acked')); onChanged() }
    catch (e) { toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric'))) }
    finally { setBusy(null) }
  }

  return (
    <section className="border-b border-red-900/60 bg-red-950/40">
      <h2 className="flex items-center gap-2 px-3 py-2 text-xs font-bold uppercase tracking-wide text-red-200">
        <AlertOctagon className="h-4 w-4 animate-pulse" /> {t('trk.sos.title', { n: open.length })}
      </h2>
      <ul className="divide-y divide-red-900/40">
        {open.map(s => (
          <li key={s.id} className="space-y-1.5 px-3 py-2">
            <button type="button" onClick={() => onLocate(s.device_id)} className="block w-full text-left">
              <p className="text-sm font-semibold text-white">{s.officer_name ?? s.vehicle_plate ?? s.device_label ?? s.device_code}</p>
              <p className="text-[11px] text-red-200/80">
                {s.device_code} · {s.institution} · {ago(s.triggered_at)}
                {s.battery_pct != null && ` · ${t('trk.battery', { n: s.battery_pct })}`}
              </p>
              {s.lat == null && <p className="text-[11px] text-amber-300">{t('trk.sos.noPosition')}</p>}
              {s.nearby && s.nearby.length > 0 && (
                <p className="text-[11px] text-slate-300">
                  {t('trk.sos.nearby')}: {s.nearby.map(n => `${n.label ?? n.device_code} (${Math.round(n.distance_m)} m)`).join(', ')}
                </p>
              )}
            </button>
            <div className="flex items-center gap-2">
              {s.status === 'OPEN' ? (
                canHandle && (
                  <button type="button" disabled={busy === s.id} onClick={() => void ack(s)}
                    className="rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50">
                    {t('trk.sos.ack')}
                  </button>
                )
              ) : (
                <span className="text-[11px] text-amber-200">{t('trk.sos.ackedBy', { name: s.acknowledged_by_name ?? '—' })}</span>
              )}
              {canHandle && (
                <button type="button" onClick={() => setResolving(s)} className="text-xs text-slate-300 hover:text-white">
                  {t('trk.sos.resolve')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {resolving && <ResolveDialog sos={resolving} onClose={() => setResolving(null)} onDone={() => { setResolving(null); onChanged() }} />}
    </section>
  )
}

function ResolveDialog({ sos, onClose, onDone }: { sos: SosAlert; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    try { await trackingApi.resolve(sos.id, text.trim()); toast.success(t('trk.sos.resolved')); onDone() }
    catch (e) { toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric'))); setBusy(false) }
  }
  return (
    <Modal title={t('trk.sos.resolveTitle', { name: sos.officer_name ?? sos.device_code })} onClose={onClose}>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={1000} className={inputCls}
        placeholder={t('trk.sos.resolvePlaceholder')} autoFocus />
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onClose}>{t('ops.cancel')}</button>
        <button type="button" className={primaryBtn} disabled={busy || text.trim().length < 3} onClick={() => void submit()}>
          {t('trk.sos.resolve')}
        </button>
      </div>
    </Modal>
  )
}

// ── Device list ───────────────────────────────────────────────────────────

const STATE_ORDER: TrackerState[] = ['sos', 'online', 'stale', 'offline', 'off', 'never', 'disabled']

export function DeviceList({ devices, openSos, selectedId, onSelect }: {
  devices: TrackerDevice[]; openSos: Set<string>; selectedId: string | null; onSelect(id: string): void
}) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const rows = devices
    .map(d => ({ d, state: trackerState(d, openSos) }))
    .filter(({ d }) => !needle || [d.device_code, d.label, d.assigned_officer_name, d.vehicle_plate, d.assigned_officer_badge]
      .some(v => v?.toLowerCase().includes(needle)))
    .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || trackerName(a.d).localeCompare(trackerName(b.d)))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative border-b border-slate-800 p-2">
        <Search className="pointer-events-none absolute left-4 top-4 h-3.5 w-3.5 text-slate-500" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('trk.search')} aria-label={t('trk.search')}
          className={clsx(inputCls, 'py-1.5 pl-8 text-xs')} />
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-slate-800 overflow-y-auto">
        {rows.length === 0 && <li className="p-4 text-center text-xs text-slate-500">{t('trk.none')}</li>}
        {rows.map(({ d, state }) => (
          <li key={d.id}>
            <button type="button" onClick={() => onSelect(d.id)}
              className={clsx('flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-800/60', selectedId === d.id && 'bg-slate-800')}>
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATE_COLOR[state] }} title={t(`trk.state.${state}`)} />
              {d.kind === 'VEHICLE' ? <Car className="h-4 w-4 shrink-0 text-slate-400" /> : <User className="h-4 w-4 shrink-0 text-slate-400" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-slate-100">{trackerName(d)}</span>
                <span className="block truncate text-[11px] text-slate-500">
                  {d.device_code} · {t(`trk.state.${state}`)}
                  {d.last_seen_at && state !== 'never' && ` · ${ago(d.last_seen_at)}`}
                </span>
              </span>
              {d.last_battery_pct != null && (
                <span className={clsx('text-[11px]', d.last_battery_pct < 20 ? 'text-red-400' : 'text-slate-500')}>{d.last_battery_pct}%</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ── Device detail ─────────────────────────────────────────────────────────

export const TRACK_WINDOWS = [2, 12, 24] as const

export function DeviceDetail({ device, state, canManage, trackHours, trackLoading, onTrack, onBack, onChanged }: {
  device: TrackerDevice
  state: TrackerState
  canManage: boolean
  trackHours: number | null
  trackLoading: boolean
  onTrack(hours: number | null): void
  onBack(): void
  onChanged(): void
}) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const [editing, setEditing] = useState(false)
  const [provisioned, setProvisioned] = useState<Provisioned | null>(null)

  const toggle = async () => {
    const disable = device.status === 'ACTIVE'
    if (disable && !await confirm({ title: t('trk.disable'), message: t('trk.disableConfirm', { code: device.device_code }), tone: 'danger' })) return
    try { await trackingApi.update(device.id, { status: disable ? 'DISABLED' : 'ACTIVE' }); onChanged() }
    catch (e) { toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric'))) }
  }
  const rotate = async () => {
    if (!await confirm({ title: t('trk.rotate'), message: t('trk.rotateConfirm'), tone: 'danger' })) return
    try { setProvisioned((await trackingApi.rotateSecret(device.id)).data) }
    catch (e) { toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric'))) }
  }

  const row = (label: React.ReactNode, value: React.ReactNode) => (
    <div className="flex justify-between gap-3 py-1 text-xs"><span className="text-slate-500">{label}</span><span className="text-right text-slate-200">{value}</span></div>
  )

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="border-b border-slate-800 p-3">
        <button type="button" onClick={onBack} className="mb-2 text-xs text-blue-400 hover:underline">← {t('trk.allTrackers')}</button>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full" style={{ background: STATE_COLOR[state] }} />
          <h2 className="text-base font-bold text-white">{trackerName(device)}</h2>
        </div>
        <p className="text-xs text-slate-400">{device.device_code} · {device.institution} · {t(`trk.kind.${device.kind}`)} · {t(`trk.state.${state}`)}</p>
      </div>

      <div className="border-b border-slate-800 p-3">
        {row(t('trk.officer'), device.assigned_officer_name ? `${device.assigned_officer_name} (${device.assigned_officer_badge})` : '—')}
        {device.kind === 'VEHICLE' && row(t('trk.plate'), device.vehicle_plate ?? '—')}
        {row(t('trk.lastFix'), ago(device.last_fix_at))}
        {row(t('trk.lastSeen'), ago(device.last_seen_at))}
        {row(t('trk.position'), device.last_lat != null ? `${device.last_lat.toFixed(5)}, ${device.last_lng!.toFixed(5)}` : '—')}
        {row(t('trk.speed'), device.last_speed_kmh != null ? `${Math.round(device.last_speed_kmh)} km/h` : '—')}
        {row(<span className="flex items-center gap-1"><BatteryMedium className="h-3 w-3" />{t('trk.batteryLabel')}</span>,
          device.last_battery_pct != null ? `${device.last_battery_pct}%` : '—')}
        {row(<span className="flex items-center gap-1"><Signal className="h-3 w-3" />{t('trk.signal')}</span>,
          device.last_rssi != null ? `${device.last_rssi} dBm` : '—')}
        {row(t('trk.interval'), device.report_interval_s ? `${device.report_interval_s} s` : '—')}
        {row(t('trk.firmware'), device.firmware ?? '—')}
        {row(t('trk.operations'), device.active_operations.length ? device.active_operations.join(', ') : '—')}
      </div>

      <div className="border-b border-slate-800 p-3">
        <p className={clsx(labelCls, 'flex items-center gap-1')}><Route className="h-3.5 w-3.5" /> {t('trk.track')}</p>
        <div className="flex flex-wrap gap-1">
          {TRACK_WINDOWS.map(h => (
            <button key={h} type="button" onClick={() => onTrack(trackHours === h ? null : h)}
              className={clsx('rounded-full px-3 py-1 text-xs', trackHours === h ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700')}>
              {t('trk.lastHours', { n: h })}
            </button>
          ))}
          {trackLoading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
        </div>
      </div>

      {canManage && (
        <div className="flex flex-wrap gap-2 p-3">
          <button type="button" onClick={() => setEditing(true)} className={clsx(ghostBtn, 'px-3 py-1.5 text-xs')}>{t('trk.edit')}</button>
          <button type="button" onClick={() => void rotate()} className={clsx(ghostBtn, 'flex items-center gap-1 px-3 py-1.5 text-xs')}>
            <KeyRound className="h-3.5 w-3.5" /> {t('trk.rotate')}
          </button>
          <button type="button" onClick={() => void toggle()}
            className={clsx(ghostBtn, 'flex items-center gap-1 px-3 py-1.5 text-xs', device.status === 'ACTIVE' && 'text-red-300')}>
            <Power className="h-3.5 w-3.5" /> {device.status === 'ACTIVE' ? t('trk.disable') : t('trk.enable')}
          </button>
        </div>
      )}

      {editing && <DeviceDialog device={device} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onChanged() }} />}
      {provisioned && <SecretDialog provisioned={provisioned} onClose={() => setProvisioned(null)} />}
    </div>
  )
}

// ── Register / edit ───────────────────────────────────────────────────────

export function DeviceDialog({ device, onClose, onDone }: {
  device?: TrackerDevice; onClose(): void; onDone(p?: Provisioned): void
}) {
  const { t } = useTranslation()
  const [code, setCode] = useState('')
  const [label, setLabel] = useState(device?.label ?? '')
  const [kind, setKind] = useState<TrackerKind>(device?.kind ?? 'OFFICER')
  const [plate, setPlate] = useState(device?.vehicle_plate ?? '')
  const [officer, setOfficer] = useState<{ id: string; name: string } | null>(
    device?.assigned_officer_id ? { id: device.assigned_officer_id, name: device.assigned_officer_name ?? '' } : null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      if (device) {
        await trackingApi.update(device.id, {
          label, kind, vehicle_plate: plate,
          ...(officer ? { assigned_officer_id: officer.id } : { clear_officer: true }),
        })
        onDone()
      } else {
        const { data } = await trackingApi.register({
          device_code: code.trim() || undefined, label: label.trim() || undefined, kind,
          assigned_officer_id: officer?.id ?? null, vehicle_plate: plate.trim() || undefined,
        })
        onDone(data)
      }
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric')))
      setBusy(false)
    }
  }

  return (
    <Modal title={device ? t('trk.editTitle', { code: device.device_code }) : t('trk.register')} onClose={onClose}>
      <div className="space-y-3">
        {!device && (
          <label className="block">
            <span className={labelCls}>{t('trk.code')}</span>
            <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder={t('trk.codePlaceholder')}
              className={clsx(inputCls, 'font-mono')} maxLength={16} />
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          {(['OFFICER', 'VEHICLE'] as const).map(k => (
            <button key={k} type="button" onClick={() => setKind(k)}
              className={clsx('flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm',
                kind === k ? 'border-blue-500 bg-blue-950/40 text-white' : 'border-slate-700 text-slate-300 hover:border-slate-500')}>
              {k === 'VEHICLE' ? <Car className="h-4 w-4" /> : <User className="h-4 w-4" />} {t(`trk.kind.${k}`)}
            </button>
          ))}
        </div>
        <label className="block">
          <span className={labelCls}>{t('trk.label')}</span>
          <input value={label} onChange={e => setLabel(e.target.value)} maxLength={80} className={inputCls}
            placeholder={kind === 'VEHICLE' ? t('trk.labelVehicle') : t('trk.labelOfficer')} />
        </label>
        {kind === 'VEHICLE' && (
          <label className="block">
            <span className={labelCls}>{t('trk.plate')}</span>
            <input value={plate} onChange={e => setPlate(e.target.value.toUpperCase())} maxLength={20} className={clsx(inputCls, 'font-mono')} />
          </label>
        )}
        <OfficerPicker value={officer} onChange={setOfficer} label={kind === 'VEHICLE' ? t('trk.driver') : t('trk.officer')} />
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghostBtn} onClick={onClose}>{t('ops.cancel')}</button>
          <button type="button" className={primaryBtn} disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : device ? t('trk.save') : t('trk.registerBtn')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function OfficerPicker({ value, onChange, label }: {
  value: { id: string; name: string } | null; onChange(v: { id: string; name: string } | null): void; label: string
}) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<TrackerOfficer[] | null>(null)
  useEffect(() => {
    if (value || q.trim().length < 2) { setResults(null); return }
    let live = true
    const id = setTimeout(() => {
      trackingApi.officers(q.trim()).then(r => { if (live) setResults(r.data) }).catch(() => { if (live) setResults([]) })
    }, 250)
    return () => { live = false; clearTimeout(id) }
  }, [q, value])

  return (
    <div>
      <span className={labelCls}>{label}</span>
      {value ? (
        <div className="flex items-center justify-between rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-100">
          {value.name}
          <button type="button" onClick={() => onChange(null)} className="text-xs text-slate-400 hover:text-white">{t('trk.unassign')}</button>
        </div>
      ) : (
        <>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('trk.officerSearch')} className={inputCls} />
          {results && (
            <ul className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-900">
              {results.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">{t('ops.share.noResults')}</li>}
              {results.map(o => (
                <li key={o.id}>
                  <button type="button" onClick={() => { onChange({ id: o.id, name: o.full_name }); setQ('') }}
                    className="w-full px-3 py-1.5 text-left text-sm text-slate-200 hover:bg-slate-800">
                    {o.full_name} <span className="text-xs text-slate-500">· {o.badge_number}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

/** The device secret and broker settings, shown once, ready to paste into the firmware config. */
export function SecretDialog({ provisioned, onClose }: { provisioned: Provisioned; onClose(): void }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const b = provisioned.broker
  const config = [
    `#define TRACKER_CODE   "${provisioned.device.device_code}"`,
    `#define TRACKER_SECRET "${provisioned.secret}"`,
    `#define MQTT_HOST      "${b.host ?? '<broker host>'}"`,
    `#define MQTT_PORT      ${b.tls_port ?? 8883}`,
  ].join('\n')
  const copy = async () => {
    try { await navigator.clipboard.writeText(config); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* select manually */ }
  }
  return (
    <Modal title={t('trk.provisionedTitle', { code: provisioned.device.device_code })} onClose={onClose} wide>
      <p className="mb-3 rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">{t('trk.secretOnce')}</p>
      <p className={labelCls}>{t('trk.firmwareConfig')}</p>
      <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">{config}</pre>
      {b.certificate_sha256 && (
        <p className="mt-2 break-all text-[11px] text-slate-500">{t('trk.certFingerprint')}: <span className="font-mono">{b.certificate_sha256}</span></p>
      )}
      {!b.running && <p className="mt-2 text-xs text-red-300">{t('trk.brokerDown')}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={() => void copy()} className={clsx(ghostBtn, 'flex items-center gap-1.5')}>
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />} {copied ? t('ops.link.copied') : t('ops.link.copy')}
        </button>
        <button type="button" onClick={onClose} className={primaryBtn}>{t('ops.link.done')}</button>
      </div>
    </Modal>
  )
}
