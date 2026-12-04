'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  intelApi, ENTITY_COLOR, ENTITY_LABEL, CLASSIFICATION_CLS,
  prettyKey, shortDate, dateTime,
  type EntityResponse, type GraphNode, type Provenance, type IntelFilters,
  type EntityType,
} from '@/lib/intel-client'
import { relationMeta, nodeSummary, FINDING_META, pluralType } from '@/lib/intel-graph-view'
import { notesFor, type InvestigationNote, NOTE_DISCLAIMER } from '@/lib/intel-workspace'
import { apiErrorMessage } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { hasPermission } from '@/lib/rbac'
import type { NodeAction } from './NodeMenu'
import {
  CompletenessBar, TestDataNotice, EntitySummaryText, InvestigationCounts, ProfileGroups,
} from './ProfileSections'
import {
  Loader2, Lock, MapPin, Clock, Network, ChevronDown, ChevronRight,
  FileText, Star, StickyNote, Search, Briefcase,
} from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Intelligence Detail Panel (spec §9).
//
// Ordered by what an investigator needs first, not by what the database has
// most of:
//
//   Identity           → who is this
//   Investigation role → how do they appear in the record set, in counts
//   Quick actions      → the next step, one click away
//   Connections        → grouped, DIRECT before POTENTIAL
//   Source records     → where every fact above came from
//   Notes              → the investigator's own, visually unmistakable
//
// Keeping this panel dense is what lets the graph stay sparse: detail lives
// here so nodes can carry three short lines.
// ---------------------------------------------------------------------------

interface Props {
  nodeId: string | null
  filters?: IntelFilters
  /** Bumped by the parent to force a refetch after an expansion. */
  refreshKey?: number
  onClose: () => void
  onAction: (action: NodeAction, nodeId: string) => void
  onNavigate: (nodeId: string) => void
  inWorkspace: boolean
}

/** The handful of fields that answer "who is this" for each entity type. */
const IDENTITY_FIELDS: Partial<Record<EntityType, string[]>> = {
  person: ['full_name', 'ims_reference', 'date_of_birth', 'sex', 'nationality', 'status', 'threat_level', 'aliases'],
  case: ['case_reference', 'title', 'category', 'status', 'incident_date', 'lead_institution', 'location_name'],
  crime: ['crime_type', 'date', 'location', 'case_reference', 'status'],
  location: ['province', 'district', 'sector', 'cell', 'village', 'latitude', 'longitude'],
  phone: ['number'],
  email: ['address'],
  nid: ['masked', 'passport'],
  vehicle: ['registration', 'owner'],
  organization: ['name', 'kind'],
  document: ['document_type', 'file_name', 'case_reference', 'date'],
  officer: ['name', 'badge_number', 'rank', 'role', 'institution'],
  event: ['source_tag', 'insecurity_type', 'recorded_at', 'location_description'],
}

