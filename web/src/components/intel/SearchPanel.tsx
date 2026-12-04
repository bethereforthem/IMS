'use client'

import { useState } from 'react'
import {
  ENTITY_COLOR, ENTITY_LABEL, CLASSIFICATION_CLS,
  type SearchHit, type IntelFilters, type QueryKind,
} from '@/lib/intel-client'
import { Search, Loader2, SlidersHorizontal, Lock, X } from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Search bar + advanced filters (spec §1, §14).
//
// The single box takes any identifier — the backend classifies it and runs
// every matching lookup — so the operator never has to pick a search mode. The
// chips under the box report how the term was actually interpreted, which is
// the difference between "no results" and "I searched for the wrong thing".
// ---------------------------------------------------------------------------

interface Props {
  query: string
  onQueryChange: (q: string) => void
  onSubmit: () => void
  hits: SearchHit[]
  kinds: QueryKind[]
  loading: boolean
  total: number
  restrictedCount: number
  filters: IntelFilters
  onFiltersChange: (f: IntelFilters) => void
  onSelectHit: (hit: SearchHit) => void
  selectedId: string | null
}

const KIND_LABEL: Record<QueryKind, string> = {
  name: 'name',
  nid: 'National ID',
  passport: 'passport',
  phone: 'telephone',
  email: 'email',
  case_reference: 'case reference',
  ims_reference: 'IMS reference',
  vehicle: 'vehicle registration',
  location: 'location',
  date: 'date',
  free: 'free text',
}

const CASE_STATUSES = ['OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION', 'CLOSED', 'COLD']
const INSTITUTIONS = ['NISS', 'RNP', 'RIB', 'RDF', 'RCS']
const ENTITY_FILTERS = ['person', 'case', 'crime', 'location', 'phone', 'email', 'nid', 'vehicle', 'organization', 'document', 'officer', 'event']

