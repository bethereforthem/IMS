'use client'
// ---------------------------------------------------------------------------
// Live field trackers: where every officer and patrol vehicle is, open SOS
// alerts, and each tracker's recent track (proposal, Specific Objectives 2 and 7).
//
// Polls every 5 s, well inside the proposal's 30-second position-delay target.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import clsx from 'clsx'
import { Loader2, Plus, Radio, VolumeX } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { hasPermission } from '@/lib/rbac'
import { apiErrorMessage } from '@/lib/api'
import { alarmManager } from '@/lib/mapSounds'
import { useTranslation } from '@/components/shared/I18nProvider'
import { primaryBtn } from '@/components/ops/dialogs'
import {
  STATE_COLOR, trackerState, trackingApi, type BrokerInfo, type LivePicture, type Provisioned, type TrackPoint,
  type TrackerState,
} from '@/lib/tracking/api'
import { DeviceDetail, DeviceDialog, DeviceList, SecretDialog, SosQueue } from '@/components/tracking/panels'

const TrackingMap = dynamic(() => import('@/components/tracking/TrackingMap'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center bg-slate-900 text-sm text-slate-500">…</div>,
})

const POLL_MS = 5000

export default function TrackingPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const canManage = !!user && hasPermission(user.role, 'tracking:manage')
  const canSos = !!user && hasPermission(user.role, 'tracking:sos')

  const [live, setLive] = useState<LivePicture | null>(null)
  const [error, setError] = useState('')
  const [broker, setBroker] = useState<BrokerInfo | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusNonce, setFocusNonce] = useState(0)
  const [trackHours, setTrackHours] = useState<number | null>(null)
  const [track, setTrack] = useState<TrackPoint[] | null>(null)
  const [trackLoading, setTrackLoading] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [provisioned, setProvisioned] = useState<Provisioned | null>(null)
  const [alarm, setAlarm] = useState(false)
  const opened = useRef(false)
  const alarmed = useRef<Set<string>>(new Set())

  const refresh = useCallback(async () => {
    try {
      // The first poll of a session is audited as a view; the rest are not.
      const { data } = await trackingApi.live(!opened.current)
      opened.current = true
      setLive(data)
      setError('')
    } catch (e) {
      setError(apiErrorMessage(e, t('trk.loadFailed')))
    }
  }, [t])

  useEffect(() => {
    void refresh()
    trackingApi.broker().then(r => setBroker(r.data)).catch(() => {})
    const id = setInterval(() => { if (!document.hidden) void refresh() }, POLL_MS)
    return () => clearInterval(id)
  }, [refresh])

  // SOS alarm: sound for every OPEN (not yet acknowledged) SOS, stop once handled.
  useEffect(() => {
    if (!live) return
    const open = new Set(live.sos.filter(s => s.status === 'OPEN').map(s => s.id))
    for (const id of open) if (!alarmed.current.has(id)) { alarmManager.register(`sos-${id}`, 'sos'); alarmed.current.add(id) }
    for (const id of alarmed.current) if (!open.has(id)) { alarmManager.drop(`sos-${id}`); alarmed.current.delete(id) }
    setAlarm(open.size > 0)
  }, [live])
  useEffect(() => () => { alarmed.current.forEach(id => alarmManager.drop(`sos-${id}`)) }, [])

  // Track history for the selected tracker.
  useEffect(() => {
    if (!selectedId || !trackHours) { setTrack(null); return }
    let live = true
    setTrackLoading(true)
    const to = new Date()
    const from = new Date(to.getTime() - trackHours * 3600_000)
    trackingApi.track(selectedId, from.toISOString(), to.toISOString())
      .then(r => { if (live) setTrack(r.data.positions) })
      .catch(e => { if (live) setError(apiErrorMessage(e, t('trk.loadFailed'))) })
      .finally(() => { if (live) setTrackLoading(false) })
    return () => { live = false }
  }, [selectedId, trackHours, t])

  const openSos = useMemo(() => new Set((live?.sos ?? []).filter(s => s.status !== 'RESOLVED').map(s => s.device_id)), [live])
  const counts = useMemo(() => {
    const c: Partial<Record<TrackerState, number>> = {}
    for (const d of live?.devices ?? []) { const s = trackerState(d, openSos); c[s] = (c[s] ?? 0) + 1 }
    return c
  }, [live, openSos])
  const selected = live?.devices.find(d => d.id === selectedId) ?? null

  const select = (id: string) => {
    setSelectedId(id)
    setTrackHours(null)
    setFocusNonce(n => n + 1)
  }

  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[560px] flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5">
        <div>
          <h1 className="flex items-center gap-2 text-base font-bold text-white"><Radio className="h-4 w-4 text-emerald-400" /> {t('trk.title')}</h1>
          <p className="text-[11px] text-slate-400">{t('trk.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {(['sos', 'online', 'stale', 'offline', 'off'] as const).map(s => (counts[s] ?? 0) > 0 && (
            <span key={s} className="flex items-center gap-1.5 text-slate-300">
              <span className="h-2 w-2 rounded-full" style={{ background: STATE_COLOR[s] }} />{counts[s]} {t(`trk.state.${s}`)}
            </span>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {broker && (
            <span className={clsx('rounded-full px-2 py-0.5 text-[11px] font-semibold',
              broker.running ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300')}
              title={broker.running ? t('trk.brokerUp', { n: broker.connected_devices }) : t('trk.brokerDown')}>
              MQTT/TLS {broker.running ? `· ${broker.connected_devices}` : '· off'}
            </span>
          )}
          {alarm && (
            <button type="button" onClick={() => alarmManager.silence()}
              className="flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-red-500">
              <VolumeX className="h-3.5 w-3.5" /> {t('trk.silence')}
            </button>
          )}
          {canManage && (
            <button type="button" onClick={() => setRegistering(true)} className={clsx(primaryBtn, 'flex items-center gap-1 px-3 py-1.5 text-xs')}>
              <Plus className="h-3.5 w-3.5" /> {t('trk.register')}
            </button>
          )}
        </div>
      </div>

      {error && <div className="bg-amber-950/40 px-4 py-1.5 text-xs text-amber-200">{error}</div>}

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <TrackingMap devices={live?.devices ?? []} sos={live?.sos ?? []} selectedId={selectedId} track={track}
            focusNonce={focusNonce} onSelect={select} />
          {live && live.devices.length === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-6 z-[1000] mx-auto w-fit rounded-lg bg-slate-950/90 px-4 py-2 text-sm text-slate-300">
              {t('trk.empty')}
            </div>
          )}
        </div>
        <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900">
          {!live ? (
            <p className="flex items-center gap-2 p-4 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />{t('ops.loading')}</p>
          ) : (
            <>
              <SosQueue sos={live.sos} canHandle={canSos} onChanged={() => void refresh()} onLocate={select} />
              {selected ? (
                <DeviceDetail device={selected} state={trackerState(selected, openSos)} canManage={canManage}
                  trackHours={trackHours} trackLoading={trackLoading} onTrack={setTrackHours}
                  onBack={() => { setSelectedId(null); setTrackHours(null) }} onChanged={() => void refresh()} />
              ) : (
                <DeviceList devices={live.devices} openSos={openSos} selectedId={selectedId} onSelect={select} />
              )}
            </>
          )}
        </aside>
      </div>

      {registering && (
        <DeviceDialog onClose={() => setRegistering(false)}
          onDone={p => { setRegistering(false); if (p) setProvisioned(p); void refresh() }} />
      )}
      {provisioned && <SecretDialog provisioned={provisioned} onClose={() => setProvisioned(null)} />}
    </div>
  )
}
