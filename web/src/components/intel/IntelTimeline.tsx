'use client'

import { useMemo, useState } from 'react'
import {
  TIMELINE_KIND_COLOR, type TimelineEvent, type TimelineKind, dateTime,
} from '@/lib/intel-client'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Chronological intelligence timeline (spec §7).
//
// The point of this view is that individual records never show it: a case file
// from 2022 and a custody record from 2024 look unrelated until they are put on
// one axis. Events are grouped by year, filterable by year, institution and
// event kind, and every row names the source record that produced it.
//
// Inferred entries are marked. An event that reached the timeline through a
// name match is evidence of a *possible* history, not a history.
// ---------------------------------------------------------------------------

interface Props {
  events: TimelineEvent[]
  selectedNodeId?: string | null
  onSelectEvent?: (event: TimelineEvent) => void
  height?: number
}

const KIND_LABEL: Record<TimelineKind, string> = {
  REGISTRATION: 'Registration',
  CASE: 'Case',
  CRIME: 'Crime',
  WARRANT: 'Warrant',
  CUSTODY: 'Custody',
  RELEASE: 'Release',
  SIGHTING: 'Sighting',
  REPORT: 'Report',
  ALERT: 'Alert',
  DOCUMENT: 'Document',
  OTHER: 'Other',
}

export function IntelTimeline({ events, selectedNodeId, onSelectEvent, height = 460 }: Props) {
  const [year, setYear] = useState<string>('ALL')
  const [kind, setKind] = useState<string>('ALL')
  const [institution, setInstitution] = useState<string>('ALL')

  const years = useMemo(() => {
    const s = new Set<string>()
    for (const e of events) s.add(e.at.slice(0, 4))
    return [...s].sort((a, b) => b.localeCompare(a))
  }, [events])

  const kinds = useMemo(() => {
    const s = new Set<TimelineKind>()
    for (const e of events) s.add(e.kind)
    return [...s]
  }, [events])

  const institutions = useMemo(() => {
    const s = new Set<string>()
    for (const e of events) if (e.institution) s.add(e.institution)
    return [...s].sort()
  }, [events])

  const filtered = useMemo(() => {
    return events
      .filter(e =>
        (year === 'ALL' || e.at.slice(0, 4) === year) &&
        (kind === 'ALL' || e.kind === kind) &&
        (institution === 'ALL' || e.institution === institution)
      )
      .sort((a, b) => a.at.localeCompare(b.at))
  }, [events, year, kind, institution])

  const grouped = useMemo(() => {
    const map = new Map<string, TimelineEvent[]>()
    for (const e of filtered) {
      const y = e.at.slice(0, 4)
      const list = map.get(y)
      if (list) list.push(e)
      else map.set(y, [e])
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [filtered])

  const span = useMemo(() => {
    if (filtered.length === 0) return null
    return { from: filtered[0].at.slice(0, 10), to: filtered[filtered.length - 1].at.slice(0, 10) }
  }, [filtered])

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900" style={{ height }}>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 p-2.5">
        <Select value={year} onChange={setYear} label="Year"
          options={[['ALL', 'All years'], ...years.map(y => [y, y] as [string, string])]} />
        <Select value={kind} onChange={setKind} label="Type"
          options={[['ALL', 'All events'], ...kinds.map(k => [k, KIND_LABEL[k] ?? k] as [string, string])]} />
        {institutions.length > 1 && (
          <Select value={institution} onChange={setInstitution} label="Institution"
            options={[['ALL', 'All institutions'], ...institutions.map(i => [i, i] as [string, string])]} />
        )}
        <span className="ml-auto text-[12px] text-slate-500">
          {filtered.length} of {events.length} events
          {span && ` · ${span.from} → ${span.to}`}
        </span>
      </div>

      {/* Events */}
      <div className="flex-1 overflow-y-auto p-3">
        {grouped.length === 0 && (
          <p className="py-8 text-center text-xs text-slate-500">
            {events.length === 0
              ? 'No dated records were found for this subject.'
              : 'No events match the current timeline filters.'}
          </p>
        )}

        {grouped.map(([y, list]) => (
          <div key={y} className="mb-4 last:mb-0">
            <div className="mb-2 flex items-center gap-2">
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-bold text-slate-300">{y}</span>
              <span className="text-[12px] text-slate-600">
                {list.length} event{list.length === 1 ? '' : 's'}
              </span>
              <div className="h-px flex-1 bg-slate-800" />
            </div>

            <div className="relative space-y-2 pl-4">
              {/* Spine */}
              <div className="absolute bottom-1 left-[5px] top-1 w-px bg-slate-800" />

              {list.map(e => {
                const active = selectedNodeId === e.node_id
                const color = TIMELINE_KIND_COLOR[e.kind] ?? 'rgb(var(--c-slate-500))'
                return (
                  <button
                    key={e.id}
                    onClick={() => onSelectEvent?.(e)}
                    className={clsx(
                      'relative block w-full rounded-lg border px-3 py-2 text-left transition',
                      active
                        ? 'border-slate-600 bg-slate-800'
                        : 'border-slate-800 bg-slate-950 hover:border-slate-700 hover:bg-slate-900'
                    )}
                  >
                    <span
                      className="absolute -left-[13px] top-3.5 h-2.5 w-2.5 rounded-full ring-4 ring-slate-900"
                      style={{ background: color }}
                    />
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-200">{e.title}</p>
                      <span className="shrink-0 font-mono text-[12px] text-slate-500">
                        {e.at.slice(0, 10)}
                      </span>
                    </div>
                    {e.detail && (
                      <p className="mt-0.5 line-clamp-2 text-[13px] text-slate-400">{e.detail}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide"
                        style={{ background: `${color}22`, color }}
                      >
                        {KIND_LABEL[e.kind] ?? e.kind}
                      </span>
                      {e.confidence === 'INFERRED' && (
                        <span
                          className="rounded bg-amber-950 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-400"
                          title="This event was linked to the subject by a name match, not a confirmed identifier"
                        >
                          Inferred
                        </span>
                      )}
                      {e.institution && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">
                          {e.institution}
                        </span>
                      )}
                      {e.location && (
                        <span className="truncate text-[11px] text-slate-500">📍 {e.location}</span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-[11px] text-slate-600">
                      Source: {e.provenance.record_type}
                      {e.provenance.reference ? ` · ${e.provenance.reference}` : ''}
                      {e.provenance.recorded_at ? ` · recorded ${dateTime(e.provenance.recorded_at)}` : ''}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Select({ value, onChange, label, options }: {
  value: string
  onChange: (v: string) => void
  label: string
  options: [string, string][]
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[12px] text-slate-300 outline-none focus:border-slate-500"
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
}
