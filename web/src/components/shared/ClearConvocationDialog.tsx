'use client'
/**
 * ClearConvocationDialog — the erasure.
 *
 * The person reported and was found not guilty, so the mandate says they leave
 * the system. This is a HARD DELETE: the convocation row goes, and the registry
 * person with it when this summons was the only reason they were ever recorded.
 *
 * The dialog is deliberately heavier than a confirm(): it states exactly what
 * will be destroyed, requires a written reason that will outlive the record, and
 * makes the operator type the summons reference. An irreversible deletion of a
 * person's file should not be one mis-click away.
 *
 * After clearing, this component shows only the summons reference back — never
 * the name. Echoing the person into a toast would put them into the operator's
 * screen, logs and browser history, which is where the erasure was meant to
 * remove them from.
 */
import { useState } from 'react'
import { X, Trash2, Loader2, AlertTriangle } from 'lucide-react'
import { convocationsApi, apiErrorMessage } from '@/lib/api'
import type { ConvocationRecord } from '@/types'

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm ' +
  'text-white placeholder-slate-500 focus:border-red-500 focus:outline-none'

interface Props {
  convocation: ConvocationRecord
  onClose: () => void
  onCleared: (note: string) => void
}

export function ClearConvocationDialog({ convocation, onClose, onCleared }: Props) {
  const [reason, setReason] = useState('')
  const [confirmRef, setConfirmRef] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const refMatches = confirmRef.trim() === convocation.convocation_reference
  const reasonOk = reason.trim().length >= 5

  async function handleClear(e: React.FormEvent) {
    e.preventDefault()
    if (!refMatches || !reasonOk) return
    setSubmitting(true)
    setError('')
    try {
      const res = await convocationsApi.clear(convocation.id, { reason: reason.trim() })
      // Only the reference and the server's note. Never the name.
      onCleared(res.data?.note
        ?? `${convocation.convocation_reference} — record erased.`)
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not clear the record.'))
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-xl border border-red-800 bg-slate-900 shadow-2xl">

        <div className="flex items-center justify-between border-b border-red-900/60 px-6 py-4">
          <div className="flex items-center gap-3">
            <Trash2 className="h-5 w-5 text-red-400" aria-hidden />
            <h2 className="text-sm font-bold text-red-200">Clear as innocent — erases the record</h2>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="text-slate-500 hover:text-slate-300">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <form onSubmit={handleClear} className="p-6 space-y-4">
          <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 space-y-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-red-300">
              <AlertTriangle className="h-4 w-4" aria-hidden /> This cannot be undone
            </p>
            <ul className="text-xs text-red-200/80 space-y-1 list-disc list-inside">
              <li>Convocation <span className="font-mono">{convocation.convocation_reference}</span> will be deleted.</li>
              <li>
                The registry record for this person will be deleted <em>if</em> this summons is
                the only reason they were ever recorded. If they are known for a case, a
                warrant, custody, a desertion or a journey, their file is kept and only this
                summons is withdrawn.
              </li>
              <li>They will stop appearing at checkpoints and in search immediately.</li>
              <li>
                One audit entry survives: the reference, who cleared it, when and why —
                with no name and no identity number.
              </li>
            </ul>
          </div>

          <div>
            <label htmlFor="clear-reason" className="block text-xs text-slate-400 mb-1">
              Reason <span className="text-red-400">*</span>
            </label>
            <textarea id="clear-reason" rows={3} className={INPUT} value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="e.g. Attended 28 Aug 2026, no case to answer." />
            <p className="mt-1 text-[13px] text-slate-500">
              This outlives the record, so write it to stand on its own — and without
              naming the person.
            </p>
          </div>

          <div>
            <label htmlFor="clear-confirm" className="block text-xs text-slate-400 mb-1">
              Type <span className="font-mono text-slate-300">{convocation.convocation_reference}</span> to confirm
            </label>
            <input id="clear-confirm" className={INPUT} value={confirmRef}
              onChange={e => setConfirmRef(e.target.value)} autoComplete="off" />
          </div>

          {error && (
            <p className="flex items-start gap-2 text-sm text-red-400">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800">
              Cancel
            </button>
            <button type="submit" disabled={submitting || !refMatches || !reasonOk}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-900/70
                         hover:bg-red-900 border border-red-800 text-sm font-medium
                         text-red-100 disabled:opacity-40 disabled:cursor-not-allowed">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Erase record
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default ClearConvocationDialog
