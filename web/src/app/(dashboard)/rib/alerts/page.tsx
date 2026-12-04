'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { StatCard } from '@/components/shared/StatCard'
import { SourceTagBadge } from '@/components/shared/SourceTagBadge'
import { alertsApi, apiErrorMessage } from '@/lib/api'
import { formatDistanceToNow, format } from 'date-fns'
import clsx from 'clsx'
import {
  AlertTriangle, AlertCircle, Info, Bell, BellOff,
  ShieldAlert, ToggleLeft, ToggleRight, CheckCircle2, X,
  Search, Loader2, Check,
} from 'lucide-react'
import type { AlertSeverity, Alert } from '@/types'
import {
  parseForwardedFrom, stripFwdPrefix, alertSourceInstitution,
  INST_STYLE, SEV_BORDER, SEV_BADGE,
  describeAlertCard,
} from '@/lib/alertUtils'
import { Tooltip } from '@/components/shared/Tooltip'
import { useTranslation } from '@/components/shared/I18nProvider'

type SeverityFilter = AlertSeverity | 'ALL'

const SEVERITY_FILTERS: SeverityFilter[] = ['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW']

const SEVERITY_ICON: Record<AlertSeverity, React.ElementType> = {
  CRITICAL: ShieldAlert,
  HIGH:     AlertTriangle,
  MEDIUM:   AlertCircle,
  LOW:      Info,
}

const SEVERITY_ICON_COLOR: Record<AlertSeverity, string> = {
  CRITICAL: 'text-red-500',
  HIGH:     'text-amber-500',
  MEDIUM:   'text-yellow-400',
  LOW:      'text-slate-500',
}

