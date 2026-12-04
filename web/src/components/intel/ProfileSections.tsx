'use client'

import { useState } from 'react'
import {
  ENTITY_COLOR, type PersonProfile, type ProfileField, type ProfileCounts,
  type EntityType,
} from '@/lib/intel-client'
import { pluralType } from '@/lib/intel-graph-view'
import type { NodeAction } from './NodeMenu'
import {
  CheckCircle2, AlertCircle, FlaskConical, Info, ChevronDown, ChevronRight,
} from 'lucide-react'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// Entity Intelligence Profile sections (spec §11, §12, §16, §17, §21).
//
// Three things this file is careful about:
//
// 1. A field with no value renders as "Not Available", never as a blank line.
//    An investigator has to be able to distinguish "we don't hold this" from
//    "the panel failed to draw it".
//
// 2. Generated test data is always visibly marked. The system is in testing
//    and carries fabricated values; a fabricated address that looks like an
//    institutional record is the most damaging thing this UI could produce.
//    Spec §8 asks not to clutter the profile with database metadata — table
//    names and row ids are indeed hidden behind a permission, but "this value
//    is not real" is a safety property, not metadata, so everyone sees it.
//
// 3. Every count in the investigation summary is clickable and derived from
//    real relationships, never from the profile itself.
// ---------------------------------------------------------------------------

export const NOT_AVAILABLE = 'Not Available'

// ── Completeness (spec §16) ────────────────────────────────────────────────

