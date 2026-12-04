'use client'

import { useState } from 'react'
import type { Correlation, GraphNode } from '@/lib/intel-client'
import { ENTITY_COLOR } from '@/lib/intel-client'
import { AlertTriangle, ChevronDown, ChevronRight, Search } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Correlation / lead panel (spec §13).
//
// Wording matters more than layout here. These are patterns in how records were
// filed, and the panel says so — the standing caveat at the top is not
// decoration, it is the difference between a lead register and an accusation
// engine. Each card gives the pattern, the caveat the backend attached to it,
// the entities involved, and the source records behind it.
// ---------------------------------------------------------------------------

interface Props {
  correlations: Correlation[]
  nodes: GraphNode[]
  onFocus: (nodeIds: string[]) => void
  onSelectNode: (nodeId: string) => void
  activeId?: string | null
}

const STRENGTH_CLS: Record<string, string> = {
  HIGH:   'border-orange-800 bg-orange-950/40 text-orange-300',
  MEDIUM: 'border-amber-900 bg-amber-950/30 text-amber-300',
  LOW:    'border-slate-700 bg-slate-800/40 text-slate-300',
}

const STRENGTH_LABEL: Record<string, string> = {
  HIGH: 'Strong pattern',
  MEDIUM: 'Notable pattern',
  LOW: 'Weak pattern',
}

export function CorrelationsPanel({
  correlations, nodes, onFocus, onSelectNode, activeId,
}: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const byId = new Map(nodes.map(n => [n.id, n]))

  const toggle = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      <div className="border-b border-slate-800 p-3">
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
          Correlations &amp; leads
          <span className="ml-auto font-mono text-[12px] font-normal text-slate-500">
            {correlations.length}
          </span>
        </h3>
        <p className="mt-1.5 text-[12px] leading-snug text-slate-500">
          These are patterns in how records were filed across institutions. A pattern is a
          reason to look, not a finding — none of it asserts wrongdoing, and every one of
          them has an innocent explanation that has to be excluded first.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5">
        {correlations.length === 0 && (
          <p className="py-8 text-center text-xs text-slate-500">
            No cross-record patterns were detected for this subject at the current depth.
          </p>
        )}

        <div className="space-y-2">
          {correlations.map(c => {
            const open = expanded.has(c.id)
            const active = activeId === c.id
            return (
              <div
                key={c.id}
                className={clsx(
                  'overflow-hidden rounded-lg border transition',
                  active ? 'border-sky-700 bg-sky-950/20' : 'border-slate-800 bg-slate-950'
                )}
              >
                <button
                  onClick={() => toggle(c.id)}
                  className="flex w-full items-start gap-2 p-2.5 text-left transition hover:bg-slate-800/50"
                >
                  {open ? <ChevronDown className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                        : <ChevronRight className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold leading-snug text-slate-200">
                      {c.headline}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className={clsx(
                        'rounded border px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                        STRENGTH_CLS[c.strength]
                      )}>
                        {STRENGTH_LABEL[c.strength]}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">
                        {c.kind.replace(/_/g, ' ').toLowerCase()}
                      </span>
                      <span className="text-[11px] text-slate-600">
                        {c.node_ids.length} entit{c.node_ids.length === 1 ? 'y' : 'ies'}
                      </span>
                    </div>
                  </div>
                </button>

                {open && (
                  <div className="border-t border-slate-800 p-2.5">
                    <p className="text-[12px] leading-relaxed text-slate-400">{c.detail}</p>

                    <div className="mt-2">
                      <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        Entities involved
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {c.node_ids.slice(0, 12).map(id => {
                          const node = byId.get(id)
                          if (!node) return null
                          return (
                            <button
                              key={id}
                              onClick={() => onSelectNode(id)}
                              className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-white"
                            >
                              <span className="h-1.5 w-1.5 rounded-full"
                                style={{ background: ENTITY_COLOR[node.type] }} />
                              <span className="max-w-[130px] truncate">{node.label}</span>
                            </button>
                          )
                        })}
                        {c.node_ids.length > 12 && (
                          <span className="px-1 py-0.5 text-[11px] text-slate-600">
                            +{c.node_ids.length - 12} more
                          </span>
                        )}
                      </div>
                    </div>

                    {c.provenance.length > 0 && (
                      <div className="mt-2">
                        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                          Source records
                        </p>
                        <ul className="space-y-0.5">
                          {c.provenance.map((p, i) => (
                            <li key={i} className="truncate text-[11px] text-slate-500">
                              • {p.record_type}
                              {p.source_institution ? ` · ${p.source_institution}` : ''}
                              {p.reference ? ` · ${p.reference}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <button
                      onClick={() => onFocus(c.node_ids)}
                      className="mt-2.5 flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[12px] font-medium text-slate-300 transition hover:border-sky-700 hover:text-sky-300"
                    >
                      <Search className="h-3 w-3" />
                      Highlight in graph
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
