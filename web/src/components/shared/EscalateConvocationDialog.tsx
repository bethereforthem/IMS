'use client'
/**
 * EscalateConvocationDialog — the person is implicated, so the matter becomes a case.
 *
 * Either links to an existing case or opens a new one. Either way the server puts
 * the person on the case roster: an escalation that did not link them would leave
 * a case about nobody.
 *
 * The convocation row is kept, unlike a clearance — it is the historical context
 * explaining how the case began.
 */
import { useState } from 'react'
import { X, ArrowUpRight, Loader2, AlertTriangle } from 'lucide-react'
import { convocationsApi, casesApi, apiErrorMessage } from '@/lib/api'
import type { ConvocationRecord, Case } from '@/types'

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm ' +
  'text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none'
const LABEL = 'block text-xs text-slate-400 mb-1'

const CATEGORIES = [
  'HOMICIDE', 'ROBBERY', 'FRAUD', 'CYBERCRIME', 'TERRORISM', 'ORGANIZED_CRIME',
  'TRAFFICKING', 'CORRUPTION', 'SEXUAL_OFFENSE', 'DRUG_OFFENSE', 'BORDER_VIOLATION', 'OTHER',
]

interface Props {
  convocation: ConvocationRecord
  onClose: () => void
  onEscalated: () => void
}

export function EscalateConvocationDialog({ convocation, onClose, onEscalated }: Props) {
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [title, setTitle] = useState(
    convocation.subject_matter?.slice(0, 120) ?? '')
  const [category, setCategory] = useState('OTHER')
  const [reason, setReason] = useState('')
  const [caseQuery, setCaseQuery] = useState('')
  const [results, setResults] = useState<Case[]>([])
  const [chosen, setChosen] = useState<Case | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function searchCases(term: string) {
    setCaseQuery(term)
    setChosen(null)
    if (term.trim().length < 2) { setResults([]); return }
    try {
      const res = await casesApi.list({ q: term.trim(), page_size: 5 })
      setResults(res.data?.cases ?? [])
    } catch {
      setResults([])
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (reason.trim().length < 5) {
      setError('Record the grounds for escalation.')
      return
    }
    if (mode === 'new' && !title.trim()) {
      setError('A case title is required.')
      return
    }
    if (mode === 'existing' && !chosen) {
      setError('Choose the case to link to.')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await convocationsApi.escalate(convocation.id, {
        reason: reason.trim(),
        ...(mode === 'existing'
          ? { case_id: chosen!.id }
          : { case_title: title.trim(), category }),
      })
      onEscalated()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not escalate.'))
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">

        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <ArrowUpRight className="h-5 w-5 text-purple-400" aria-hidden />
            <div>
              <h2 className="text-sm font-bold text-white">Escalate to Case</h2>
              <p className="text-[13px] text-slate-500 font-mono">
                {convocation.convocation_reference}
              </p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="text-slate-500 hover:text-slate-300">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex rounded-lg border border-slate-700 overflow-hidden">
            <button type="button" onClick={() => setMode('new')}
              aria-pressed={mode === 'new'}
              className={mode === 'new'
                ? 'flex-1 px-3 py-2 text-sm bg-slate-700 text-white'
                : 'flex-1 px-3 py-2 text-sm bg-slate-800 text-slate-400'}>
              Open a new case
            </button>
            <button type="button" onClick={() => setMode('existing')}
              aria-pressed={mode === 'existing'}
              className={mode === 'existing'
                ? 'flex-1 px-3 py-2 text-sm bg-slate-700 text-white'
                : 'flex-1 px-3 py-2 text-sm bg-slate-800 text-slate-400'}>
              Link to an existing case
            </button>
          </div>

          {mode === 'new' ? (
            <>
              <div>
                <label htmlFor="esc-title" className={LABEL}>
                  Case Title <span className="text-red-400">*</span>
                </label>
                <input id="esc-title" className={INPUT} value={title}
                  onChange={e => setTitle(e.target.value)} />
              </div>
              <div>
                <label htmlFor="esc-cat" className={LABEL}>Category</label>
                <select id="esc-cat" className={INPUT} value={category}
                  onChange={e => setCategory(e.target.value)}>
                  {CATEGORIES.map(c => (
                    <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="esc-search" className={LABEL}>
                Find the case <span className="text-red-400">*</span>
              </label>
              <input id="esc-search" className={INPUT} value={caseQuery}
                onChange={e => searchCases(e.target.value)}
                placeholder="Title or case reference…" autoComplete="off" />
              {chosen ? (
                <p className="mt-2 text-sm text-slate-200">
                  Linking to <span className="font-mono">{chosen.case_reference}</span> — {chosen.title}
                </p>
              ) : results.length > 0 && (
                <ul className="mt-2 border border-slate-700 rounded-lg divide-y divide-slate-800">
                  {results.map(c => (
                    <li key={c.id}>
                      <button type="button" onClick={() => { setChosen(c); setResults([]) }}
                        className="w-full text-left px-3 py-2 hover:bg-slate-800">
                        <span className="block text-sm text-slate-200">{c.title}</span>
                        <span className="block text-[13px] text-slate-500 font-mono">
                          {c.case_reference} · {c.status}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div>
            <label htmlFor="esc-reason" className={LABEL}>
              Grounds for escalation <span className="text-red-400">*</span>
            </label>
            <textarea id="esc-reason" rows={3} className={INPUT} value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="What implicates this person." />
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
            <button type="submit" disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-900/60
                         hover:bg-purple-900 border border-purple-800 text-sm font-medium
                         text-purple-100 disabled:opacity-50">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Escalate
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default EscalateConvocationDialog
