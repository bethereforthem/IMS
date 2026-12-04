'use client'
/**
 * My Village — the village leader's own-area register (P07, mandate 2f).
 *
 * Status level only: name, registry status, threat level, how many of the
 * channel's reports name them, and whether they carry an adverse record
 * somewhere. Never an institution, a case, a clearance, or the content of
 * another leader's report.
 *
 * The population is bounded server-side to people the community channel itself
 * recorded in this leader's village. It is deliberately NOT every registry
 * person resident there: the screening endpoint is non-enumerable by design, and
 * a village-sliced list of everyone the institutions hold a file on would be
 * exactly the enumeration oracle that design exists to prevent.
 */
import { useState, useEffect } from 'react'
import { communityApi, apiErrorMessage } from '@/lib/api'
import { StatCard } from '@/components/shared/StatCard'
import {
  Users, ShieldAlert, MapPin, Info, Loader2, AlertTriangle,
} from 'lucide-react'
import clsx from 'clsx'
import { formatDistanceToNow } from 'date-fns'
import type { VillageRegisterEntry } from '@/types'
import { InfoDot } from '@/components/shared/Tooltip'

/** Registry status as a village leader should read it — no institutional vocabulary. */
const STATUS_LABEL: Record<string, string> = {
  WANTED:           'Wanted',
  INTERPOL_FLAGGED: 'Interpol flagged',
  ARRESTED:         'Arrested',
  IN_CUSTODY:       'In custody',
  ACTIVE:           'Known to security organs',
  CONVICTED:        'Past conviction',
  RELEASED:         'Served a sentence',
  DECEASED:         'Deceased',
}

const CRITICAL_STATUSES = ['WANTED', 'INTERPOL_FLAGGED', 'ARRESTED', 'IN_CUSTODY']

const AREA_NOTE: Record<string, string> = {
  ASSIGNED: 'Scoped to the village recorded against your account.',
  REPORTED: 'No village is recorded against your account yet, so this is scoped to the '
    + 'villages you have filed reports in. Ask an administrator to set your area.',
  NONE: 'No village is recorded against your account and you have not filed a report with '
    + 'a village yet, so there is nothing to show. Ask an administrator to set your area.',
}

export default function PatrolVillagePage() {
  const [entries, setEntries] = useState<VillageRegisterEntry[]>([])
  const [areas, setAreas] = useState<string[]>([])
  const [source, setSource] = useState<'ASSIGNED' | 'REPORTED' | 'NONE'>('NONE')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    communityApi.villageRegister()
      .then(r => {
        setEntries(r.data?.entries ?? [])
        setAreas(r.data?.areas ?? [])
        setSource(r.data?.area_source ?? 'NONE')
      })
      .catch(e => setError(apiErrorMessage(e, 'Could not load your village register.')))
      .finally(() => setLoading(false))
  }, [])

  const flagged = entries.filter(e => e.flagged).length
  const critical = entries.filter(e => CRITICAL_STATUSES.includes(e.status)).length

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold text-white">My Village</h1>
          <InfoDot
            side="bottom"
            label="What this shows"
            content="Everyone recorded as living in the area you are responsible for. Being on this list is not an accusation. A row marked as flagged means another service holds a file on that person — you are told only that it exists, never what is in it."
          />
        </div>
        <p className="text-sm text-slate-400 mt-0.5">
          People recorded through community reporting in your area
        </p>
      </div>

      <div className="rounded-xl border border-slate-700 bg-slate-800/40 p-4 flex items-start gap-3">
        <MapPin className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" aria-hidden />
        <div>
          <p className="text-xs font-semibold text-slate-300">
            {areas.length ? areas.join(' · ') : 'No area set'}
          </p>
          <p className="text-xs text-slate-500 mt-1">{AREA_NOTE[source]}</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="People Recorded" value={entries.length} icon={Users}
          description="Everyone on your village register. Being on this list is not an accusation — it is the record of who lives in the area you are responsible for." />
        <StatCard label="Require Vigilance" value={critical} icon={ShieldAlert}
          variant={critical > 0 ? 'danger' : 'default'}
          description="People in your village whose status asks you to pay closer attention. Watch and report; do not act on this on your own." />
        <StatCard label="Flagged Elsewhere" value={flagged} icon={AlertTriangle}
          variant={flagged > 0 ? 'warn' : 'default'}
          sub={flagged ? 'Security organs hold a record' : undefined}
          description="People on your register who also appear in another service's records. The other service holds the detail — you are only told that it exists." />
      </div>

      {error && (
        <p className="flex items-center gap-2 text-sm text-red-400">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {error}
        </p>
      )}

      <div className="rounded-xl border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/60 text-slate-400">
              <tr>
                <th className="text-left font-medium px-4 py-2">Person</th>
                <th className="text-left font-medium px-4 py-2">Status</th>
                <th className="text-left font-medium px-4 py-2">Threat</th>
                <th className="text-left font-medium px-4 py-2">Reports</th>
                <th className="text-left font-medium px-4 py-2">Last reported</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin inline" aria-hidden />
                </td></tr>
              ) : entries.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Nobody in your area has been recorded through a community report.
                </td></tr>
              ) : entries.map(e => {
                const isCritical = CRITICAL_STATUSES.includes(e.status)
                return (
                  <tr key={e.suspect_id}
                    className={clsx('border-t border-slate-800 hover:bg-slate-900/40',
                      isCritical && 'bg-red-950/10')}>
                    <td className="px-4 py-2.5">
                      <p className="text-slate-100 font-medium">{e.full_name}</p>
                      {e.flagged && (
                        <span className="inline-flex items-center gap-1 mt-1 rounded px-1.5 py-0.5
                                         text-[12px] font-semibold bg-amber-950 text-amber-400">
                          <ShieldAlert className="h-3 w-3" aria-hidden />
                          SECURITY ORGANS HOLD A RECORD
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={clsx('rounded px-2 py-0.5 text-[13px] font-semibold whitespace-nowrap',
                        isCritical ? 'bg-red-950 text-red-400' : 'bg-slate-800 text-slate-400')}>
                        {STATUS_LABEL[e.status] ?? e.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-1" aria-label={`Threat level ${e.threat_level ?? 0} of 5`}>
                        {Array.from({ length: 5 }).map((_, i) => (
                          <span key={i} className={clsx('h-1.5 w-1.5 rounded-full inline-block',
                            i < (e.threat_level ?? 0) ? 'bg-red-500' : 'bg-slate-700')} />
                        ))}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{e.report_count}</td>
                    <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">
                      {e.last_reported_at
                        ? formatDistanceToNow(new Date(e.last_reported_at), { addSuffix: true })
                        : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-slate-700 bg-slate-800/40 p-4 flex items-start gap-3">
        <Info className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" aria-hidden />
        <div>
          <p className="text-xs font-semibold text-slate-300">What this list is, and is not</p>
          <p className="text-xs text-slate-500 mt-1">
            It shows only people recorded through community reporting in your area — not
            everyone in the national register who lives here, which is not yours to see.
            Status and threat level are all that is disclosed: no case, no institution, no
            report from another leader. Do not confront anyone on the strength of this
            page; report it and let RNP respond.
          </p>
        </div>
      </div>
    </div>
  )
}
