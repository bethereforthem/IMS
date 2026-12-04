'use client'

import { useMemo, useState } from 'react'
import type { Correlation, GraphNode, GraphEdge, GeoPoint, Provenance } from '@/lib/intel-client'
import { ENTITY_COLOR } from '@/lib/intel-client'
import { haversineKm, relationMeta, FINDING_META } from '@/lib/intel-graph-view'
import { EvidenceModal } from './EvidenceModal'
import { AlertTriangle, Eye, Crosshair, ChevronRight, Lightbulb } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Insights and investigative leads (spec §20, §21).
//
// Replaces the older correlations list. Three changes matter:
//
//   • Every insight is one short sentence an investigator can act on, with the
//     caveat behind "View Evidence" rather than in front of it.
//   • Every insight exposes the records it came from, so nothing has to be
//     taken on trust.
//   • A small set of "what should I look at next" leads is derived from the
//     graph on the client — recurring roles, bridges between cases, proximity —
//     each carrying the provenance of the records that produced it.
//
// The standing caveat at the top is load-bearing, not decoration: it is the
// line between a lead register and an accusation engine.
// ---------------------------------------------------------------------------

interface Props {
  correlations: Correlation[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  geo: GeoPoint[]
  subjectId: string | null
  /** Radius in km for the proximity lead; null disables it. */
  proximityKm: number | null
  onFocus: (nodeIds: string[]) => void
  onSelectNode: (nodeId: string) => void
}

interface Insight {
  id: string
  headline: string
  detail: string
  strength: 'HIGH' | 'MEDIUM' | 'LOW'
  nodeIds: string[]
  sources: Provenance[]
  /** Derived on the client from the graph rather than returned by the API. */
  local?: boolean
}

const STRENGTH_CLS: Record<string, string> = {
  HIGH:   'border-orange-800 bg-orange-950/40 text-orange-300',
  MEDIUM: 'border-amber-900 bg-amber-950/30 text-amber-300',
  LOW:    'border-slate-700 bg-slate-800/40 text-slate-300',
}

const STRENGTH_LABEL: Record<string, string> = {
  HIGH: 'Strong', MEDIUM: 'Notable', LOW: 'Weak',
}

export function InsightsPanel({
  correlations, nodes, edges, geo, subjectId, proximityKm, onFocus, onSelectNode,
}: Props) {
  const [open, setOpen] = useState<Insight | null>(null)
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])

  const serverInsights: Insight[] = useMemo(
    () => correlations.map(c => ({
      id: c.id,
      headline: c.headline,
      detail: c.detail,
      strength: c.strength,
      nodeIds: c.node_ids,
      sources: c.provenance,
    })),
    [correlations],
  )

  const localInsights = useMemo(
    () => deriveLocalInsights({ nodes, edges, geo, subjectId, proximityKm, byId }),
    [nodes, edges, geo, subjectId, proximityKm, byId],
  )

  const insights = useMemo(() => {
    const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 }
    return [...serverInsights, ...localInsights]
      .sort((a, b) => rank[a.strength] - rank[b.strength] || b.nodeIds.length - a.nodeIds.length)
  }, [serverInsights, localInsights])

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      <div className="border-b border-slate-800 p-3">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
          <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
          Insights &amp; leads
          <span className="ml-auto font-mono text-[12px] font-normal text-slate-500">{insights.length}</span>
        </h3>
        <p className="mt-1.5 text-[12px] leading-snug text-slate-500">
          Patterns in how records were filed. A pattern is a reason to look, never a finding —
          open <span className="text-slate-400">View Evidence</span> to check the records behind
          any of them.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5">
        {insights.length === 0 && (
          <p className="py-8 text-center text-xs text-slate-500">
            No cross-record patterns detected for this subject at the current depth.
            Expand relationships to widen the search.
          </p>
        )}

        <div className="space-y-2">
          {insights.map(ins => (
            <div key={ins.id} className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
              <div className="p-2.5">
                <p className="text-[13px] font-semibold leading-snug text-slate-200">{ins.headline}</p>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className={clsx(
                    'rounded border px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                    STRENGTH_CLS[ins.strength]
                  )}>
                    {STRENGTH_LABEL[ins.strength]}
                  </span>
                  <span className={clsx(
                    'rounded border px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                    FINDING_META.ANALYSIS.cls
                  )}>
                    {FINDING_META.ANALYSIS.label}
                  </span>
                  <span className="text-[11px] text-slate-600">
                    {ins.nodeIds.length} entit{ins.nodeIds.length === 1 ? 'y' : 'ies'}
                  </span>
                </div>

                {/* Entity chips — the fastest route from a lead to the record */}
                <div className="mt-2 flex flex-wrap gap-1">
                  {ins.nodeIds.slice(0, 6).map(id => {
                    const node = byId.get(id)
                    if (!node) return null
                    return (
                      <button
                        key={id}
                        onClick={() => onSelectNode(id)}
                        className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-white"
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: ENTITY_COLOR[node.type] }} />
                        <span className="max-w-[120px] truncate">{node.label}</span>
                      </button>
                    )
                  })}
                  {ins.nodeIds.length > 6 && (
                    <span className="px-1 py-0.5 text-[11px] text-slate-600">+{ins.nodeIds.length - 6}</span>
                  )}
                </div>

                <div className="mt-2 flex gap-1.5">
                  <button
                    onClick={() => setOpen(ins)}
                    className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[12px] font-medium text-slate-300 transition hover:border-amber-700 hover:text-amber-300"
                  >
                    <Eye className="h-3 w-3" /> View Evidence
                  </button>
                  <button
                    onClick={() => onFocus(ins.nodeIds)}
                    className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[12px] font-medium text-slate-300 transition hover:border-sky-700 hover:text-sky-300"
                  >
                    <Crosshair className="h-3 w-3" /> Highlight
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {open && (
        <EvidenceModal
          title={open.headline}
          detail={open.detail}
          sources={open.sources}
          entities={open.nodeIds.map(id => byId.get(id)).filter(Boolean) as GraphNode[]}
          onOpenEntity={onSelectNode}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Client-derived leads
//
// These complement the server's correlations with questions that are cheap to
// answer from the graph already in memory: is anything near anything else, does
// a person hold conflicting roles, does one entity bridge two case files.
// Each carries the provenance of the records it was computed from, so "View
// Evidence" works identically for local and server insights.
// ---------------------------------------------------------------------------

function deriveLocalInsights(input: {
  nodes: GraphNode[]
  edges: GraphEdge[]
  geo: GeoPoint[]
  subjectId: string | null
  proximityKm: number | null
  byId: Map<string, GraphNode>
}): Insight[] {
  const { nodes, edges, geo, proximityKm, byId } = input
  const out: Insight[] = []
  const visible = (id: string) => {
    const n = byId.get(id)
    return n && !n.restricted ? n : null
  }

  // ── Proximity: crime scenes close to one another ────────────────────────
  if (proximityKm !== null) {
    const scenes = geo.filter(g => g.kind === 'CRIME_SCENE' || g.kind === 'INCIDENT')
    const pairs: { a: GeoPoint; b: GeoPoint; km: number }[] = []
    for (let i = 0; i < scenes.length; i++) {
      for (let j = i + 1; j < scenes.length; j++) {
        const km = haversineKm(scenes[i], scenes[j])
        if (km <= proximityKm) pairs.push({ a: scenes[i], b: scenes[j], km })
      }
    }
    if (pairs.length > 0) {
      const involved = new Set<string>()
      const sources: Provenance[] = []
      for (const p of pairs.slice(0, 12)) {
        involved.add(p.a.subject_node_id ?? p.a.node_id)
        involved.add(p.b.subject_node_id ?? p.b.node_id)
        sources.push(p.a.provenance, p.b.provenance)
      }
      const closest = pairs.reduce((m, p) => (p.km < m.km ? p : m), pairs[0])
      out.push({
        id: 'local:proximity',
        headline: `${pairs.length} pair${pairs.length === 1 ? '' : 's'} of recorded incidents fall within ${proximityKm} km of each other.`,
        detail:
          `The closest pair is ${closest.km.toFixed(2)} km apart: "${closest.a.label}" and "${closest.b.label}". ` +
          'Physical proximity between incidents can reflect a shared operating area, but it just as often reflects ' +
          'population density or a single station\'s catchment. Check the dates and the reporting institution before ' +
          'treating this as a link.',
        strength: pairs.length >= 4 ? 'MEDIUM' : 'LOW',
        nodeIds: [...involved].filter(id => visible(id)),
        sources: dedupe(sources),
        local: true,
      })
    }
  }

  // ── Conflicting roles: witness in one case, suspect in another ──────────
  const roleMap = new Map<string, Map<string, string[]>>()  // person → role → case ids
  for (const e of edges) {
    const meta = relationMeta(e.type)
    if (meta.group !== 'Case involvement') continue
    const person = visible(e.source)?.type === 'person' ? e.source
      : visible(e.target)?.type === 'person' ? e.target : null
    if (!person) continue
    const other = person === e.source ? e.target : e.source
    if (visible(other)?.type !== 'case') continue

    const roles = roleMap.get(person) ?? new Map<string, string[]>()
    const list = roles.get(meta.label) ?? []
    if (!list.includes(other)) list.push(other)
    roles.set(meta.label, list)
    roleMap.set(person, roles)
  }

  for (const [personId, roles] of roleMap) {
    const roleNames = [...roles.keys()]
    const conflicting = roleNames.some(r => /suspect/i.test(r)) &&
                        roleNames.some(r => /victim|witness/i.test(r))
    if (!conflicting) continue
    const person = visible(personId)
    if (!person) continue
    const caseIds = [...new Set(roleNames.flatMap(r => roles.get(r)!))]
    out.push({
      id: `local:roles:${personId}`,
      headline: `${person.label} appears as ${roleNames.map(r => r.toLowerCase()).join(' and ')} across ${caseIds.length} case files.`,
      detail:
        'A person recorded on both sides of different investigations is common and frequently innocent — recurring ' +
        'victims and recurring witnesses both exist, and community members are often named repeatedly. It is surfaced ' +
        'so the roles can be checked against each case file rather than assumed.',
      strength: 'MEDIUM',
      nodeIds: [personId, ...caseIds],
      sources: dedupe(
        edges
          .filter(e => e.source === personId || e.target === personId)
          .map(e => e.provenance)
      ),
      local: true,
    })
  }

  // ── Next steps: unexplored high-value branches ──────────────────────────
  const degreeCount = new Map<string, number>()
  for (const e of edges) {
    degreeCount.set(e.source, (degreeCount.get(e.source) ?? 0) + 1)
    degreeCount.set(e.target, (degreeCount.get(e.target) ?? 0) + 1)
  }
  const leads = nodes.filter(n =>
    !n.restricted &&
    (n.type === 'phone' || n.type === 'vehicle' || n.type === 'location') &&
    (degreeCount.get(n.id) ?? 0) === 1
  )
  if (leads.length >= 2) {
    out.push({
      id: 'local:next-steps',
      headline: `${leads.length} identifiers in this graph have only one recorded link — each is an unexplored lead.`,
      detail:
        `Unexpanded: ${leads.slice(0, 8).map(n => n.label).join(', ')}${leads.length > 8 ? '…' : ''}. ` +
        'Expanding one of these may connect the subject to records that are not yet in view. An identifier with a ' +
        'single link is not itself suspicious — it simply has not been followed yet.',
      strength: 'LOW',
      nodeIds: leads.slice(0, 12).map(n => n.id),
      sources: dedupe(leads.flatMap(n => n.provenance)),
      local: true,
    })
  }

  return out
}

function dedupe(list: Provenance[]): Provenance[] {
  const seen = new Set<string>()
  const out: Provenance[] = []
  for (const p of list) {
    const key = `${p.source_table}:${p.source_id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
    if (out.length >= 10) break
  }
  return out
}