export function EntityPanel({
  nodeId, filters, refreshKey, onClose, onAction, onNavigate, inWorkspace,
}: Props) {
  const { user } = useAuth()
  // Source-record metadata (which table, which row) is operational detail that
  // only auditing roles need on the face of the profile — spec §8.
  const showTechnical = !!user && hasPermission(user.role, 'audit:read')
  const [data, setData] = useState<EntityResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const [showAllSources, setShowAllSources] = useState(false)
  const [notes, setNotes] = useState<InvestigationNote[]>([])

  useEffect(() => {
    if (!nodeId) { setData(null); setError(null); setNotes([]); return }
    setNotes(notesFor(nodeId))

    let cancelled = false
    setLoading(true); setError(null)

    intelApi.entity(nodeId, filters)
      .then(r => {
        if (cancelled) return
        setData(r.data)
        // Open the confirmed groups by default — those are the facts.
        setOpenGroups(new Set(
          (r.data.related ?? [])
            .filter(g => g.confidence === 'DIRECT')
            .slice(0, 3)
            .map(g => g.relationship + g.confidence)
        ))
      })
      .catch(e => { if (!cancelled) setError(apiErrorMessage(e, 'Could not load this entity.')) })
      .finally(() => { if (!cancelled) setLoading(false) })

    return () => { cancelled = true }
  }, [nodeId, filters, refreshKey])

  const entity = data?.entity ?? null

  // ── Investigation role, in counts (spec §9) ───────────────────────────────
  const roleSummary = useMemo(() => {
    if (!data || data.restricted) return null
    const counts = new Map<EntityType, number>()
    const roles = new Set<string>()
    let phone: string | null = null

    for (const group of data.related) {
      const meta = relationMeta(group.relationship)
      if (meta.group === 'Case involvement') roles.add(meta.label)
      for (const item of group.items) {
        counts.set(item.node.type, (counts.get(item.node.type) ?? 0) + 1)
        if (!phone && item.node.type === 'phone') phone = item.node.label
      }
    }
    return { counts: [...counts.entries()].sort((a, b) => b[1] - a[1]), roles: [...roles], phone }
  }, [data])

  if (!nodeId) return null
  const color = entity ? ENTITY_COLOR[entity.type] : 'rgb(var(--c-slate-400))'
  const summary = entity ? nodeSummary(entity) : null

  const toggleGroup = (key: string) => {
    setOpenGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const identityRows = useMemo(() => {
    if (!entity) return []
    const wanted = IDENTITY_FIELDS[entity.type]
    const props = entity.properties
    const rows: [string, string][] = []
    // Preferred fields first, in the order that reads like a profile…
    for (const key of wanted ?? []) {
      const v = props[key]
      if (v !== null && v !== undefined && String(v).trim() !== '') rows.push([prettyKey(key), String(v)])
    }
    // …then anything else the record carries, so nothing is silently dropped.
    for (const [key, v] of Object.entries(props)) {
      if (wanted?.includes(key)) continue
      if (v === null || v === undefined || String(v).trim() === '') continue
      rows.push([prettyKey(key), String(v)])
    }
    return rows
  }, [entity])

  const primaryRows = identityRows.slice(0, 7)
  const [showAllIdentity, setShowAllIdentity] = useState(false)

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">

      {/* Header */}
      <div className="flex items-start gap-2.5 border-b border-slate-800 p-3">
        <span
          className="on-accent mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-slate-950"
          style={{ background: color }}
        >
          {entity?.restricted ? <Lock className="h-4 w-4 text-slate-300" /> : (entity ? ENTITY_LABEL[entity.type][0] : '?')}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-white">
            {loading && !entity ? 'Loading…' : summary?.title ?? 'Entity'}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {entity && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                {ENTITY_LABEL[entity.type]}
              </span>
            )}
            {entity?.classification && (
              <span className={clsx('rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                CLASSIFICATION_CLS[entity.classification] ?? 'bg-slate-800 text-slate-400')}>
                {entity.classification.replace(/_/g, ' ')}
              </span>
            )}
            {entity?.institutions.map(i => (
              <span key={i} className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">{i}</span>
            ))}
            {inWorkspace && (
              <span className="flex items-center gap-1 rounded bg-emerald-950 px-1.5 py-0.5 text-[11px] font-bold uppercase text-emerald-400">
                <Star className="h-2.5 w-2.5" /> Collected
              </span>
            )}
          </div>
        </div>
        <button onClick={onClose} className="shrink-0 text-slate-500 transition hover:text-white">✕</button>
      </div>

      {/* Quick actions — kept above the fold, spec §9 */}
      {entity && !entity.restricted && (
        <div className="flex flex-wrap gap-1 border-b border-slate-800 p-2">
          <Action onClick={() => onAction('expand', entity.id)} icon={Network}>Expand</Action>
          <Action onClick={() => onAction('map', entity.id)} icon={MapPin}>Map</Action>
          <Action onClick={() => onAction('timeline', entity.id)} icon={Clock}>Timeline</Action>
          <Action onClick={() => onAction('investigate', entity.id)} icon={Search}>Investigate</Action>
          <Action onClick={() => onAction('workspace', entity.id)} icon={Star} active={inWorkspace}>
            {inWorkspace ? 'Collected' : 'Collect'}
          </Action>
          <Action onClick={() => onAction('note', entity.id)} icon={StickyNote}>Note</Action>
          <Action onClick={() => onAction('report', entity.id)} icon={FileText}>Report</Action>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-900 bg-red-950/50 p-3">
            <p className="text-xs text-red-300">{error}</p>
          </div>
        )}

        {data?.restricted && (
          <div className={clsx('rounded-lg border p-3', FINDING_META.SOURCE.cls, 'border-amber-900 bg-amber-950/40 text-amber-300')}>
            <p className="flex items-center gap-2 text-xs font-semibold">
              <Lock className="h-3.5 w-3.5" /> {data.message}
            </p>
            {data.reason && <p className="mt-1.5 text-[13px] opacity-80">{data.reason}</p>}
            <p className="mt-2 text-[12px] leading-snug opacity-70">
              The connection is shown because knowing a record exists is part of the picture. Its
              content is withheld. Request it from the owning institution through the normal channel.
            </p>
          </div>
        )}

        {data && entity && !data.restricted && (
          <>
            {/* ── Auto-summary + completeness (persons with a civil profile) ── */}
            {data.profile && (
              <div className="mb-4 space-y-2">
                <EntitySummaryText profile={data.profile} />
                <CompletenessBar profile={data.profile} />
                <TestDataNotice profile={data.profile} />
              </div>
            )}

            {/* ── Investigation summary ── */}
            {data.profile && (
              <Section title="Investigation summary">
                <InvestigationCounts
                  counts={data.profile.counts}
                  onAction={onAction}
                  nodeId={entity.id}
                />
              </Section>
            )}

            {/* ── Full civil profile, or the graph attributes when there is none ── */}
            {data.profile ? (
              <Section title="Profile">
                <ProfileGroups profile={data.profile} showTechnical={showTechnical} />
                {(entity.first_seen || entity.last_seen) && (
                  <p className="mt-2 text-[12px] text-slate-500">
                    First recorded {shortDate(entity.first_seen)} · last updated {shortDate(entity.last_seen)}
                  </p>
                )}
              </Section>
            ) : (
              <Section title="Identity">
                <dl className="space-y-0.5">
                  {(showAllIdentity ? identityRows : primaryRows).map(([k, v], i) => (
                    <div key={`${k}-${i}`} className="flex gap-2 border-b border-slate-800/60 py-1 last:border-0">
                      <dt className="w-28 shrink-0 text-[12px] uppercase tracking-wide text-slate-500">{k}</dt>
                      <dd className="min-w-0 flex-1 break-words text-[13px] text-slate-200">{v}</dd>
                    </div>
                  ))}
                  {identityRows.length === 0 && (
                    <p className="text-[13px] italic text-slate-600">
                      No attributes are recorded on this entity.
                    </p>
                  )}
                </dl>
                {identityRows.length > primaryRows.length && (
                  <button
                    onClick={() => setShowAllIdentity(v => !v)}
                    className="mt-1.5 text-[12px] font-medium text-sky-400 hover:text-sky-300"
                  >
                    {showAllIdentity ? 'Show less' : `Show ${identityRows.length - primaryRows.length} more fields`}
                  </button>
                )}
                {(entity.first_seen || entity.last_seen) && (
                  <p className="mt-2 text-[12px] text-slate-500">
                    First recorded {shortDate(entity.first_seen)} · last updated {shortDate(entity.last_seen)}
                  </p>
                )}
              </Section>
            )}

            {/* ── Investigation role ── */}
            {roleSummary && (roleSummary.roles.length > 0 || roleSummary.counts.length > 0) && (
              <Section title="Investigation role">
                {roleSummary.roles.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1">
                    {roleSummary.roles.map(r => (
                      <span key={r} className="rounded bg-slate-800 px-2 py-0.5 text-[12px] font-semibold text-slate-200">
                        {r}
                      </span>
                    ))}
                  </div>
                )}
                {/* Counts are already shown by InvestigationCounts when a civil
                    profile exists — repeating them here would be noise. */}
                <div className={clsx('grid grid-cols-2 gap-1.5', data.profile && 'hidden')}>
                  {roleSummary.counts.slice(0, 8).map(([type, count]) => (
                    <button
                      key={type}
                      onClick={() => onAction(type === 'case' ? 'cases' : type === 'location' ? 'locations' : 'details', entity.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-left transition hover:border-slate-700"
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: ENTITY_COLOR[type] }} />
                      <span className="text-sm font-bold text-slate-200">{count}</span>
                      <span className="truncate text-[12px] text-slate-500">{pluralType(type, count)}</span>
                    </button>
                  ))}
                </div>
                {roleSummary.phone && (
                  <p className="mt-2 text-[12px] text-slate-500">
                    Recorded telephone: <span className="font-mono text-slate-300">{roleSummary.phone}</span>
                  </p>
                )}
              </Section>
            )}

            {/* ── Connections ── */}
            {data.related.length > 0 && (
              <Section title={`Connections (${data.related.reduce((n, g) => n + g.items.length, 0)})`}>
                <div className="space-y-1.5">
                  {data.related.map(group => {
                    const key = group.relationship + group.confidence
                    const isOpen = openGroups.has(key)
                    const meta = relationMeta(group.relationship)
                    return (
                      <div key={key} className="overflow-hidden rounded-lg border border-slate-800">
                        <button
                          onClick={() => toggleGroup(key)}
                          className="flex w-full items-center gap-2 bg-slate-950 px-2.5 py-1.5 text-left transition hover:bg-slate-800"
                        >
                          {isOpen ? <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
                                  : <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />}
                          <span className="flex-1 truncate text-[13px] font-semibold text-slate-200">
                            {meta.label}
                          </span>
                          <span className={clsx(
                            'rounded border px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                            group.confidence === 'DIRECT'
                              ? FINDING_META.SOURCE.cls
                              : FINDING_META.POTENTIAL.cls
                          )}>
                            {group.confidence === 'DIRECT' ? 'Confirmed' : 'Potential'}
                          </span>
                          <span className="font-mono text-[12px] text-slate-500">{group.items.length}</span>
                        </button>

                        {isOpen && (
                          <div className="divide-y divide-slate-800/60 border-t border-slate-800">
                            {group.items.map(item => (
                              <button
                                key={item.node.id}
                                onClick={() => onNavigate(item.node.id)}
                                className="block w-full px-2.5 py-2 text-left transition hover:bg-slate-800"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ background: ENTITY_COLOR[item.node.type] }} />
                                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-200">
                                    {item.node.restricted && <Lock className="mr-1 inline h-3 w-3 text-amber-500" />}
                                    {item.node.label}
                                  </span>
                                  {item.occurred_at && (
                                    <span className="shrink-0 font-mono text-[11px] text-slate-500">
                                      {shortDate(item.occurred_at)}
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 pl-4 text-[12px] leading-snug text-slate-500">{item.basis}</p>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </Section>
            )}

            {/* ── Notes ── */}
            {notes.length > 0 && (
              <Section title="Your notes">
                <p className={clsx('mb-1.5 rounded border px-2 py-1 text-[11px] leading-snug', FINDING_META.NOTE.cls)}>
                  {NOTE_DISCLAIMER}
                </p>
                <div className="space-y-1">
                  {notes.map(n => (
                    <div key={n.id} className="rounded-lg border border-violet-900/50 bg-violet-950/20 p-2">
                      <p className="whitespace-pre-wrap text-[13px] leading-snug text-slate-300">{n.text}</p>
                      <p className="mt-1 text-[11px] text-slate-600">{dateTime(n.updatedAt)}</p>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* ── Sources ── */}
            <Section title={`Source records (${data.sources.length})`}>
              <p className="mb-2 text-[12px] leading-snug text-slate-500">
                Every fact above came from one of these. Quote the reference when requesting the
                original from the owning institution.
              </p>
              <div className="space-y-1.5">
                {(showAllSources ? data.sources : data.sources.slice(0, 5)).map((s, i) => (
                  <SourceRow key={`${s.source_table}:${s.source_id}:${i}`} source={s} />
                ))}
              </div>
              {data.sources.length > 5 && (
                <button
                  onClick={() => setShowAllSources(v => !v)}
                  className="mt-2 text-[12px] font-medium text-sky-400 hover:text-sky-300"
                >
                  {showAllSources ? 'Show fewer' : `Show all ${data.sources.length} source records`}
                </button>
              )}
            </Section>

            {!!data.restricted_notice && (
              <p className="mt-3 rounded-lg border border-amber-900/60 bg-amber-950/30 px-2.5 py-2 text-[12px] text-amber-300/80">
                <Lock className="mr-1 inline h-3 w-3" />
                {data.restricted_count} related record{data.restricted_count === 1 ? '' : 's'} restricted.
                {' '}{data.restricted_notice}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function SourceRow({ source }: { source: Provenance }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950 p-2">
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-200">
          <Briefcase className="h-3 w-3 text-slate-500" />
          {source.record_type}
        </p>
        {source.source_institution && (
          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">
            {source.source_institution}
          </span>
        )}
      </div>
      <dl className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px]">
        {source.reference && <Meta label="Reference" value={source.reference} />}
        {source.classification && <Meta label="Classification" value={source.classification.replace(/_/g, ' ')} />}
        {source.occurred_at && <Meta label="Event date" value={shortDate(source.occurred_at)} />}
        {source.recorded_at && <Meta label="Recorded" value={dateTime(source.recorded_at)} />}
      </dl>
    </div>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1">
      <dt className="text-slate-600">{label}:</dt>
      <dd className="min-w-0 truncate text-slate-400">{value}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-4 last:mb-0">
      <h4 className="mb-1.5 text-[12px] font-bold uppercase tracking-wider text-slate-500">{title}</h4>
      {children}
    </section>
  )
}

function Action({ onClick, icon: Icon, active, children }: {
  onClick: () => void
  icon: React.ComponentType<{ className?: string }>
  active?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex items-center gap-1 rounded-lg border px-2 py-1 text-[12px] font-medium transition',
        active
          ? 'border-emerald-700 bg-emerald-950 text-emerald-300'
          : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600 hover:text-white'
      )}
    >
      <Icon className="h-3 w-3" />
      {children}
    </button>
  )
}
