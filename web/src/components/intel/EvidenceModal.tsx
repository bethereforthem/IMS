'use client'

import { ENTITY_COLOR, ENTITY_LABEL, shortDate, dateTime, type GraphNode, type Provenance } from '@/lib/intel-client'
import { FINDING_META } from '@/lib/intel-graph-view'
import { X, FileText, AlertTriangle } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// "View Evidence" (spec §21).
//
// Every insight the system surfaces has to be checkable. This modal shows the
// underlying source records behind one insight — which institution recorded
// what, under which reference, when — so an investigator can go and read the
// originals rather than taking a generated sentence on trust.
//
// It leads with the caveat, not the claim. The pattern is stated once at the
// top, immediately labelled an analytical finding, and the rest of the modal is
// the evidence.
// ---------------------------------------------------------------------------

interface Props {
  title: string
  detail: string
  sources: Provenance[]
  entities: GraphNode[]
  onOpenEntity: (nodeId: string) => void
  onClose: () => void
}

export function EvidenceModal({ title, detail, sources, entities, onOpenEntity, onClose }: Props) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-slate-800 px-5 py-3.5">
          <FileText className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-white">Supporting evidence</h2>
            <p className="text-[13px] text-slate-400">
              The records behind this finding
            </p>
          </div>
          <button onClick={onClose} className="shrink-0 text-slate-500 transition hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {/* The finding, clearly labelled as analysis */}
          <div className={clsx('rounded-lg border p-3', FINDING_META.ANALYSIS.cls)}>
            <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide">
              <AlertTriangle className="h-3 w-3" /> {FINDING_META.ANALYSIS.label}
            </p>
            <p className="mt-1.5 text-xs font-semibold leading-snug">{title}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed opacity-90">{detail}</p>
            <p className="mt-2 border-t border-current/20 pt-2 text-[12px] leading-snug opacity-70">
              {FINDING_META.ANALYSIS.hint}
            </p>
          </div>

          {/* Entities */}
          {entities.length > 0 && (
            <section className="mt-4">
              <h3 className="mb-1.5 text-[12px] font-bold uppercase tracking-wider text-slate-500">
                Entities involved ({entities.length})
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {entities.map(n => (
                  <button
                    key={n.id}
                    onClick={() => { onOpenEntity(n.id); onClose() }}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[12px] text-slate-300 transition hover:border-slate-600 hover:text-white"
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: ENTITY_COLOR[n.type] }} />
                    <span className="max-w-[160px] truncate">{n.label}</span>
                    <span className="text-slate-600">{ENTITY_LABEL[n.type]}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Source records */}
          <section className="mt-4">
            <h3 className="mb-1.5 text-[12px] font-bold uppercase tracking-wider text-slate-500">
              Source records ({sources.length})
            </h3>
            <p className="mb-2 text-[12px] leading-snug text-slate-500">
              Quote the reference when requesting the original from the owning institution.
            </p>
            {sources.length === 0 ? (
              <p className="text-[13px] text-slate-500">
                This finding was derived from the entities above rather than from a single record.
              </p>
            ) : (
              <div className="space-y-1.5">
                {sources.map((s, i) => (
                  <div key={`${s.source_table}:${s.source_id}:${i}`}
                    className={clsx('rounded-lg border p-2.5', FINDING_META.SOURCE.cls, 'bg-slate-950')}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[13px] font-semibold text-slate-200">{s.record_type}</p>
                      {s.source_institution && (
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">
                          {s.source_institution}
                        </span>
                      )}
                    </div>
                    <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
                      {s.reference && <Meta label="Reference" value={s.reference} />}
                      {s.classification && <Meta label="Classification" value={s.classification.replace(/_/g, ' ')} />}
                      {s.occurred_at && <Meta label="Event date" value={shortDate(s.occurred_at)} />}
                      {s.recorded_at && <Meta label="Recorded" value={dateTime(s.recorded_at)} />}
                      {s.updated_at && <Meta label="Last updated" value={dateTime(s.updated_at)} />}
                      <Meta label="Source table" value={s.source_table || '—'} />
                    </dl>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="flex justify-end border-t border-slate-800 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
          >
            Close
          </button>
        </div>
      </div>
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
