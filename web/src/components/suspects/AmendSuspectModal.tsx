'use client'

import { useMemo, useState } from 'react'
import { amendmentsApi, apiErrorMessage } from '@/lib/api'
import type { Suspect } from '@/types'
import { Button } from '@/components/shared/Button'
import { ShieldCheck, X, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'

// ---------------------------------------------------------------------------
// Propose an amendment to a registry record.
//
// This form does NOT save a suspect. It raises a request, which a command-rank
// officer of the owning institution then approves or refuses — so the wording
// throughout says "propose" and "submit for approval", never "save". A form that
// says Save and then changes nothing is how an officer ends up believing a
// correction was made when it was not.
//
// Only the fields the server will accept are offered. The allow-list is
// duplicated here from SuspectAmendmentService.AMENDABLE deliberately: the
// server is the authority and rejects anything else, but an input the caller can
// type into and never submit is a worse failure than one that was never shown.
// ---------------------------------------------------------------------------

const MIN_REASON = 10

type FieldKind = 'text' | 'textarea' | 'number' | 'date' | 'select'

interface FieldSpec {
  key: string
  label: string
  kind: FieldKind
  options?: string[]
  hint?: string
}

const FIELDS: FieldSpec[] = [
  { key: 'first_name', label: 'First name', kind: 'text' },
  { key: 'last_name', label: 'Last name', kind: 'text' },
  {
    key: 'status', label: 'Status', kind: 'select',
    options: ['ACTIVE', 'WANTED', 'ARRESTED', 'IN_CUSTODY', 'CONVICTED', 'RELEASED',
      'CLEARED', 'DECEASED', 'INTERPOL_FLAGGED'],
  },
  {
    key: 'clearance_level', label: 'Classification', kind: 'select',
    options: ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET'],
    hint: 'Changing this needs a reviewer who can classify.',
  },
  { key: 'threat_level', label: 'Threat level (1–5)', kind: 'number' },
  { key: 'date_of_birth', label: 'Date of birth', kind: 'date' },
  { key: 'gender', label: 'Sex', kind: 'select', options: ['M', 'F'] },
  { key: 'nationality', label: 'Nationality', kind: 'text', hint: 'ISO alpha-3, e.g. RWA.' },
  { key: 'passport_number', label: 'Passport number', kind: 'text' },
  { key: 'eye_color', label: 'Eye colour', kind: 'text' },
  { key: 'height_cm', label: 'Height (cm)', kind: 'number' },
  { key: 'weight_kg', label: 'Weight (kg)', kind: 'number' },
  { key: 'distinguishing_marks', label: 'Distinguishing marks', kind: 'textarea' },
  { key: 'physical_description', label: 'Physical description', kind: 'textarea' },
  { key: 'notes', label: 'Notes', kind: 'textarea' },
]

interface Props {
  /**
   * The register row. Read through `unknown` below rather than widened here:
   * the response carries fields the `Suspect` interface does not declare, and
   * every other caller of that type depends on it staying as it is.
   */
  suspect: Suspect
  onClose: () => void
  onSubmitted: () => void
}

export function AmendSuspectModal({ suspect, onClose, onSubmitted }: Props) {
  const initial = useMemo(() => {
    const out: Record<string, string> = {}
    for (const f of FIELDS) {
      const v = (suspect as unknown as Record<string, unknown>)[f.key]
      out[f.key] = v === null || v === undefined ? '' : String(v)
    }
    return out
  }, [suspect])

  const [values, setValues] = useState<Record<string, string>>(initial)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  // Only what actually differs is sent — and shown back, so the officer confirms
  // the change they meant rather than a form-shaped blob.
  const changed = useMemo(
    () => FIELDS.filter(f => (values[f.key] ?? '').trim() !== (initial[f.key] ?? '').trim()),
    [values, initial],
  )

  const reasonOk = reason.trim().length >= MIN_REASON
  const canSubmit = changed.length > 0 && reasonOk && !saving

  const submit = async () => {
    if (!canSubmit) return
    setSaving(true)
    try {
      const payload: Record<string, string | null> = {}
      for (const f of changed) {
        const v = values[f.key].trim()
        payload[f.key] = v === '' ? null : v
      }
      await amendmentsApi.propose(suspect.id, payload, reason.trim())
      toast.success('Amendment submitted for approval. The record is unchanged until it is approved.')
      onSubmitted()
      onClose()
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not submit the amendment.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-8">
      <div className="w-full max-w-3xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">

        <header className="flex items-start gap-3 border-b border-slate-800 p-4">
          <span className="on-accent mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500">
            <ShieldCheck className="h-4 w-4 text-white" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-bold text-white">
              Propose an amendment — {suspect.full_name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {suspect.ims_reference} · owned by {owningInstitution(suspect)}
            </p>
          </div>
          <button onClick={onClose} className="shrink-0 text-slate-500 transition hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="border-b border-slate-800 bg-brand-900/30 px-4 py-2.5">
          <p className="text-xs leading-snug text-slate-300">
            Nothing here changes the record. Your proposal goes to a supervising officer of
            the owning institution, who approves or refuses it. Every step is recorded
            against your name.
          </p>
        </div>

        <div className="max-h-[52vh] overflow-y-auto p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map(f => {
              const dirty = (values[f.key] ?? '').trim() !== (initial[f.key] ?? '').trim()
              return (
                <label
                  key={f.key}
                  className={f.kind === 'textarea' ? 'sm:col-span-2' : undefined}
                >
                  <span className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-slate-400">
                    {f.label}
                    {dirty && (
                      <span className="rounded bg-accent-500 px-1 py-px text-[11px] font-bold text-white on-accent">
                        changed
                      </span>
                    )}
                  </span>
                  <Field
                    spec={f}
                    value={values[f.key] ?? ''}
                    dirty={dirty}
                    onChange={v => setValues(s => ({ ...s, [f.key]: v }))}
                  />
                  {f.hint && <span className="mt-0.5 block text-[12px] text-slate-600">{f.hint}</span>}
                </label>
              )
            })}
          </div>
        </div>

        <div className="border-t border-slate-800 p-4">
          {/* The reason is the part a reviewer actually reads, so it is not a
              small box at the bottom of a long form. */}
          <label className="block">
            <span className="mb-1 block text-[13px] font-semibold uppercase tracking-wide text-slate-400">
              Why is this change needed? <span className="text-red-400">*</span>
            </span>
            <textarea
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="What new information prompted this, and where did it come from?"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:border-accent-500 focus:outline-none"
            />
            <span className="mt-1 block text-[12px] text-slate-500">
              {reason.trim().length < MIN_REASON
                ? `At least ${MIN_REASON} characters — ${MIN_REASON - reason.trim().length} to go.`
                : 'This is recorded in the audit trail and shown to the reviewer.'}
            </span>
          </label>

          {changed.length > 0 && (
            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950 p-3">
              <p className="mb-1.5 text-[12px] font-bold uppercase tracking-wide text-slate-500">
                {changed.length} change{changed.length !== 1 ? 's' : ''} to submit
              </p>
              <ul className="space-y-1">
                {changed.map(f => (
                  <li key={f.key} className="flex flex-wrap items-baseline gap-1.5 text-xs">
                    <span className="text-slate-400">{f.label}:</span>
                    <span className="text-slate-500 line-through">{initial[f.key] || '—'}</span>
                    <span className="text-slate-600">→</span>
                    <span className="font-semibold text-white">{values[f.key] || '—'}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {changed.length === 0 && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
              <AlertTriangle className="h-3.5 w-3.5" /> Nothing has been changed yet.
            </p>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <Button variant="subtle" onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={submit} disabled={!canSubmit} loading={saving}>
              Submit for approval
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function owningInstitution(s: Suspect): string {
  const r = s as unknown as Record<string, unknown>
  const v = r.owning_institution ?? r.institution_classification
  return v == null ? '—' : String(v)
}

function Field({ spec, value, dirty, onChange }: {
  spec: FieldSpec; value: string; dirty: boolean; onChange: (v: string) => void
}) {
  const cls = 'w-full rounded-lg border bg-slate-950 px-3 py-2 text-sm text-slate-200 '
    + 'placeholder:text-slate-600 focus:outline-none focus:border-accent-500 '
    + (dirty ? 'border-accent-500' : 'border-slate-700')

  if (spec.kind === 'textarea') {
    return <textarea rows={2} value={value} onChange={e => onChange(e.target.value)} className={cls} />
  }
  if (spec.kind === 'select') {
    return (
      <select value={value} onChange={e => onChange(e.target.value)} className={cls}>
        <option value="">— not set —</option>
        {spec.options?.map(o => (
          <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>
        ))}
      </select>
    )
  }
  return (
    <input
      type={spec.kind === 'number' ? 'number' : spec.kind === 'date' ? 'date' : 'text'}
      value={value}
      onChange={e => onChange(e.target.value)}
      className={cls}
    />
  )
}