export function CompletenessBar({ profile }: { profile: PersonProfile }) {
  const [open, setOpen] = useState(false)
  const pct = profile.completeness.percent
  const tone = pct >= 90 ? 'emerald' : pct >= 60 ? 'sky' : pct >= 30 ? 'amber' : 'red'
  const barCls = {
    emerald: 'bg-emerald-500', sky: 'bg-sky-500', amber: 'bg-amber-500', red: 'bg-red-500',
  }[tone]

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950 p-2.5">
      <button onClick={() => setOpen(v => !v)} className="flex w-full items-center gap-2 text-left">
        {open ? <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
              : <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />}
        <span className="text-[12px] font-bold uppercase tracking-wider text-slate-500">
          Profile completeness
        </span>
        <span className="ml-auto text-xs font-bold text-slate-200">{pct}%</span>
      </button>

      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div className={clsx('h-full rounded-full transition-all', barCls)} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-slate-600">
        {profile.completeness.filled} of {profile.completeness.total} profile fields recorded
      </p>

      {open && (
        <dl className="mt-2 space-y-0.5 border-t border-slate-800 pt-2">
          {profile.groups.map(g => (
            <div key={g.name} className="flex items-center gap-1.5 text-[12px]">
              {g.complete
                ? <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                : <AlertCircle className="h-3 w-3 shrink-0 text-amber-500" />}
              <dt className="flex-1 text-slate-400">{g.name}</dt>
              <dd className={clsx('font-mono', g.complete ? 'text-emerald-400' : 'text-amber-400')}>
                {g.complete ? 'Complete' : `${g.filled}/${g.total}`}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

// ── Generated-data notice ──────────────────────────────────────────────────

export function TestDataNotice({ profile }: { profile: PersonProfile }) {
  if (profile.store_unavailable) {
    return (
      <div className="rounded-lg border border-amber-900 bg-amber-950/40 p-2.5">
        <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-amber-300">
          <Info className="h-3 w-3" /> Civil profile store unavailable
        </p>
        <p className="mt-1 text-[12px] leading-snug text-amber-200/80">
          The extended profile has not been set up on this deployment, so only registry
          identity fields are shown. Apply <span className="font-mono">person_profile_migration.sql</span>{' '}
          and run the enrichment script to populate the rest.
        </p>
      </div>
    )
  }
  if (profile.test_data_fields === 0) return null

  return (
    <div className="rounded-lg border border-violet-900 bg-violet-950/30 p-2.5">
      <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-violet-300">
        <FlaskConical className="h-3 w-3" /> Contains generated test data
      </p>
      <p className="mt-1 text-[12px] leading-snug text-violet-200/80">
        {profile.test_data_fields} field{profile.test_data_fields === 1 ? '' : 's'} in this profile
        {profile.test_data_fields === 1 ? ' was' : ' were'} generated to complete a test record and
        {profile.test_data_fields === 1 ? ' does' : ' do'} not come from any institutional source.
        Each is marked below. Case, crime and relationship data is never generated.
      </p>
    </div>
  )
}

// ── Auto-summary (spec §17) ────────────────────────────────────────────────

export function EntitySummaryText({ profile }: { profile: PersonProfile }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950 p-2.5">
      <p className="text-[13px] leading-relaxed text-slate-300">{profile.summary}</p>
      <p className="mt-1.5 border-t border-slate-800 pt-1.5 text-[11px] leading-snug text-slate-600">
        Generated from recorded data only. It describes how this person is recorded, not what they
        have done — no allegation or conclusion is implied.
      </p>
    </div>
  )
}

// ── Investigation counts (spec §12) ────────────────────────────────────────

const COUNT_SPEC: { key: keyof ProfileCounts; label: string; type?: EntityType; action?: NodeAction }[] = [
  { key: 'cases', label: 'Cases', type: 'case', action: 'cases' },
  { key: 'crimes', label: 'Crimes', type: 'crime', action: 'cases' },
  { key: 'persons', label: 'Related Persons', type: 'person', action: 'persons' },
  { key: 'locations', label: 'Locations', type: 'location', action: 'locations' },
  { key: 'vehicles', label: 'Vehicles', type: 'vehicle' },
  { key: 'organizations', label: 'Organizations', type: 'organization' },
  { key: 'documents', label: 'Documents', type: 'document' },
  { key: 'events', label: 'Events', type: 'event' },
  { key: 'suspect_records', label: 'Suspect Records' },
  { key: 'victim_records', label: 'Victim Records' },
  { key: 'witness_records', label: 'Witness Records' },
]

export function InvestigationCounts({ counts, onAction, nodeId }: {
  counts: ProfileCounts
  onAction: (action: NodeAction, nodeId: string) => void
  nodeId: string
}) {
  const shown = COUNT_SPEC.filter(c => counts[c.key] > 0)
  if (shown.length === 0) {
    return (
      <p className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 text-[13px] text-slate-500">
        No case, crime or relationship records currently link to this person.
      </p>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {shown.map(c => {
        const n = counts[c.key]
        const clickable = !!c.action
        return (
          <button
            key={c.key}
            onClick={() => c.action && onAction(c.action, nodeId)}
            disabled={!clickable}
            className={clsx(
              'flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-left transition',
              clickable ? 'hover:border-slate-600 hover:bg-slate-800' : 'cursor-default'
            )}
          >
            {c.type && (
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: ENTITY_COLOR[c.type] }} />
            )}
            <span className="text-sm font-bold text-slate-200">{n}</span>
            <span className="min-w-0 flex-1 truncate text-[12px] text-slate-500">
              {c.type && n !== 1 && ['cases', 'crimes', 'locations', 'vehicles', 'organizations', 'documents', 'events'].includes(c.key)
                ? pluralType(c.type, n)
                : c.label}
            </span>
          </button>
        )
      })}
    </div>
  )
}

// ── Profile field groups (spec §11, §21) ───────────────────────────────────

export function ProfileGroups({ profile, showTechnical }: {
  profile: PersonProfile
  /** Reveals the source-record metadata behind each value (spec §8). */
  showTechnical: boolean
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(
    // Identity and Contact answer "who is this" and "how do I reach them" —
    // those open; the address chains stay folded until asked for.
    new Set(['Birthplace', 'Domicile', 'Personal'])
  )

  const toggle = (name: string) => setCollapsed(prev => {
    const next = new Set(prev)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    return next
  })

  return (
    <div className="space-y-1.5">
      {profile.groups.map(group => {
        const open = !collapsed.has(group.name)
        return (
          <div key={group.name} className="overflow-hidden rounded-lg border border-slate-800">
            <button
              onClick={() => toggle(group.name)}
              className="flex w-full items-center gap-2 bg-slate-950 px-2.5 py-1.5 text-left transition hover:bg-slate-800"
            >
              {open ? <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
                    : <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />}
              <span className="flex-1 text-[13px] font-semibold text-slate-200">{group.name}</span>
              {group.complete
                ? <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                : <span className="font-mono text-[11px] text-amber-500">{group.filled}/{group.total}</span>}
            </button>

            {open && (
              <dl className="divide-y divide-slate-800/60 border-t border-slate-800">
                {group.fields.map(field => (
                  <FieldRow key={field.key} field={field} showTechnical={showTechnical} />
                ))}
              </dl>
            )}
          </div>
        )
      })}
    </div>
  )
}

function FieldRow({ field, showTechnical }: { field: ProfileField; showTechnical: boolean }) {
  return (
    <div className="flex items-baseline gap-2 px-2.5 py-1.5">
      <dt className="w-28 shrink-0 text-[12px] uppercase tracking-wide text-slate-500">
        {field.label}
      </dt>
      <dd className="min-w-0 flex-1">
        {field.available ? (
          <span className="flex flex-wrap items-baseline gap-1.5">
            <span className="break-words text-[13px] text-slate-200">{field.value}</span>
            {field.source === 'TEST_DATA' && (
              <span
                title="Generated to complete a test record — not from any institutional source"
                className="inline-flex items-center gap-0.5 rounded bg-violet-950 px-1 py-px text-[10px] font-bold uppercase tracking-wide text-violet-300"
              >
                <FlaskConical className="h-2 w-2" /> Test
              </span>
            )}
            {showTechnical && field.source && field.source !== 'TEST_DATA' && (
              <span className="rounded bg-slate-800 px-1 py-px text-[10px] font-medium uppercase tracking-wide text-slate-500">
                {field.source === 'REGISTRY' ? 'Registry' : 'Source record'}
              </span>
            )}
          </span>
        ) : (
          <span className="text-[13px] italic text-slate-600">{NOT_AVAILABLE}</span>
        )}
      </dd>
    </div>
  )
}
