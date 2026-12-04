'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  intelApi, ENTITY_LABEL, prettyKey, shortDate,
  type EntityResponse, type IntelFilters,
} from '@/lib/intel-client'
import { relationMeta, nodeSummary } from '@/lib/intel-graph-view'
import { apiErrorMessage } from '@/lib/api'
import type { NodeAction } from './NodeMenu'
import {
  X, Loader2, Lock, Network, MapPin, Clock, Search, Star, FileText,
  ChevronRight, AlertTriangle,
} from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// The node detail card.
//
// Clicking a node in the crime map opens this ON TOP of the canvas rather than
// filling a drawer at the edge of the screen. That is the point: an investigator
// clicks a node because they want to know what it is, and an answer that appears
// 1,200px away from the thing they clicked is an answer they have to go looking
// for.
//
// It is deliberately WHITE with a DARK BLUE header in both themes, pinned with
// `force-dark`/`theme-surface` guards rather than left to the token mirror. The
// graph canvas behind it is dark and busy; a card that adopted the canvas's own
// surface would sit *in* the picture instead of over it. White is the only
// surface on this screen that reads unambiguously as "this is a document about
// the thing you clicked" — which is also why it is the one place in the system
// that departs from the surrounding chrome.
//
// It shows identity as a two-column grid, then the confirmed connections. The
// exhaustive profile, sources and notes stay in the side panel — this is the
// answer to "what is this", not a replacement for the full record.
// ---------------------------------------------------------------------------

interface Props {
  nodeId: string
  filters?: IntelFilters
  /** Bumped by the parent after an expansion, to force a refetch. */
  refreshKey?: number
  inWorkspace: boolean
  onClose: () => void
  onAction: (action: NodeAction, nodeId: string) => void
  onNavigate: (nodeId: string) => void
  /** Opens the full detail panel in the side drawer. */
  onOpenFull: () => void
}

