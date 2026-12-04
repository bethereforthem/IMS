'use client'

import { useEffect, useState, useCallback } from 'react'
import { adminPortalApi, type SecurityIncident } from '@/lib/api'
import { formatDistanceToNow } from 'date-fns'
import { ShieldAlert, CheckCircle } from 'lucide-react'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { InfoDot } from '@/components/shared/Tooltip'

const SEVERITY_COLOR: Record<string, string> = {
  CRITICAL: '#ef4444',
  HIGH:     '#f97316',
  MEDIUM:   '#f59e0b',
}

const SEVERITY_BG: Record<string, string> = {
  CRITICAL: '#450a0a',
  HIGH:     '#431407',
  MEDIUM:   '#451a03',
}

const TYPE_LABEL: Record<string, string> = {
  ACCESS_OUTSIDE_RWANDA:  '🌍 Access Outside Rwanda',
  VPN_DETECTED:           '🔒 VPN Detected',
  PROXY_DETECTED:         '🕵️ Proxy Detected',
  MULTIPLE_FAILED_LOGINS: '🔑 Brute Force Attempt',
  IMPOSSIBLE_TRAVEL:      '✈️ Impossible Travel',
  UNUSUAL_HOUR_ACCESS:    '🌙 Off-Hours Access',
  MASS_DATA_ACCESS:       '📦 Mass Data Access',
  PRIVILEGE_ESCALATION:   '⬆️ Privilege Escalation',
  CREDENTIAL_STUFFING:    '🤖 Credential Stuffing',
  SUSPICIOUS_LOCATION:    '📍 Suspicious Location',
}