export default function RIBAlertsPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL')
  const [actionOnly, setActionOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [newBanner, setNewBanner] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [acking, setAcking] = useState<Record<string, boolean>>({})

  const seenIdsRef     = useRef<Set<string>>(new Set())
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fetchAlerts = useCallback(() => {
    return alertsApi.list({ limit: 200 }).then(r => {
      // An empty result is a real state — returning early here left the
      // previous list on screen and made a genuinely empty feed look stale.
      const fetched: Alert[] = r.data?.alerts ?? []
      const newIds = fetched.filter(a => !seenIdsRef.current.has(a.id))
      if (newIds.length > 0 && seenIdsRef.current.size > 0) {
        setNewBanner(newIds.length)
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
        bannerTimerRef.current = setTimeout(() => setNewBanner(0), 6000)
      }
      fetched.forEach(a => seenIdsRef.current.add(a.id))
      setAlerts(fetched)
      setError(null)
    }).catch(err => {
      // A failed fetch used to be swallowed and rendered as "no alerts".
      setError(apiErrorMessage(err, t('alerts.loadFailed')))
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    fetchAlerts()
    const id = setInterval(fetchAlerts, 30_000)
    return () => { clearInterval(id); if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current) }
  }, [fetchAlerts])

  /**
   * Acknowledge an alert.
   *
   * This used to flip a piece of component state and nothing else: the alert
   * stayed unread in the database, reverted on the next 30-second poll, and no
   * other analyst ever saw that it had been actioned. `is_read` is one-way on
   * the server — it also records who read it and when, and writes an
   * ALERT_ACKNOWLEDGED audit entry — so there is no "mark unread" to offer.
   */
  const acknowledge = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setAcking(s => ({ ...s, [id]: true }))
    setAlerts(prev => prev.map(a => (a.id === id ? { ...a, is_read: true } : a)))
    try {
      await alertsApi.markRead(id)
      await fetchAlerts()
    } catch (err) {
      // Roll back — an acknowledgement that never reached the database must
      // not be shown as one that did.
      setAlerts(prev => prev.map(a => (a.id === id ? { ...a, is_read: false } : a)))
      setError(apiErrorMessage(err, t('alerts.ackFailed')))
    } finally {
      setAcking(s => { const next = { ...s }; delete next[id]; return next })
    }
  }

  const q = search.trim().toLowerCase()
  const filtered = alerts.filter(a => {
    const matchesSeverity = severityFilter === 'ALL' || a.severity === severityFilter
    const matchesAction   = !actionOnly || a.requires_action
    const matchesSearch   = !q ||
      a.title.toLowerCase().includes(q) ||
      a.message.toLowerCase().includes(q) ||
      (a.suspect_name ?? '').toLowerCase().includes(q)
    return matchesSeverity && matchesAction && matchesSearch
  })

  const criticalCount       = alerts.filter(a => a.severity === 'CRITICAL').length
  const unreadCount         = alerts.filter(a => !a.is_read).length
  const actionRequiredCount = alerts.filter(a => a.requires_action).length
  const canAcknowledge      = ['RIB_ANALYST', 'RIB_INVESTIGATOR'].includes(user?.role ?? '')

  return (
    <div className="space-y-6">
      {/* New alerts banner */}
      {newBanner > 0 && (
        <div className="fixed top-4 right-4 z-40 flex items-center gap-2 rounded-xl border border-rib/40 bg-slate-900 px-4 py-2.5 shadow-xl animate-in slide-in-from-top-2">
          <Bell className="h-4 w-4 text-rib animate-pulse" />
          <span className="text-sm font-bold text-white">
            {newBanner} new alert{newBanner > 1 ? 's' : ''} arrived
          </span>
          <button onClick={() => setNewBanner(0)} className="ml-2 text-slate-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">{t('alerts.title')}</h1>
          <p className="text-sm text-slate-400 mt-0.5">{user?.full_name} · {user?.role?.replace('_', ' ')}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-800 px-3 py-1.5 rounded-lg">
          <div className="h-1.5 w-1.5 rounded-full bg-rib animate-pulse" />
          RIB Intel Unit · {t('alerts.live')}
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t('alerts.total')} value={alerts.length} icon={Bell}
          description={t('alerts.descTotal')} />
        <StatCard label={t('alerts.critical')} value={criticalCount} icon={ShieldAlert} variant="danger" sub={t('alerts.subImmediateAction')}
          description={t('alerts.descCritical')} />
        <StatCard label={t('alerts.unread')} value={unreadCount} icon={BellOff} variant="warn" sub={t('alerts.subAwaitingReview')}
          description={t('alerts.descUnread')} />
        <StatCard label={t('alerts.actionRequired')} value={actionRequiredCount} icon={AlertTriangle} sub={t('alerts.subPendingResponse')}
          description={t('alerts.descAction')} />
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap gap-2">
          {SEVERITY_FILTERS.map(s => (
            <button
              key={s}
              onClick={() => setSeverityFilter(s)}
              className={clsx(
                'text-[13px] font-semibold uppercase px-3 py-1 rounded-full border transition-colors',
                severityFilter === s
                  ? 'bg-rib border-rib text-white'
                  : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
              )}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('alerts.searchPlaceholder')}
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-lg text-slate-200 placeholder-slate-500 focus:outline-none focus:border-rib/50"
          />
        </div>
        <div className="flex items-center justify-between">
          <button
            onClick={() => setActionOnly(v => !v)}
            className="flex items-center gap-2 text-xs text-slate-300 hover:text-white transition-colors"
          >
            {actionOnly
              ? <ToggleRight className="h-5 w-5 text-rib" />
              : <ToggleLeft  className="h-5 w-5 text-slate-600" />
            }
            {t('alerts.filterActionOnly')}
          </button>
          <span className="text-xs text-slate-500 bg-slate-800 px-2.5 py-1 rounded-full">
            {loading ? 'Loading…' : `${filtered.length} of ${alerts.length} alert${alerts.length !== 1 ? 's' : ''}`}
          </span>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-3 rounded-lg border border-red-700/60 bg-red-950/30 px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
          <button onClick={() => { setLoading(true); fetchAlerts() }} className="ml-auto text-xs underline hover:text-red-100">
            Retry
          </button>
        </div>
      )}

      {/* Alert list */}
      <div className="space-y-3">
        {loading && Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 rounded-xl bg-slate-900 border border-slate-800 animate-pulse" />
        ))}
        {!loading && !error && filtered.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-500 text-sm">
            <CheckCircle2 className="h-8 w-8 mx-auto mb-2 opacity-30" />
            {alerts.length === 0 ? 'No alerts have been raised for RIB.' : 'No alerts match your filters.'}
          </div>
        )}
        {!loading && filtered.map(alert => {
          const SeverityIcon = SEVERITY_ICON[alert.severity]
          const isRead       = alert.is_read
          const srcInst      = alertSourceInstitution(alert)
          const fwdFrom      = parseForwardedFrom(alert.title)
          const cleanedTitle = stripFwdPrefix(alert.title)
          return (
            <Tooltip key={alert.id} content={describeAlertCard(t, alert, isRead)}>
              <div
                className={clsx(
                  'rounded-xl border border-slate-800 bg-slate-900 p-4 border-l-4 flex gap-4',
                  SEV_BORDER[alert.severity],
                  isRead ? 'opacity-70' : ''
                )}
              >
                {/* Icon */}
                <div className="shrink-0 pt-0.5">
                  <SeverityIcon className={clsx('h-5 w-5', SEVERITY_ICON_COLOR[alert.severity])} />
                </div>

                {/* Body */}
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-start gap-1.5 flex-wrap">
                    <span className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded', SEV_BADGE[alert.severity])}>
                      {alert.severity}
                    </span>
                    {srcInst && INST_STYLE[srcInst] && (
                      <span className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded', INST_STYLE[srcInst].badge)}>
                        {fwdFrom ? `↩ FROM ${INST_STYLE[srcInst].label}` : INST_STYLE[srcInst].label}
                      </span>
                    )}
                    {alert.requires_action && (
                      <span className="text-[12px] font-bold uppercase px-1.5 py-0.5 rounded text-rib bg-teal-950 border border-rib/20">
                        Action Required
                      </span>
                    )}
                    {isRead && (
                      <span className="text-[12px] text-slate-600 font-medium">Read</span>
                    )}
                  </div>

                  <p className="text-sm font-bold text-slate-100">{cleanedTitle}</p>
                  <p className="text-xs text-slate-400 leading-relaxed line-clamp-3">{alert.message}</p>

                  <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate-500">
                    <SourceTagBadge tag={alert.source_tag} />
                    {alert.suspect_name && (
                      <span className="font-medium text-slate-400">· {alert.suspect_name}</span>
                    )}
                  </div>
                </div>

                {/* Right side */}
                <div className="shrink-0 flex flex-col items-end gap-2">
                  {isRead ? (
                    <span className="flex items-center gap-1 text-[12px] font-semibold text-green-500">
                      <Check className="h-3 w-3" /> Acknowledged
                    </span>
                  ) : canAcknowledge ? (
                    <button
                      onClick={e => acknowledge(alert.id, e)}
                      disabled={acking[alert.id]}
                      title={t('alerts.acknowledge')}
                      className="flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded border border-rib/30 text-rib hover:bg-rib/10 transition-colors disabled:opacity-50"
                    >
                      {acking[alert.id]
                        ? <Loader2 className="h-3 w-3 animate-spin" />
                        : <Check className="h-3 w-3" />}
                      Acknowledge
                    </button>
                  ) : (
                    <span className="text-[12px] text-slate-600">Unread</span>
                  )}
                  <div className="text-right">
                    <p className="text-[12px] text-slate-500 whitespace-nowrap">
                      {formatDistanceToNow(new Date(alert.created_at), { addSuffix: true })}
                    </p>
                    <p className="text-[12px] text-slate-600 whitespace-nowrap">
                      {format(new Date(alert.created_at), 'MMM d, HH:mm')}
                    </p>
                  </div>
                </div>
              </div>
            </Tooltip>
          )
        })}
      </div>
    </div>
  )
}
