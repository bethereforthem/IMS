'use client'

import { useCallback, useEffect, useState } from 'react'
import { amendmentsApi, apiErrorMessage, type Amendment } from '@/lib/api'
import { Button } from '@/components/shared/Button'
import { SuspectDetailModal } from '@/components/shared/SuspectDetailModal'
import {
  ShieldCheck, Check, X, Loader2, Clock, User, Inbox, Eye,
} from 'lucide-react'
import { formatDistanceToNow, parseISO } from 'date-fns'
import toast from 'react-hot-toast'
import clsx from 'clsx'

// ---------------------------------------------------------------------------
// The reviewer's queue.
//
// One card per outstanding amendment, showing the three things a decision turns
// on: who asked, what they want changed (old value → new value, field by field),
// and why. Nothing is collapsed behind a "view details" — a reviewer who has to
// click to see the change will approve without seeing it.
//
// Approve writes the values onto the record; reject leaves it untouched. Both
// are recorded against the reviewer, so this screen is the point at which
// responsibility for the change transfers.
// ---------------------------------------------------------------------------

export function AmendmentQueue() {
  const [rows, setRows] = useState<Amendment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [viewing, setViewing] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    amendmentsApi.queue()
      .then(r => { setRows(r.data ?? []); setError(null) })
      .catch(e => setError(apiErrorMessage(e, 'Could not load the approval queue.')))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const decide = async (a: Amendment, approve: boolean) => {
    setBusy(a.id)
    try {
      const note = notes[a.id]?.trim() || undefined
      if (approve) {
        await amendmentsApi.approve(a.id, note)
        toast.success(`Amendment approved. ${a.suspect_name}'s record has been updated.`)
      } else {
        await amendmentsApi.reject(a.id, note)
        toast.success('Amendment rejected. The record is unchanged.')
      }
      load()
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not record that decision.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-bold text-white">Registry amendments</h1>
        <p className="mt-0.5 text-sm text-slate-400">
          Changes officers have proposed to records your institution owns. Nothing here has
          taken effect yet.
        </p>
      </header>

      {loading && rows.length === 0 && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the queue…
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-900 bg-red-950/40 p-4">
          <p className="text-sm text-red-300">{error}</p>
        </div>
      )}

      {!loading && !error && rows.length === 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-10 text-center">
          <Inbox className="mx-auto h-7 w-7 text-slate-600" />
          <p className="mt-2 text-sm font-semibold text-slate-300">Nothing awaiting your decision</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Amendments raised against your institution&rsquo;s records will appear here.
          </p>
        </div>
      )}

      <div className="space-y-3">
        {rows.map(a => (
          <article key={a.id} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <header className="flex flex-wrap items-start gap-3 border-b border-slate-800 p-4">
              <span className="on-accent mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500">
                <ShieldCheck className="h-4 w-4 text-white" />
              </span>
              <div className="min-w-0 flex-1">
                <button
                  onClick={() => setViewing(a.suspect_id)}
                  className="text-left text-sm font-bold text-white hover:text-accent-300"
                >
                  {a.suspect_name ?? 'Registry record'}
                </button>
                <p className="mt-0.5 text-xs text-slate-400">
                  {a.suspect_reference} · held by {a.owning_institution}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    <User className="h-3 w-3" />
                    {a.requested_by_name ?? 'Unknown officer'}
                    {a.requested_by_badge ? ` (${a.requested_by_badge})` : ''}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {relative(a.requested_at)}
                  </span>
                </p>
              </div>
              <Button variant="ghost" size="sm" icon={Eye} onClick={() => setViewing(a.suspect_id)}>
                Open record
              </Button>
            </header>

            <div className="grid gap-4 p-4 md:grid-cols-2">
              <section>
                <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-slate-500">
                  Proposed changes
                </h3>
                <ul className="space-y-1.5">
                  {Object.entries(a.changes ?? {}).map(([field, c]) => (
                    <li key={field} className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2">
                      <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">
                        {field.replace(/_/g, ' ')}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-baseline gap-1.5 text-xs">
                        <span className="text-slate-500 line-through">{c.from ?? '—'}</span>
                        <span className="text-slate-600">→</span>
                        <span className="font-semibold text-white">{c.to ?? '—'}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-slate-500">
                  Reason given
                </h3>
                <p className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs leading-relaxed text-slate-300">
                  {a.reason}
                </p>

                <label className="mt-3 block">
                  <span className="mb-1 block text-[12px] font-bold uppercase tracking-wider text-slate-500">
                    Your note (optional)
                  </span>
                  <input
                    value={notes[a.id] ?? ''}
                    onChange={e => setNotes(s => ({ ...s, [a.id]: e.target.value }))}
                    placeholder="Recorded with your decision"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-accent-500 focus:outline-none"
                  />
                </label>
              </section>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/40 px-4 py-3">
              <p className="text-[13px] text-slate-500">
                Approving writes these values onto the record and records the decision
                against your name.
              </p>
              <div className="flex gap-2">
                <Button
                  variant="subtle" size="sm" icon={X}
                  loading={busy === a.id}
                  onClick={() => decide(a, false)}
                >
                  Reject
                </Button>
                <Button
                  variant="primary" size="sm" icon={Check}
                  loading={busy === a.id}
                  onClick={() => decide(a, true)}
                >
                  Approve
                </Button>
              </div>
            </footer>
          </article>
        ))}
      </div>

      {viewing && <SuspectDetailModal suspectId={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

function relative(iso: string): string {
  try { return formatDistanceToNow(parseISO(iso), { addSuffix: true }) } catch { return iso }
}
