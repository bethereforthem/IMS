'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { adminPortalApi, type AdminSession, type SecurityIncident } from '@/lib/api'
import { ShieldAlert, Globe, Monitor, AlertTriangle, VolumeX, Volume2 } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { EstateStatistics } from '@/components/dashboards/EstateStatistics'
import { InfoDot } from '@/components/shared/Tooltip'

// ── Alarm audio (Web Audio API) ───────────────────────────────────────────────

function playAlarmTick(ctx: AudioContext) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(960, ctx.currentTime)
  osc.frequency.setValueAtTime(800, ctx.currentTime + 0.1)
  gain.gain.setValueAtTime(0.18, ctx.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35)
  osc.start(ctx.currentTime)
  osc.stop(ctx.currentTime + 0.35)
}

// ── Constants ─────────────────────────────────────────────────────────────────

const SEVERITY_COLOR: Record<string, string> = {
  CRITICAL: '#ef4444',
  HIGH:     '#f97316',
  MEDIUM:   '#f59e0b',
}

const TYPE_SHORT: Record<string, string> = {
  ACCESS_OUTSIDE_RWANDA:  'Outside Rwanda',
  VPN_DETECTED:           'VPN',
  PROXY_DETECTED:         'Proxy',
  MULTIPLE_FAILED_LOGINS: 'Brute Force',
  IMPOSSIBLE_TRAVEL:      'Impossible Travel',
  UNUSUAL_HOUR_ACCESS:    'Off-Hours',
  MASS_DATA_ACCESS:       'Mass Access',
  PRIVILEGE_ESCALATION:   'Priv Escalation',
  CREDENTIAL_STUFFING:    'Cred Stuffing',
  SUSPICIOUS_LOCATION:    'Suspicious Loc',
}

// ── Overview page ─────────────────────────────────────────────────────────────

