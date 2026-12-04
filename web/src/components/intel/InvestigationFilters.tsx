'use client'

import { useState } from 'react'
import type { IntelFilters } from '@/lib/intel-client'
import {
  TIME_PRESETS, DISTANCE_OPTIONS, resolveTimePreset, type TimePreset,
} from '@/lib/intel-graph-view'
import { SlidersHorizontal, X, Clock, MapPin, Building2 } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Investigation filters (spec §11).
//
// Every change applies immediately to the graph, map and timeline — there is no
// Apply button and no reload. The three filters investigators reach for most
// (time, institution, distance) sit on the bar itself; the administrative
// hierarchy and status filters live one click deeper so the bar stays readable.
// ---------------------------------------------------------------------------

const INSTITUTIONS = ['NISS', 'RNP', 'RIB', 'RDF', 'RCS']
const CASE_STATUSES = ['OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION', 'CLOSED', 'COLD']

interface Props {
  filters: IntelFilters
  onFiltersChange: (f: IntelFilters) => void
  timePreset: TimePreset
  onTimePresetChange: (p: TimePreset) => void
  proximityKm: number | null
  onProximityChange: (km: number | null) => void
  /** Number of map points currently drawn, so the distance filter shows effect. */
  mappedCount?: number
}

export function InvestigationFilters({
  filters, onFiltersChange, timePreset, onTimePresetChange,
  proximityKm, onProximityChange, mappedCount,
}: Props) {
  const [expanded, setExpanded] = useState(false)

  const set = (key: keyof IntelFilters, value: string) => {
    onFiltersChange({ ...filters, [key]: value || undefined })
  }

  const applyPreset = (preset: TimePreset) => {
    onTimePresetChange(preset)
    if (preset === 'custom') return
    const { from, to } = resolveTimePreset(preset)
    onFiltersChange({ ...filters, date_from: from, date_to: to })
  }

  const activeCount =
    Object.entries(filters).filter(([, v]) => v !== undefined && String(v).trim() !== '').length +
    (proximityKm !== null ? 1 : 0)

  const clearAll = () => {
    onFiltersChange({})
    onTimePresetChange('all')
    onProximityChange(null)
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900">
      <div className="flex flex-wrap items-center gap-2 p-2.5">
        {/* Time */}
        <div className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <div className="flex flex-wrap gap-1">
            {TIME_PRESETS.map(p => (
              <button
                key={p.key}
                onClick={() => applyPreset(p.key)}
                className={clsx(
                  'rounded-lg px-2 py-1 text-[12px] font-medium transition',
                  timePreset === p.key
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <span className="hidden h-4 w-px bg-slate-700 sm:block" />

        {/* Institution */}
        <div className="flex items-center gap-1.5">
          <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <select
            value={filters.institution ?? ''}
            onChange={e => set('institution', e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[12px] text-slate-300 outline-none focus:border-sky-600"
          >
            <option value="">All institutions</option>
            {INSTITUTIONS.map(i => <option key={i} value={i}>{i}</option>)}
          </select>
        </div>

        <span className="hidden h-4 w-px bg-slate-700 sm:block" />

        {/* Distance */}
        <div className="flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <select
            value={proximityKm === null ? '' : String(proximityKm)}
            onChange={e => onProximityChange(e.target.value === '' ? null : Number(e.target.value))}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[12px] text-slate-300 outline-none focus:border-sky-600"
            title="Limit mapped locations to a radius around the subject's own location"
          >
            {DISTANCE_OPTIONS.map(d => (
              <option key={d.label} value={d.km === null ? '' : String(d.km)}>{d.label}</option>
            ))}
          </select>
          {mappedCount !== undefined && (
            <span className="text-[12px] text-slate-600">{mappedCount} mapped</span>
          )}
        </div>

        <button
          onClick={() => setExpanded(v => !v)}
          className={clsx(
            'ml-auto flex items-center gap-1 rounded-lg border px-2 py-1 text-[12px] font-medium transition',
            expanded || activeCount > 0
              ? 'border-sky-700 bg-sky-950 text-sky-300'
              : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600'
          )}
        >
          <SlidersHorizontal className="h-3 w-3" />
          More
          {activeCount > 0 && (
            <span className="rounded bg-sky-800 px-1 text-[11px] font-bold text-white">{activeCount}</span>
          )}
        </button>

        {activeCount > 0 && (
          <button
            onClick={clearAll}
            className="flex items-center gap-1 text-[12px] font-medium text-slate-500 transition hover:text-red-400"
          >
            <X className="h-3 w-3" /> Clear
          </button>
        )}
      </div>

      {expanded && (
        <div className="grid gap-2 border-t border-slate-800 p-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {timePreset === 'custom' && (
            <>
              <Field label="From date">
                <input
                  type="date"
                  value={filters.date_from ?? ''}
                  onChange={e => set('date_from', e.target.value)}
                  className={INPUT_CLS}
                />
              </Field>
              <Field label="To date">
                <input
                  type="date"
                  value={filters.date_to ?? ''}
                  onChange={e => set('date_to', e.target.value)}
                  className={INPUT_CLS}
                />
              </Field>
            </>
          )}
          <Field label="Case status">
            <select value={filters.case_status ?? ''} onChange={e => set('case_status', e.target.value)} className={INPUT_CLS}>
              <option value="">Any</option>
              {CASE_STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
            </select>
          </Field>
          <Field label="Crime type">
            <input value={filters.crime_type ?? ''} onChange={e => set('crime_type', e.target.value)}
              placeholder="e.g. HOMICIDE" className={INPUT_CLS} />
          </Field>
          <Field label="Province">
            <input value={filters.province ?? ''} onChange={e => set('province', e.target.value)} className={INPUT_CLS} />
          </Field>
          <Field label="District">
            <input value={filters.district ?? ''} onChange={e => set('district', e.target.value)} className={INPUT_CLS} />
          </Field>
          <Field label="Sector">
            <input value={filters.sector ?? ''} onChange={e => set('sector', e.target.value)} className={INPUT_CLS} />
          </Field>
          <Field label="Cell">
            <input value={filters.cell ?? ''} onChange={e => set('cell', e.target.value)} className={INPUT_CLS} />
          </Field>
          <Field label="Village">
            <input value={filters.village ?? ''} onChange={e => set('village', e.target.value)} className={INPUT_CLS} />
          </Field>
        </div>
      )}
    </div>
  )
}

const INPUT_CLS =
  'w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[13px] text-slate-200 placeholder-slate-600 outline-none focus:border-sky-600'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      {children}
    </label>
  )
}