export function SearchPanel({
  query, onQueryChange, onSubmit, hits, kinds, loading, total, restrictedCount,
  filters, onFiltersChange, onSelectHit, selectedId,
}: Props) {
  const [showFilters, setShowFilters] = useState(false)

  const activeFilterCount = Object.values(filters).filter(
    v => v !== undefined && v !== null && String(v).trim() !== ''
  ).length

  const set = (key: keyof IntelFilters, value: string) => {
    onFiltersChange({ ...filters, [key]: value || undefined })
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900">

      {/* Search bar */}
      <div className="flex items-center gap-2 p-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            value={query}
            onChange={e => onQueryChange(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') onSubmit() }}
            placeholder="Search a name, National ID, telephone, email, case or file reference, vehicle registration, location or date…"
            className="w-full rounded-lg border border-slate-700 bg-slate-800 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 outline-none transition focus:border-sky-600"
          />
          {loading && <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-slate-500" />}
        </div>
        <button
          onClick={() => setShowFilters(v => !v)}
          className={clsx(
            'flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition',
            activeFilterCount > 0
              ? 'border-sky-700 bg-sky-950 text-sky-300'
              : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600'
          )}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters
          {activeFilterCount > 0 && (
            <span className="rounded bg-sky-800 px-1.5 text-[12px] font-bold text-white">{activeFilterCount}</span>
          )}
        </button>
        <button
          onClick={onSubmit}
          disabled={query.trim().length < 2}
          className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:bg-slate-700 disabled:text-slate-500"
        >
          Search
        </button>
      </div>

      {/* How the term was read */}
      {kinds.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 text-[12px] text-slate-500">
          <span>Interpreted as:</span>
          {kinds.map(k => (
            <span key={k} className="rounded bg-slate-800 px-1.5 py-0.5 font-medium text-slate-400">
              {KIND_LABEL[k] ?? k}
            </span>
          ))}
          <span className="ml-auto">
            {total} match{total === 1 ? '' : 'es'}
            {restrictedCount > 0 && ` · ${restrictedCount} restricted`}
          </span>
        </div>
      )}

      {/* Advanced filters */}
      {showFilters && (
        <div className="border-t border-slate-800 p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <FilterSelect label="Institution" value={filters.institution ?? ''}
              onChange={v => set('institution', v)}
              options={INSTITUTIONS.map(i => [i, i])} />
            <FilterSelect label="Case status" value={filters.case_status ?? ''}
              onChange={v => set('case_status', v)}
              options={CASE_STATUSES.map(s => [s, s.replace(/_/g, ' ')])} />
            <FilterInput label="Crime type" value={filters.crime_type ?? ''}
              onChange={v => set('crime_type', v)} placeholder="e.g. HOMICIDE" />
            <FilterSelect label="Entity type" value={filters.entity_types ?? ''}
              onChange={v => set('entity_types', v)}
              options={ENTITY_FILTERS.map(t => [t, ENTITY_LABEL[t as keyof typeof ENTITY_LABEL] ?? t])} />

            <FilterInput label="From date" value={filters.date_from ?? ''}
              onChange={v => set('date_from', v)} type="date" />
            <FilterInput label="To date" value={filters.date_to ?? ''}
              onChange={v => set('date_to', v)} type="date" />
            <FilterInput label="Province" value={filters.province ?? ''}
              onChange={v => set('province', v)} placeholder="Kigali City" />
            <FilterInput label="District" value={filters.district ?? ''}
              onChange={v => set('district', v)} placeholder="Gasabo" />

            <FilterInput label="Sector" value={filters.sector ?? ''} onChange={v => set('sector', v)} />
            <FilterInput label="Cell" value={filters.cell ?? ''} onChange={v => set('cell', v)} />
            <FilterInput label="Village" value={filters.village ?? ''} onChange={v => set('village', v)} />
            <FilterInput label="Record type" value={filters.record_type ?? ''}
              onChange={v => set('record_type', v)} placeholder="Investigation Report" />
          </div>

          {activeFilterCount > 0 && (
            <button
              onClick={() => onFiltersChange({})}
              className="mt-2 flex items-center gap-1 text-[12px] font-medium text-slate-500 hover:text-slate-300"
            >
              <X className="h-3 w-3" /> Clear all filters
            </button>
          )}
        </div>
      )}

      {/* Results */}
      {hits.length > 0 && (
        <div className="max-h-72 overflow-y-auto border-t border-slate-800">
          {hits.map(hit => (
            <button
              key={hit.node.id}
              onClick={() => onSelectHit(hit)}
              className={clsx(
                'flex w-full items-start gap-2.5 border-b border-slate-800/60 px-3 py-2.5 text-left transition last:border-0',
                selectedId === hit.node.id ? 'bg-slate-800' : 'hover:bg-slate-800/60'
              )}
            >
              <span
                className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: ENTITY_COLOR[hit.node.type] }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-xs font-semibold text-slate-200">
                    {hit.node.restricted && <Lock className="mr-1 inline h-3 w-3 text-amber-500" />}
                    {hit.node.label}
                  </p>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                    {ENTITY_LABEL[hit.node.type]}
                  </span>
                  {hit.node.classification && (
                    <span className={clsx('shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold uppercase',
                      CLASSIFICATION_CLS[hit.node.classification] ?? 'bg-slate-800 text-slate-400')}>
                      {hit.node.classification.replace(/_/g, ' ')}
                    </span>
                  )}
                </div>
                {hit.node.sublabel && (
                  <p className="truncate font-mono text-[12px] text-slate-500">{hit.node.sublabel}</p>
                )}
                <p className="mt-0.5 truncate text-[12px] text-slate-500">{hit.matched_on}</p>
                {hit.node.restricted && hit.node.restricted_reason && (
                  <p className="mt-0.5 text-[12px] text-amber-500/80">{hit.node.restricted_reason}</p>
                )}
              </div>
              <div className="shrink-0 text-right">
                {hit.node.institutions.map(i => (
                  <span key={i} className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400">{i}</span>
                ))}
                <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                  {Math.round(hit.score * 100)}%
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {!loading && query.trim().length >= 2 && hits.length === 0 && kinds.length > 0 && (
        <p className="border-t border-slate-800 px-3 py-5 text-center text-xs text-slate-500">
          No records match &quot;{query.trim()}&quot; with your current filters and access level.
        </p>
      )}
    </div>
  )
}

function FilterInput({ label, value, onChange, placeholder, type = 'text' }: {
  label: string; value: string; onChange: (v: string) => void
  placeholder?: string; type?: string
}) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[13px] text-slate-200 placeholder-slate-600 outline-none focus:border-slate-500"
      />
    </label>
  )
}

function FilterSelect({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: [string, string][]
}) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[13px] text-slate-200 outline-none focus:border-slate-500"
      >
        <option value="">Any</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
}
