'use client'

import { useState, useEffect, useCallback, Fragment } from 'react'
import { auditApi } from '@/lib/api'
import {
  Search, Download, RefreshCw, ChevronDown, ChevronUp,
  Filter, Clock, User, Globe, Monitor, MapPin, Layers,
} from 'lucide-react'
import { format, formatDistanceToNow } from 'date-fns'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { notifySuccess } from '@/lib/notify'
import { InfoDot } from '@/components/shared/Tooltip'

// ── Types ─────────────────────────────────────────────────────────────────────

interface AuditEntry {
  id: number
  event_timestamp: string
  event_type: string
  action: string
  actor_id: string | null
  actor_name: string | null
  actor_badge: string | null
  actor_role: string | null
  actor_institution: string | null
  target_type: string | null
  target_id: string | null
  before_state: Record<string, unknown> | null
  after_state: Record<string, unknown> | null
  ip_address: string | null
  gps_lat: number | null
  gps_lng: number | null
  device_info: string | null
  justification: string | null
}

// ── Filter options ────────────────────────────────────────────────────────────

// These are the values the column actually holds, counted from the live table. The
// previous list offered LOGIN and EXPORT, which match no row that has ever been
// written — a filter that silently returns nothing reads as a broken audit log.
const ACTIONS = ['', 'READ', 'UPDATE', 'CREATE', 'DELETE', 'SUBMIT', 'REVOKE',
                 'login_success', 'logout', 'token_refresh',
                 'invalid_password', 'unknown_badge',
                 'admin_create_user', 'admin_change_role', 'admin_reset_credentials']

// Likewise: camera_node / ai_prediction / system were never written, while the
// modules people actually need to filter by were missing.
const TARGET_TYPES = ['', 'suspect', 'user', 'agent_availability', 'case', 'session',
                      'service_desertion', 'investigation_report', 'corrections_record',
                      'badge', 'alert', 'intelligence_event', 'backup', 'warrant',
                      'institution_delegation', 'field_report', 'agent_tracking_session',
                      'border_verification', 'system_control', 'policy_documents']

const INSTITUTIONS = ['', 'NISS', 'RNP', 'RIB', 'RDF', 'RCS', 'SYSTEM']

// ── Derived presentation ──────────────────────────────────────────────────────

/**
 * Status is **inferred**, not stored — the table has no status column.
 *
 * A denial and a failure are kept apart on purpose: "denied" is the system refusing a
 * cleared officer an action (CASE_READ_DENIED), "failed" is an attempt that did not
 * authenticate. Reading one as the other would misrepresent an officer's conduct, so
 * anything not positively recognised as either is left as the neutral success case
 * rather than guessed at.
 */
type Status = 'Success' | 'Failed' | 'Denied'

const FAILED_ACTIONS = new Set([
  'invalid_password', 'unknown_badge', 'change_password_wrong_current',
  'issued_password_already_used',
])

function deriveStatus(entry: AuditEntry): Status {
  const type = entry.event_type?.toUpperCase() ?? ''
  const action = entry.action?.toLowerCase() ?? ''
  if (type.endsWith('_DENIED') || action === 'blocked_by_lockdown') return 'Denied'
  if (type.includes('FAILED') || FAILED_ACTIONS.has(action)) return 'Failed'
  return 'Success'
}

const STATUS_STYLE: Record<Status, { fg: string; bg: string }> = {
  Success: { fg: '#22c55e', bg: '#052e16' },
  Failed:  { fg: '#ef4444', bg: '#450a0a' },
  Denied:  { fg: '#f59e0b', bg: '#451a03' },
}

/**
 * Colour for the action pill.
 *
 * The column mixes two vocabularies — CRUD verbs (READ, UPDATE) and event names
 * (login_success, admin_change_role) — so this matches on meaning rather than looking
 * up an exact value, and falls back to neutral instead of inventing a colour.
 */