export default function AdminOverviewPage() {
  const [sessions,  setSessions]  = useState<AdminSession[]>([])
  // The session list is capped at 20 for display; this is the real total.
  const [sessionTotal, setSessionTotal] = useState(0)
  const [incidents, setIncidents] = useState<SecurityIncident[]>([])
  const [incidentTotal, setIncidentTotal] = useState(0)
  // Whether the last IDS poll actually succeeded — the footer used to claim
  // "IDS: ACTIVE" in green even when this endpoint was failing.
  const [idsReachable, setIdsReachable] = useState<boolean | null>(null)
  const [health, setHealth] = useState<{ status: string; db_latency_ms: number; db_healthy: boolean } | null>(null)
  const [loading,   setLoading]   = useState(true)
  const [muted,     setMuted]     = useState(false)
  const [alarmDismissed, setAlarmDismissed] = useState(false)
  const audioCtxRef   = useRef<AudioContext | null>(null)
  const alarmInterval = useRef<ReturnType<typeof setInterval> | null>(null)

  const criticalCount = incidents.filter(i => i.severity === 'CRITICAL' && !i.resolved).length
  const highCount     = incidents.filter(i => i.severity === 'HIGH'     && !i.resolved).length
  const showAlert     = (criticalCount > 0 || highCount > 0) && !alarmDismissed

  // Start / stop alarm sound
  useEffect(() => {
    if (showAlert && !muted) {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContext()
      }
      const ctx = audioCtxRef.current
      // Play immediately, then every 4 seconds
      playAlarmTick(ctx)
      alarmInterval.current = setInterval(() => playAlarmTick(ctx), 4000)
    } else {
      if (alarmInterval.current) {
        clearInterval(alarmInterval.current)
        alarmInterval.current = null
      }
    }
    return () => {
      if (alarmInterval.current) clearInterval(alarmInterval.current)
    }
  }, [showAlert, muted])

  const load = useCallback(() => {
    // allSettled, not all: one failing panel must not blank the other three,
    // and the footer needs to know which subsystem actually answered.
    Promise.allSettled([
      adminPortalApi.getSessions({ limit: 20 }),
      adminPortalApi.getIncidents(false, 20),
      adminPortalApi.getHealth(),
    ]).then(([s, i, h]) => {
      if (s.status === 'fulfilled') {
        setSessions(s.value.data?.sessions ?? [])
        setSessionTotal(s.value.data?.count ?? s.value.data?.sessions?.length ?? 0)
      }
      if (i.status === 'fulfilled') {
        setIncidents(i.value.data?.incidents ?? [])
        setIncidentTotal(i.value.data?.count ?? i.value.data?.incidents?.length ?? 0)
        setIdsReachable(true)
      } else {
        console.error('[admin overview] IDS incidents unavailable', i.reason)
        setIdsReachable(false)
      }
      if (h.status === 'fulfilled') {
        const d = h.value.data
        setHealth(d ? { status: d.status, db_latency_ms: d.db_latency_ms, db_healthy: d.db_healthy } : null)
      } else {
        setHealth(null)
      }
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [load])

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'rgb(var(--c-slate-500))' }}>
        Loading admin overview…
      </div>
    )
  }

  return (
    <div>

      {/* ── CRITICAL / HIGH alert banner ─────────────────────────────────────── */}
      {showAlert && (
        <div style={{
          marginBottom: '20px',
          padding: '14px 18px',
          background: criticalCount > 0 ? '#450a0a' : '#431407',
          border: `2px solid ${criticalCount > 0 ? '#ef4444' : '#f97316'}`,
          borderRadius: '10px',
          display: 'flex', alignItems: 'center', gap: '14px',
          animation: 'pulse-border 1.5s ease-in-out infinite',
          boxShadow: `0 0 32px ${criticalCount > 0 ? 'rgba(239,68,68,0.35)' : 'rgba(249,115,22,0.35)'}`,
        }}>
          <style>{`
            @keyframes pulse-border {
              0%, 100% { box-shadow: 0 0 32px ${criticalCount > 0 ? 'rgba(239,68,68,0.35)' : 'rgba(249,115,22,0.35)'}; }
              50%       { box-shadow: 0 0 56px ${criticalCount > 0 ? 'rgba(239,68,68,0.65)' : 'rgba(249,115,22,0.65)'}; }
            }
          `}</style>
          <AlertTriangle style={{
            width: 26, height: 26,
            color: criticalCount > 0 ? '#ef4444' : '#f97316',
            flexShrink: 0, animation: 'none',
          }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '14px', fontWeight: 900, color: criticalCount > 0 ? '#fca5a5' : '#fed7aa', marginBottom: '3px' }}>
              {criticalCount > 0
                ? `⚠ ${criticalCount} CRITICAL SECURITY INCIDENT${criticalCount > 1 ? 'S' : ''} DETECTED`
                : `⚠ ${highCount} HIGH SEVERITY INCIDENT${highCount > 1 ? 'S' : ''} DETECTED`}
            </div>
            <div style={{ fontSize: '14px', color: 'rgb(var(--c-slate-400))' }}>
              Immediate review required. Navigate to <strong style={{ color: 'rgb(var(--c-slate-100))' }}>Security / IDS</strong> to investigate and resolve.
            </div>
          </div>
          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
            <button
              onClick={() => setMuted(m => !m)}
              title={muted ? 'Unmute alarm' : 'Mute alarm'}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: 32, height: 32,
                background: 'rgb(var(--c-slate-800))', color: 'rgb(var(--c-slate-400))',
                border: '1px solid rgb(var(--c-slate-700))', borderRadius: '6px', cursor: 'pointer',
              }}
            >
              {muted ? <VolumeX style={{ width: 14, height: 14 }} /> : <Volume2 style={{ width: 14, height: 14 }} />}
            </button>
            <button
              onClick={() => setAlarmDismissed(true)}
              style={{
                padding: '6px 12px', fontSize: '13px', fontWeight: 700,
                background: 'rgb(var(--c-slate-800))', color: 'rgb(var(--c-slate-500))',
                border: '1px solid rgb(var(--c-slate-700))', borderRadius: '6px', cursor: 'pointer',
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* ── The statistical picture ───────────────────────────────────────────
          Accounts, cases, institutions, every register, and 30 days of usage
          with a fitted trend — all live counts from the database. This replaced
          four hardcoded metric cards that showed sign-in counts and nothing
          about what the estate actually holds. */}
      <EstateStatistics />

      {/* ── Live security, below the statistics ──────────────────────────────
          Sessions and intrusion incidents are a different question from "how big
          is the estate": they are about right now, and they keep their own
          refresh loop. They sit under the statistics rather than above them
          because an administrator opening this page is usually asking the wider
          question first — the alarm banner at the top already interrupts when
          they are not. */}
      <h2 style={{ fontSize: '13px', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'rgb(var(--c-slate-400))', margin: '28px 0 12px' }}>
        Live security
      </h2>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>

        {/* ── Active sessions ─────────────────────────────────────────────────── */}
        <div style={{ background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', padding: '16px', overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
            <Monitor style={{ width: 16, height: 16, color: '#3b82f6' }} />
            <span style={{ fontSize: '15px', fontWeight: 700, color: 'rgb(var(--c-slate-200))' }}>Active Sessions</span>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Who is signed in right now, and from where. A session outside Rwanda or behind a VPN is highlighted — it is a reason to check, not a finding on its own."
            />
            <span style={{ marginLeft: 'auto', background: 'rgb(var(--c-slate-800))', color: '#93c5fd', fontSize: '12px', fontWeight: 700, padding: '2px 7px', borderRadius: '12px' }}>
              {sessionTotal}
            </span>
            {sessionTotal > sessions.length && (
              <span style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>
                showing {sessions.length}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '320px', overflowY: 'auto' }}>
            {sessions.length === 0 && (
              <p style={{ color: 'rgb(var(--c-slate-500))', fontSize: '14px', textAlign: 'center', padding: '20px 0' }}>No active sessions</p>
            )}
            {sessions.map(s => (
              <div key={s.id} style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                padding: '8px 10px', background: 'rgb(var(--c-slate-800))', borderRadius: '6px',
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'rgb(var(--c-slate-100))', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {s.full_name ?? 'Unknown'}
                  </div>
                  <div style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>
                    {s.badge_number} · {s.institution} · {s.role}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }}>
                    {s.is_vpn   && <span style={{ background: '#854d0e', color: '#fde68a', fontSize: '10px', fontWeight: 900, padding: '1px 4px', borderRadius: '2px' }}>VPN</span>}
                    {s.is_proxy && <span style={{ background: '#7f1d1d', color: '#fca5a5', fontSize: '10px', fontWeight: 900, padding: '1px 4px', borderRadius: '2px' }}>PROXY</span>}
                    {(s.country_code && s.country_code !== 'RW') && (
                      <span style={{ background: '#4c1d95', color: '#ddd6fe', fontSize: '10px', fontWeight: 900, padding: '1px 4px', borderRadius: '2px' }}>
                        {s.country_code}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '11px', color: 'rgb(var(--c-slate-600))', marginTop: '2px' }}>{s.current_page ?? '/'}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Recent IDS incidents ─────────────────────────────────────────────── */}
        <div style={{ background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', padding: '16px', overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
            <ShieldAlert style={{ width: 16, height: 16, color: '#ef4444' }} />
            <span style={{ fontSize: '15px', fontWeight: 700, color: 'rgb(var(--c-slate-200))' }}>Recent IDS Incidents</span>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Things the intrusion detection system noticed about how the platform was being used. Each one needs a person to decide what it was — they do not resolve themselves."
            />
            <span style={{ marginLeft: 'auto', background: '#450a0a', color: '#fca5a5', fontSize: '12px', fontWeight: 700, padding: '2px 7px', borderRadius: '12px' }}>
              {incidentTotal}
            </span>
            {incidentTotal > incidents.length && (
              <span style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>
                showing {incidents.length}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '320px', overflowY: 'auto' }}>
            {incidents.length === 0 && (
              <p style={{ color: 'rgb(var(--c-slate-500))', fontSize: '14px', textAlign: 'center', padding: '20px 0' }}>No open incidents</p>
            )}
            {incidents.map(i => (
              <div key={i.id} style={{
                padding: '8px 10px', background: 'rgb(var(--c-slate-800))', borderRadius: '6px',
                borderLeft: `3px solid ${SEVERITY_COLOR[i.severity] ?? 'rgb(var(--c-slate-500))'}`,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                  <span style={{
                    background: SEVERITY_COLOR[i.severity] ?? 'rgb(var(--c-slate-500))',
                    color: '#fff', fontSize: '11px', fontWeight: 900,
                    padding: '1px 5px', borderRadius: '3px',
                  }}>
                    {i.severity}
                  </span>
                  <span style={{ color: 'rgb(var(--c-slate-100))', fontSize: '13px', fontWeight: 700 }}>
                    {TYPE_SHORT[i.incident_type] ?? i.incident_type}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: 'rgb(var(--c-slate-400))' }}>
                  {i.badge_number} · {i.institution}
                  {i.country_name ? ` · ${i.country_name}` : ''}
                  {' · '}{formatDistanceToNow(new Date(i.created_at), { addSuffix: true })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Live system status footer ────────────────────────────────────────── */}
      <div style={{
        marginTop: '24px', padding: '12px 16px',
        background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))',
        borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '20px',
      }}>
        <Globe style={{ width: 16, height: 16, color: health?.db_healthy ? '#22c55e' : '#ef4444', flexShrink: 0 }} />
        <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', flex: 1 }}>
          <span style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))' }}>
            System status:{' '}
            <span style={{
              color: health?.status === 'OPERATIONAL' ? '#22c55e'
                : health?.status === 'ALERT' ? '#ef4444'
                : health?.status === 'LOCKED' ? '#f97316'
                : '#f59e0b',
              fontWeight: 700,
            }}>
              {health?.status ?? 'CHECKING…'}
            </span>
          </span>
          <span style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))' }}>
            DB:{' '}
            <span style={{ color: health?.db_healthy ? '#22c55e' : '#ef4444', fontWeight: 700 }}>
              {health == null ? '…' : health.db_healthy ? `OK · ${health.db_latency_ms}ms` : 'UNREACHABLE'}
            </span>
          </span>
          <span style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))' }}>
            IDS:{' '}
            <span style={{
              color: idsReachable === null ? '#f59e0b' : idsReachable ? '#22c55e' : '#ef4444',
              fontWeight: 700,
            }}>
              {idsReachable === null ? 'CHECKING…' : idsReachable ? 'ACTIVE' : 'UNREACHABLE'}
            </span>
          </span>
          <span style={{ fontSize: '13px', color: 'rgb(var(--c-slate-500))' }}>Auto-refresh every 30s</span>
        </div>
      </div>
    </div>
  )
}