export default function AdminSecurityPage() {
  const [incidents,   setIncidents]   = useState<SecurityIncident[]>([])
  // Real total for the selected state; the list itself is capped at 100.
  const [incidentTotal, setIncidentTotal] = useState(0)
  const [showResolved, setShowResolved] = useState(false)
  const [loading,     setLoading]     = useState(true)
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const [notes,       setNotes]       = useState<Record<string, string>>({})
  const [error,       setError]       = useState<string | null>(null)

  const load = useCallback((resolved: boolean) => {
    setLoading(true)
    adminPortalApi.getIncidents(resolved, 100)
      .then(r => {
        setIncidents(r.data?.incidents ?? [])
        setIncidentTotal(r.data?.count ?? r.data?.incidents?.length ?? 0)
        setError(null)
      })
      .catch((e: unknown) => {
        console.error(e)
        const detail = (e as { response?: { data?: { error?: string } } })?.response?.data?.error
        setError(detail ?? 'Could not load security incidents.')
      })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load(showResolved) }, [load, showResolved])

  const handleResolve = async (id: string) => {
    setResolvingId(id)
    setError(null)
    try {
      await adminPortalApi.resolveIncident(id, notes[id] ?? 'Resolved by admin')
      load(showResolved)
    } catch (e: unknown) {
      // This used to fail silently: the incident simply stayed in the list with
      // no indication the resolve had been rejected.
      console.error(e)
      const detail = (e as { response?: { data?: { error?: string } } })?.response?.data?.error
      setError(detail ?? 'Failed to resolve incident. It remains open.')
    } finally {
      setResolvingId(null)
    }
  }

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
        <ShieldAlert style={{ width: 22, height: 22, color: '#ef4444' }} />
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h1 style={{ fontSize: '20px', fontWeight: 800, color: 'rgb(var(--c-slate-100))', margin: 0 }}>Security / IDS</h1>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Things the system noticed about how it was being used — a sign-in from outside the country, a VPN, repeated failures. Each card is a question to answer, not a finding: resolving one records that a person looked at it and decided."
            />
          </div>
          <p style={{ fontSize: '14px', color: 'rgb(var(--c-slate-500))', margin: 0 }}>
            Intrusion Detection System — {incidentTotal} {showResolved ? 'resolved' : 'open'} incident{incidentTotal === 1 ? '' : 's'}
            {incidentTotal > incidents.length && ` · showing latest ${incidents.length}`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={() => setShowResolved(false)}
            style={{
              background: !showResolved ? '#450a0a' : 'rgb(var(--c-slate-800))',
              color: !showResolved ? '#fca5a5' : 'rgb(var(--c-slate-500))',
              border: `1px solid ${!showResolved ? '#ef4444' : 'rgb(var(--c-slate-700))'}`,
              borderRadius: '6px', padding: '6px 14px', fontSize: '14px', cursor: 'pointer', fontWeight: 700,
            }}
          >
            Open
          </button>
          <button
            onClick={() => setShowResolved(true)}
            style={{
              background: showResolved ? '#052e16' : 'rgb(var(--c-slate-800))',
              color: showResolved ? '#6ee7b7' : 'rgb(var(--c-slate-500))',
              border: `1px solid ${showResolved ? '#22c55e' : 'rgb(var(--c-slate-700))'}`,
              borderRadius: '6px', padding: '6px 14px', fontSize: '14px', cursor: 'pointer', fontWeight: 700,
            }}
          >
            Resolved
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" style={{
          background: '#450a0a', border: '1px solid #ef4444', borderRadius: '8px',
          padding: '10px 14px', marginBottom: '14px',
          color: '#fca5a5', fontSize: '14px', fontWeight: 600,
        }}>
          {error}
        </div>
      )}

      {loading ? (
        <div style={{ padding: '60px', textAlign: 'center', color: 'rgb(var(--c-slate-500))' }}>Loading incidents…</div>
      ) : incidents.length === 0 ? (
        <div style={{
          padding: '60px', textAlign: 'center',
          background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px',
        }}>
          <CheckCircle style={{ width: 32, height: 32, color: '#22c55e', margin: '0 auto 12px' }} />
          <div style={{ color: '#22c55e', fontWeight: 700, fontSize: '15px' }}>All clear</div>
          <div style={{ color: 'rgb(var(--c-slate-500))', fontSize: '14px', marginTop: '4px' }}>No {showResolved ? 'resolved' : 'open'} incidents</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {incidents.map(i => (
            <div
              key={i.id}
              style={{
                background: 'rgb(var(--c-slate-900))',
                border: `1px solid ${SEVERITY_COLOR[i.severity] ?? 'rgb(var(--c-slate-700))'}44`,
                borderLeft: `4px solid ${SEVERITY_COLOR[i.severity] ?? 'rgb(var(--c-slate-500))'}`,
                borderRadius: '8px',
                padding: '14px 16px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                {/* Left: main info */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                    <span style={{
                      background: SEVERITY_BG[i.severity] ?? 'rgb(var(--c-slate-800))',
                      color: SEVERITY_COLOR[i.severity] ?? 'rgb(var(--c-slate-400))',
                      fontSize: '12px', fontWeight: 900,
                      padding: '2px 8px', borderRadius: '4px', letterSpacing: '0.5px',
                    }}>
                      {i.severity}
                    </span>
                    <span style={{ fontSize: '15px', fontWeight: 700, color: 'rgb(var(--c-slate-100))' }}>
                      {TYPE_LABEL[i.incident_type] ?? i.incident_type}
                    </span>
                    {i.auto_blocked && (
                      <span style={{ background: 'rgb(var(--c-slate-800))', color: '#93c5fd', fontSize: '11px', fontWeight: 700, padding: '2px 6px', borderRadius: '3px' }}>
                        AUTO-BLOCKED
                      </span>
                    )}
                  </div>

                  <p style={{ fontSize: '14px', color: 'rgb(var(--c-slate-300))', margin: '0 0 8px', lineHeight: 1.5 }}>
                    {i.description}
                  </p>

                  <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                    <div style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>
                      <span style={{ color: 'rgb(var(--c-slate-400))', fontWeight: 600 }}>User:</span> {i.full_name ?? i.badge_number} ({i.institution})
                    </div>
                    <div style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>
                      <span style={{ color: 'rgb(var(--c-slate-400))', fontWeight: 600 }}>IP:</span> {i.ip_address ?? 'unknown'}
                      {i.country_name ? ` · ${i.country_name}` : ''}
                    </div>
                    <div style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))' }}>
                      {formatDistanceToNow(new Date(i.created_at), { addSuffix: true })}
                    </div>
                  </div>

                  {i.resolved && i.resolved_at && (
                    <div style={{ marginTop: '8px', fontSize: '12px', color: '#6ee7b7' }}>
                      ✓ Resolved {formatDistanceToNow(new Date(i.resolved_at), { addSuffix: true })}
                      {i.resolution_notes ? ` — ${i.resolution_notes}` : ''}
                    </div>
                  )}
                </div>

                {/* Right: resolve controls (only for open incidents) */}
                {!i.resolved && (
                  <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '160px' }}>
                    <input
                      value={notes[i.id] ?? ''}
                      onChange={e => setNotes(prev => ({ ...prev, [i.id]: e.target.value }))}
                      placeholder="Resolution notes…"
                      style={{
                        background: 'rgb(var(--c-slate-800))', border: '1px solid rgb(var(--c-slate-700))',
                        color: 'rgb(var(--c-slate-100))', borderRadius: '5px',
                        padding: '5px 8px', fontSize: '13px', outline: 'none', width: '100%', boxSizing: 'border-box',
                      }}
                    />
                    <AsyncButton busyLabel="Resolving…"
                      onClick={() => handleResolve(i.id)}
                      disabled={resolvingId === i.id}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                        background: '#052e16', color: '#6ee7b7',
                        border: '1px solid #22c55e33',
                        borderRadius: '5px', padding: '6px 12px',
                        fontSize: '13px', cursor: 'pointer', fontWeight: 700,
                        opacity: resolvingId === i.id ? 0.5 : 1,
                      }}
                    >
                      <CheckCircle style={{ width: 12, height: 12 }} />
                      {resolvingId === i.id ? 'Resolving…' : 'Mark Resolved'}
                    </AsyncButton>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