function actionStyle(action: string): { fg: string; bg: string } {
  const a = (action ?? '').toLowerCase()
  if (a.includes('delete') || a.includes('revoke') || a.includes('lock') || a.includes('disable')) {
    return { fg: '#ef4444', bg: '#450a0a' }
  }
  if (FAILED_ACTIONS.has(a) || a.includes('blocked')) return { fg: '#ef4444', bg: '#450a0a' }
  if (a.includes('create') || a.includes('enable') || a.includes('grant')) {
    return { fg: '#22c55e', bg: '#052e16' }
  }
  if (a.includes('update') || a.includes('change') || a.includes('amend')) {
    return { fg: '#3b82f6', bg: '#172554' }
  }
  if (a.includes('login')) return { fg: '#a855f7', bg: '#2e1065' }
  if (a.includes('logout')) return { fg: '#f59e0b', bg: '#431407' }
  if (a.includes('submit') || a.includes('filed')) return { fg: '#14b8a6', bg: '#042f2e' }
  return { fg: 'rgb(var(--c-slate-400))', bg: 'rgb(var(--c-slate-800))' }
}

/** `agent_availability` → `Agent availability`; `AUTH_LOGIN` → `Auth login`. */
function humanise(raw: string | null): string {
  if (!raw) return '—'
  const spaced = raw.replace(/_/g, ' ').toLowerCase().trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/**
 * Loopback means the action came from the same machine as the server — which is what
 * local development looks like, and what a misconfigured reverse proxy also looks like.
 * Spelling it out stops the column reading as though the address were simply missing.
 */
const LOOPBACK = new Set(['::1', '0:0:0:0:0:0:0:1', '127.0.0.1'])

function formatIp(ip: string | null): { text: string; hint: string; dim: boolean } {
  if (!ip) return { text: '—', hint: 'No address recorded for this entry', dim: true }
  if (LOOPBACK.has(ip)) return { text: 'localhost', hint: `${ip} — same machine as the server`, dim: true }
  return { text: ip, hint: ip, dim: false }
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminAuditPage() {
  const confirm = useConfirm()
  const [entries,    setEntries]    = useState<AuditEntry[]>([])
  const [total,      setTotal]      = useState(0)
  const [loadError,  setLoadError]  = useState<string | null>(null)
  const [page,       setPage]       = useState(1)
  const [loading,    setLoading]    = useState(false)
  const [expanded,   setExpanded]   = useState<number | null>(null)
  const [showFilters, setShowFilters] = useState(false)
  const [exporting,  setExporting]  = useState(false)

  // Filters
  const [search,      setSearch]      = useState('')        // searches actor_name + badge
  const [action,      setAction]      = useState('')
  const [targetType,  setTargetType]  = useState('')
  const [institution, setInstitution] = useState('')
  const [from,        setFrom]        = useState('')
  const [to,          setTo]          = useState('')

  const LIMIT = 25

  const loadEntries = useCallback(async (pg = 1) => {
    setLoading(true)
    try {
      const params: Record<string, string | number> = { page: pg, limit: LIMIT }
      if (action)      params.action      = action
      if (targetType)  params.target_type = targetType
      if (institution) params.institution = institution
      if (from)        params.from        = from
      if (to)          params.to          = to
      if (search) {
        // try both badge and name
        params.actor_name  = search
      }
      const res = await auditApi.list(params)
      setEntries(res.data.entries as unknown as AuditEntry[])
      setTotal(res.data.total)
      setPage(pg)
      setLoadError(null)
    } catch (e: unknown) {
      // A failed load used to leave the previous page's rows on screen with no
      // indication they were stale — on an audit log that is misleading.
      console.error(e)
      const detail = (e as { response?: { data?: { error?: string } } })?.response?.data?.error
      setEntries([])
      setTotal(0)
      setLoadError(detail ?? 'Could not load the audit log.')
    }
    finally { setLoading(false) }
  }, [action, targetType, institution, from, to, search])

  useEffect(() => { loadEntries(1) }, [loadEntries])

  const handleExport = async () => {
    if (!await confirm({
      title: 'Export the audit log as CSV?',
      message: 'The export is a record of who did what, including names and badge '
        + 'numbers. Once it is on your device it is outside the system’s control.',
      confirmLabel: 'Export',
      tone: 'download',
    })) return

    setExporting(true)
    try {
      const params = new URLSearchParams({ export: 'csv', limit: '5000' })
      if (action)      params.set('action', action)
      if (targetType)  params.set('target_type', targetType)
      if (institution) params.set('institution', institution)
      if (from)        params.set('from', from)
      if (to)          params.set('to', to)
      if (search)      params.set('actor_name', search)

      const token = document.cookie.split('; ').find(r => r.startsWith('ims_access_token='))?.split('=')[1]
      const res = await fetch(`/api/v1/audit?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      // Without this the JSON error body is saved as a .csv and looks like a
      // successful export of an empty log.
      if (!res.ok) throw new Error(`Export failed (${res.status})`)
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = `audit_log_${new Date().toISOString().split('T')[0]}.csv`
      a.click()
      URL.revokeObjectURL(url)
      setLoadError(null)
      notifySuccess('Audit log exported.')
    } catch (e: unknown) {
      console.error(e)
      setLoadError('Audit export failed. No file was downloaded.')
    }
    finally { setExporting(false) }
  }

  const totalPages = Math.ceil(total / LIMIT)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h1 style={{ fontSize: '20px', fontWeight: 800, color: 'rgb(var(--c-slate-100))', margin: 0 }}>Audit Log</h1>
            <InfoDot
              side="bottom"
              label="What this shows"
              content="Every action taken in the system — who did it, when, from which device and where. It exists so access to these records can be accounted for afterwards. Nothing here can be edited or deleted, including by you."
            />
          </div>
          <p style={{ fontSize: '14px', color: 'rgb(var(--c-slate-500))', margin: 0 }}>
            {total.toLocaleString()} total entries · every CRUD action tracked with actor, device, IP &amp; GPS
          </p>
        </div>
        <AsyncButton onClick={() => loadEntries(page)} aria-label="Refresh the audit log"
                     busyLabel="Refreshing…" style={BTN_GHOST}>
          <RefreshCw style={{ width: 13, height: 13 }} />
        </AsyncButton>
        <button onClick={() => setShowFilters(v => !v)} style={{ ...BTN_GHOST, gap: '5px' }}>
          <Filter style={{ width: 13, height: 13 }} /> Filters {showFilters ? '▲' : '▼'}
        </button>
        {/* An export of the whole audit log is the slowest thing on this page.
            It used to dim itself and say nothing more, which reads as a button
            that has broken rather than one that is working. */}
        <AsyncButton onClick={handleExport} pending={exporting} busyLabel="Preparing the CSV…"
                     style={{ ...BTN_PRIMARY, gap: '6px', opacity: exporting ? 0.6 : 1 }}>
          <Download style={{ width: 13, height: 13 }} /> Export CSV
        </AsyncButton>
      </div>

      {/* Search bar */}
      <div style={{ position: 'relative' }}>
        <Search style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, color: 'rgb(var(--c-slate-600))' }} />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search by officer name or badge number…"
          style={{ ...INPUT_STYLE, paddingLeft: '36px', width: '100%', boxSizing: 'border-box' }}
        />
      </div>

      {/* Filters panel */}
      {showFilters && (
        <div style={{ background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', padding: '14px 16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '10px' }}>
          <FilterSelect label="Action" value={action} onChange={setAction} options={ACTIONS} />
          <FilterSelect label="Module" value={targetType} onChange={setTargetType} options={TARGET_TYPES} />
          <FilterSelect label="Institution" value={institution} onChange={setInstitution} options={INSTITUTIONS} />
          <div>
            <label style={LABEL_STYLE}>From</label>
            <input type="datetime-local" value={from} onChange={e => setFrom(e.target.value)} style={INPUT_STYLE} />
          </div>
          <div>
            <label style={LABEL_STYLE}>To</label>
            <input type="datetime-local" value={to} onChange={e => setTo(e.target.value)} style={INPUT_STYLE} />
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6px' }}>
            <button onClick={() => { setAction(''); setTargetType(''); setInstitution(''); setFrom(''); setTo(''); setSearch('') }}
              style={BTN_GHOST}>Clear</button>
          </div>
        </div>
      )}

      {loadError && (
        <div role="alert" style={{
          background: '#450a0a', border: '1px solid #ef4444', borderRadius: '8px',
          padding: '10px 14px',
          color: '#fca5a5', fontSize: '14px', fontWeight: 600,
        }}>
          {loadError}
        </div>
      )}

      {/* Table */}
      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'rgb(var(--c-slate-500))' }}>
          <RefreshCw style={{ width: 24, height: 24, margin: '0 auto 8px', animation: 'spin 1s linear infinite' }} />
          <div style={{ fontSize: '15px' }}>Loading…</div>
        </div>
      ) : entries.length === 0 ? (
        <div style={{ padding: '40px', textAlign: 'center', background: 'rgb(var(--c-slate-900))', border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px', color: 'rgb(var(--c-slate-600))', fontSize: '14px' }}>
          No audit entries match the current filters.
        </div>
      ) : (
        <>
          {/* Deliberately NOT wrapped in an overflow-x container. `overflow-x: auto`
              computes overflow-y to `auto` as well, which makes this element the
              sticky header's scroll container instead of the page's <main> — the
              header then never sticks, because this box does not scroll vertically.
              Column widths below are sized to keep the eight columns inside a normal
              desktop width rather than needing that wrapper. */}
          {/* The border lives on a wrapper rather than the table so the console's card
              look is kept — but with NO overflow/clipping on it, for the reason above. */}
          <div style={{ border: '1px solid rgb(var(--c-slate-800))', borderRadius: '10px' }}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: '148px' }} />{/* Date & Time */}
              <col style={{ width: '16%'   }} />{/* User        */}
              <col style={{ width: '124px' }} />{/* Action      */}
              <col style={{ width: '120px' }} />{/* Module      */}
              <col />                           {/* Description */}
              <col style={{ width: '124px' }} />{/* IP Address  */}
              <col style={{ width: '96px'  }} />{/* Status      */}
              <col style={{ width: '84px'  }} />{/* Actions     */}
            </colgroup>
            <thead>
              <tr>
                {['Date & Time', 'User', 'Action', 'Module', 'Description', 'IP Address', 'Status', 'Actions']
                  .map((label, i) => (
                    <th key={label} style={{ ...TH_STYLE, textAlign: i >= 6 ? 'center' : 'left' }}>
                      {label}
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {entries.map(entry => {
                const isOpen = expanded === entry.id
                const act    = actionStyle(entry.action)
                const status = deriveStatus(entry)
                const ip     = formatIp(entry.ip_address)

                return (
                  <Fragment key={entry.id}>
                    <tr onClick={() => setExpanded(isOpen ? null : entry.id)}
                        style={{ cursor: 'pointer', background: isOpen ? 'rgb(var(--c-slate-800))' : 'rgb(var(--c-slate-900))' }}>

                      {/* Date & Time */}
                      <td style={TD_STYLE}>
                        <div style={{ color: 'rgb(var(--c-slate-300))', fontSize: '13px' }}>
                          {format(new Date(entry.event_timestamp), 'dd MMM yyyy')}
                        </div>
                        <div style={{ color: 'rgb(var(--c-slate-500))', fontSize: '12px' }}>
                          {format(new Date(entry.event_timestamp), 'HH:mm:ss')}
                        </div>
                      </td>

                      {/* User */}
                      <td style={TD_STYLE}>
                        <div style={{ ...ELLIPSIS, color: 'rgb(var(--c-slate-300))', fontSize: '13px' }}>
                          {entry.actor_name ?? '—'}
                        </div>
                        <div style={{ ...ELLIPSIS, color: 'rgb(var(--c-slate-600))', fontSize: '12px' }}>
                          {[entry.actor_badge, entry.actor_institution].filter(Boolean).join(' · ') || '—'}
                        </div>
                      </td>

                      {/* Action */}
                      <td style={TD_STYLE}>
                        <span title={entry.action} style={{
                          display: 'inline-block', maxWidth: '100%', ...ELLIPSIS,
                          background: act.bg, color: act.fg, fontSize: '11px', fontWeight: 800,
                          padding: '3px 7px', borderRadius: '4px', letterSpacing: '0.3px',
                        }}>
                          {humanise(entry.action)}
                        </span>
                      </td>

                      {/* Module */}
                      <td style={{ ...TD_STYLE, ...ELLIPSIS, color: 'rgb(var(--c-slate-400))', fontSize: '13px' }}
                          title={entry.target_type ?? undefined}>
                        {humanise(entry.target_type)}
                      </td>

                      {/* Description */}
                      <td style={TD_STYLE}>
                        <div style={{ ...ELLIPSIS, color: 'rgb(var(--c-slate-300))', fontSize: '13px' }}>
                          {humanise(entry.event_type)}
                        </div>
                        <div style={{ ...ELLIPSIS, color: 'rgb(var(--c-slate-600))', fontSize: '12px' }}>
                          {entry.target_id ? `ID ${entry.target_id.slice(0, 8)}` : (entry.justification ?? '—')}
                        </div>
                      </td>

                      {/* IP Address */}
                      <td style={{ ...TD_STYLE, ...ELLIPSIS, fontFamily: 'monospace', fontSize: '13px',
                                   color: ip.dim ? 'rgb(var(--c-slate-600))' : 'rgb(var(--c-slate-300))' }}
                          title={ip.hint}>
                        {ip.text}
                      </td>

                      {/* Status */}
                      <td style={{ ...TD_STYLE, textAlign: 'center' }}>
                        <span style={{
                          background: STATUS_STYLE[status].bg, color: STATUS_STYLE[status].fg,
                          fontSize: '11px', fontWeight: 800, padding: '3px 8px', borderRadius: '999px',
                        }}>
                          {status}
                        </span>
                      </td>

                      {/* Actions — a real button, so the row is reachable by keyboard.
                          The whole row stays clickable as well; this is the labelled
                          affordance rather than the only way in. */}
                      <td style={{ ...TD_STYLE, textAlign: 'center' }}>
                        <button
                          onClick={e => { e.stopPropagation(); setExpanded(isOpen ? null : entry.id) }}
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? 'Hide' : 'Show'} details for ${humanise(entry.event_type)} at ${format(new Date(entry.event_timestamp), 'dd MMM yyyy HH:mm:ss')}`}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '3px',
                            background: 'none', border: 'none', padding: '2px 4px', cursor: 'pointer',
                            color: 'rgb(var(--c-slate-400))', fontSize: '12px', fontWeight: 600,
                          }}>
                          Details
                          {isOpen ? <ChevronUp style={{ width: 12, height: 12 }} />
                                  : <ChevronDown style={{ width: 12, height: 12 }} />}
                        </button>
                      </td>
                    </tr>

                    {/* Expanded detail */}
                    {isOpen && (
                      <tr>
                        <td colSpan={8} style={{ background: 'rgb(var(--c-slate-900))', borderBottom: '1px solid rgb(var(--c-slate-800))', padding: '14px 16px' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>

                            {/* Meta grid */}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '8px' }}>
                              <MetaItem icon={<User style={{ width: 11, height: 11 }} />} label="Officer" value={`${entry.actor_name ?? '?'} (${entry.actor_badge ?? '?'})`} />
                              <MetaItem icon={<Layers style={{ width: 11, height: 11 }} />} label="Role" value={`${entry.actor_role ?? '?'} · ${entry.actor_institution ?? '?'}`} />
                              <MetaItem icon={<Globe style={{ width: 11, height: 11 }} />} label="IP Address" value={ip.text === 'localhost' ? ip.hint : ip.text} mono />
                              <MetaItem icon={<Clock style={{ width: 11, height: 11 }} />} label="Timestamp" value={format(new Date(entry.event_timestamp), 'dd MMM yyyy HH:mm:ss zzz')} />
                              {entry.gps_lat && entry.gps_lng && (
                                <MetaItem icon={<MapPin style={{ width: 11, height: 11 }} />} label="GPS Location"
                                  value={`${entry.gps_lat.toFixed(5)}, ${entry.gps_lng.toFixed(5)}`} mono />
                              )}
                              {entry.device_info && (
                                <MetaItem icon={<Monitor style={{ width: 11, height: 11 }} />} label="Device" value={entry.device_info.slice(0, 80)} />
                              )}
                              {entry.justification && (
                                <MetaItem icon={<Filter style={{ width: 11, height: 11 }} />} label="Justification" value={entry.justification} />
                              )}
                            </div>

                            {/* State diff */}
                            {(entry.before_state || entry.after_state) && (
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                {entry.before_state && (
                                  <StateBox label="Before" state={entry.before_state} color="#ef4444" />
                                )}
                                {entry.after_state && (
                                  <StateBox label="After" state={entry.after_state} color="#22c55e" />
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '10px', padding: '10px' }}>
              <AsyncButton busyLabel="Loading the previous page…" disabled={page <= 1} onClick={() => loadEntries(page - 1)} style={BTN_GHOST}>← Prev</AsyncButton>
              <span style={{ fontSize: '14px', color: 'rgb(var(--c-slate-500))' }}>Page {page} of {totalPages} ({total.toLocaleString()} entries)</span>
              <AsyncButton busyLabel="Loading the next page…" disabled={page >= totalPages} onClick={() => loadEntries(page + 1)} style={BTN_GHOST}>Next →</AsyncButton>
            </div>
          )}
        </>
      )}

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

// ── Shared styles & sub-components ────────────────────────────────────────────

const LABEL_STYLE: React.CSSProperties = { display: 'block', fontSize: '12px', fontWeight: 700, color: 'rgb(var(--c-slate-500))', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '4px' }
const INPUT_STYLE: React.CSSProperties = { background: 'rgb(var(--c-slate-800))', border: '1px solid rgb(var(--c-slate-700))', borderRadius: '7px', padding: '7px 10px', fontSize: '14px', color: 'rgb(var(--c-slate-100))', outline: 'none', width: '100%', boxSizing: 'border-box' as const }
const BTN_GHOST: React.CSSProperties  = { display: 'flex', alignItems: 'center', gap: '5px', background: 'rgb(var(--c-slate-800))', color: 'rgb(var(--c-slate-400))', border: '1px solid rgb(var(--c-slate-700))', borderRadius: '7px', padding: '7px 12px', fontSize: '14px', cursor: 'pointer', fontWeight: 600 }
const BTN_PRIMARY: React.CSSProperties = { display: 'flex', alignItems: 'center', background: '#6366f1', color: '#fff', border: 'none', borderRadius: '7px', padding: '7px 14px', fontSize: '14px', cursor: 'pointer', fontWeight: 700 }

const ELLIPSIS: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

/**
 * The header cells stay put while the body scrolls.
 *
 * `position: sticky` is set on every <th> rather than on <thead>, because a sticky
 * <thead> is ignored in Safari and older Chrome. It anchors to the dashboard's
 * scrolling <main>, so top: 0 puts it at the top of the content area.
 *
 * The bottom rule is a box-shadow, not a border: with sticky cells a border is painted
 * as part of the cell and scrolls away under the next row, leaving the header edge
 * ragged as you scroll.
 */
const TH_STYLE: React.CSSProperties = {
  position: 'sticky',
  top: 0,
  zIndex: 2,
  background: 'rgb(var(--c-slate-800))',
  boxShadow: 'inset 0 -1px 0 rgb(var(--c-slate-700))',
  color: 'rgb(var(--c-slate-300))',
  fontSize: '11px',
  fontWeight: 800,
  textTransform: 'uppercase',
  letterSpacing: '0.6px',
  padding: '10px 12px',
  whiteSpace: 'nowrap',
}

const TD_STYLE: React.CSSProperties = {
  padding: '9px 12px',
  borderBottom: '1px solid rgb(var(--c-slate-800))',
  verticalAlign: 'middle',
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <div>
      <label style={LABEL_STYLE}>{label}</label>
      <select value={value} onChange={e => onChange(e.target.value)} style={INPUT_STYLE}>
        {options.map(o => <option key={o} value={o}>{o ? humanise(o) : `All ${label}s`}</option>)}
      </select>
    </div>
  )
}

function MetaItem({ icon, label, value, mono }: { icon: React.ReactNode; label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 700, color: 'rgb(var(--c-slate-600))', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '2px' }}>
        {icon} {label}
      </div>
      <div style={{ fontSize: '13px', color: 'rgb(var(--c-slate-400))', fontFamily: mono ? 'monospace' : undefined, wordBreak: 'break-all' }}>
        {value}
      </div>
    </div>
  )
}

function StateBox({ label, state, color }: { label: string; state: Record<string, unknown>; color: string }) {
  const safe = Object.fromEntries(
    Object.entries(state).filter(([k]) => !['password_hash', 'token_hash', 'national_id_hash'].includes(k))
  )
  return (
    <div style={{ background: '#0a0f1e', border: `1px solid ${color}33`, borderRadius: '7px', padding: '10px 12px' }}>
      <div style={{ fontSize: '11px', fontWeight: 800, color, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>{label} State</div>
      <pre style={{ fontSize: '12px', color: 'rgb(var(--c-slate-500))', margin: 0, overflow: 'auto', maxHeight: '200px', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
        {JSON.stringify(safe, null, 2)}
      </pre>
    </div>
  )
}