/** The handful of fields that answer "who or what is this", per entity type. */
const IDENTITY: Record<string, string[]> = {
  person: ['full_name', 'ims_reference', 'date_of_birth', 'sex', 'nationality', 'status', 'threat_level'],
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

export function NodeDetailCard({
  nodeId, filters, refreshKey, inWorkspace, onClose, onAction, onNavigate, onOpenFull,
}: Props) {
  const [data, setData] = useState<EntityResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true); setError(null); setData(null)
    intelApi.entity(nodeId, filters)
      .then(r => { if (!cancelled) setData(r.data) })
      .catch(e => { if (!cancelled) setError(apiErrorMessage(e, 'Could not load this entity.')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [nodeId, filters, refreshKey])

  // Escape closes — the card is modal in attention if not in behaviour.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const entity = data?.entity ?? null
  const summary = entity ? nodeSummary(entity) : null

  const rows = useMemo(() => {
    if (!entity) return []
    const wanted = IDENTITY[entity.type] ?? []
    const props = entity.properties ?? {}
    const out: [string, string][] = []
    for (const k of wanted) {
      const v = props[k]
      if (v !== null && v !== undefined && String(v).trim() !== '') out.push([prettyKey(k), String(v)])
    }
    for (const [k, v] of Object.entries(props)) {
      if (wanted.includes(k)) continue
      if (v === null || v === undefined || String(v).trim() === '') continue
      out.push([prettyKey(k), String(v)])
    }
    return out.slice(0, 12)
  }, [entity])

  const groups = (data?.related ?? []).filter(g => g.confidence === 'DIRECT').slice(0, 4)
  const relatedCount = (data?.related ?? []).reduce((n, g) => n + g.items.length, 0)

  return (
    // `theme-surface` re-asserts the light token set inside a dark region, so the
    // card is white in BOTH themes rather than only in light mode.
    <div
      role="dialog"
      aria-label="Entity details"
      className={clsx(
        'theme-surface absolute right-4 top-4 z-50 w-[min(26rem,calc(100%-2rem))]',
        'overflow-hidden rounded-2xl bg-[#ffffff] shadow-2xl ring-1 ring-black/10',
      )}
    >
      {/* Dark blue header — the one saturated band on the card, so the eye lands
          on the title before the grid. */}
      <header className="force-dark flex items-start gap-2.5 bg-brand-500 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-white">
            {loading && !entity ? 'Loading…' : summary?.title ?? 'Entity'}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 truncate text-[13px] text-white/70">
            <span className="rounded bg-white/15 px-1.5 py-px font-semibold uppercase tracking-wide">
              {entity ? ENTITY_LABEL[entity.type] : '—'}
            </span>
            {summary?.subtitle && <span className="truncate">{summary.subtitle}</span>}
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close details"
          className="shrink-0 rounded p-0.5 text-white/70 transition hover:bg-white/15 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="max-h-[min(30rem,60vh)] overflow-y-auto">
        {loading && (
          <p className="flex items-center justify-center gap-2 px-4 py-10 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        )}

        {error && !loading && (
          <p className="m-4 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" /> {error}
          </p>
        )}

        {data?.restricted && (
          <div className="m-4 rounded-lg bg-amber-50 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
              <Lock className="h-3.5 w-3.5" /> {data.message}
            </p>
            <p className="mt-1 text-[13px] leading-snug text-amber-700">
              The connection is shown because knowing this record exists is part of the
              picture. Its content is withheld.
            </p>
          </div>
        )}

        {entity && !data?.restricted && (
          <>
            {/* Identity — a two-column grid, ruled, so a value can be read off
                against its label without counting rows. */}
            <dl className="px-4 py-3">
              {rows.length === 0 && (
                <p className="py-2 text-xs italic text-slate-500">
                  No attributes are recorded on this entity.
                </p>
              )}
              {rows.map(([k, v], i) => (
                <div
                  key={`${k}-${i}`}
                  className="grid grid-cols-[8.5rem_1fr] gap-3 border-b border-slate-200 py-1.5 last:border-0"
                >
                  <dt className="text-[12px] font-semibold uppercase leading-4 tracking-wide text-slate-500">
                    {k}
                  </dt>
                  <dd className="min-w-0 break-words text-xs font-medium leading-4 text-slate-900">
                    {v}
                  </dd>
                </div>
              ))}
              {(entity.first_seen || entity.last_seen) && (
                <p className="pt-2 text-[12px] text-slate-500">
                  First recorded {shortDate(entity.first_seen)} · last updated {shortDate(entity.last_seen)}
                </p>
              )}
            </dl>

            {/* Confirmed connections — the reason the node is on the graph. */}
            {groups.length > 0 && (
              <div className="border-t border-slate-200 px-4 py-3">
                <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-slate-500">
                  Confirmed connections ({relatedCount})
                </h4>
                <div className="space-y-2">
                  {groups.map(group => (
                    <div key={group.relationship + group.confidence}>
                      <p className="mb-1 text-[13px] font-semibold text-slate-700">
                        {relationMeta(group.relationship).label}
                      </p>
                      <ul className="space-y-0.5">
                        {group.items.slice(0, 4).map(item => (
                          <li key={item.node.id}>
                            <button
                              onClick={() => onNavigate(item.node.id)}
                              className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left transition hover:bg-slate-100"
                            >
                              {item.node.restricted && <Lock className="h-3 w-3 shrink-0 text-amber-600" />}
                              <span className="min-w-0 flex-1 truncate text-xs text-slate-800">
                                {item.node.label}
                              </span>
                              <ChevronRight className="h-3 w-3 shrink-0 text-slate-400" />
                            </button>
                          </li>
                        ))}
                        {group.items.length > 4 && (
                          <li className="px-1.5 text-[12px] text-slate-500">
                            +{group.items.length - 4} more
                          </li>
                        )}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data && data.sources.length > 0 && (
              <p className="border-t border-slate-200 px-4 py-2 text-[12px] text-slate-500">
                Assembled from {data.sources.length} source record
                {data.sources.length !== 1 ? 's' : ''}
                {!!data.restricted_count && data.restricted_count > 0
                  && ` · ${data.restricted_count} related record${data.restricted_count === 1 ? '' : 's'} restricted`}
              </p>
            )}
          </>
        )}
      </div>

      {/* Actions. Dark blue on white, so the footer reads as part of the card
          rather than as the page showing through. */}
      {entity && !data?.restricted && (
        <footer className="flex flex-wrap gap-1 border-t border-slate-200 bg-slate-50 px-3 py-2.5">
          <CardAction icon={Network} onClick={() => onAction('expand', entity.id)}>Expand</CardAction>
          <CardAction icon={MapPin} onClick={() => onAction('map', entity.id)}>Map</CardAction>
          <CardAction icon={Clock} onClick={() => onAction('timeline', entity.id)}>Timeline</CardAction>
          <CardAction icon={Search} onClick={() => onAction('investigate', entity.id)}>Investigate</CardAction>
          <CardAction icon={Star} onClick={() => onAction('workspace', entity.id)} active={inWorkspace}>
            {inWorkspace ? 'Collected' : 'Collect'}
          </CardAction>
          <CardAction icon={FileText} onClick={onOpenFull}>Full record</CardAction>
        </footer>
      )}
    </div>
  )
}

function CardAction({ icon: Icon, children, onClick, active }: {
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
  onClick: () => void
  active?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-semibold transition',
        active
          ? 'bg-accent-500 text-white'
          : 'bg-brand-500/10 text-brand-500 hover:bg-brand-500/20',
      )}
    >
      <Icon className="h-3 w-3" />
      {children}
    </button>
  )
}
