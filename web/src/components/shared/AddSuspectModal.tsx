'use client'
import { useState } from 'react'
import { X, UserPlus, Loader2, CheckCircle2, AlertCircle, Plus } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { suspectsApi } from '@/lib/api'
import PersonRecordForm from '@/components/shared/PersonRecordForm'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { notifySuccess, notifyError } from '@/lib/notify'
import { REGISTRY_CONFIG, emptyPersonProfile } from '@/lib/person-form-schema'
import {
  formatRwLocation, rwLocationFromFields,
  RW_FIELDS_BIRTHPLACE as POB_FIELDS,
  RW_FIELDS_DOMICILE as DOM_FIELDS,
  RW_FIELDS_RESIDENTIAL as RES_FIELDS,
} from '@/lib/rw-locations'

export interface SuspectPrefill {
  caseReference: string
  caseTitle: string
  clearance_level: string
  owning_institution: string
  category?: string
  location?: string
}

interface Props {
  onClose: () => void
  onSuccess: () => void
  prefill?: SuspectPrefill
}

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500/20'
const SELECT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500/20'
const LABEL = 'block text-xs text-slate-400 mb-1'
const SECTION = 'bg-slate-800/40 rounded-xl border border-slate-700/50 p-4 space-y-3'
const SECTION_TITLE = 'text-xs font-semibold text-slate-300 uppercase tracking-wider pb-2 border-b border-slate-700/50 mb-1'

/**
 * Record-specific fields only.
 *
 * The civil profile used to live here under this modal's own names
 * (`national_id`, `num_children`, `alt_contact`) while the village-leader form
 * used different ones for the same values. That divergence is why the same
 * person could be recorded twice and never matched. Those fields now come from
 * the shared schema; what remains is what only a registry intake collects.
 */
function buildEmptyForm(prefill?: SuspectPrefill, user?: { institution?: string }) {
  return {
    status: 'ACTIVE',
    threat_level: '3',
    clearance_level: prefill?.clearance_level ?? 'CONFIDENTIAL',
    owning_institution: prefill?.owning_institution ?? user?.institution ?? 'RIB',
    notes: '',
  }
}

/** Blank civil profile, seeded with what a case pre-fill already told us. */
function buildEmptyProfile(prefill?: SuspectPrefill): Record<string, string> {
  return { ...emptyPersonProfile(), nationality: 'Rwandan', party_status: prefill ? 'SUSPECT' : '' }
}

/**
 * Fold the civil profile into `notes`.
 *
 * `suspects` has no columns for parents, addresses, telephone or profession —
 * they belong to `person_profiles`, which the server now writes from the same
 * payload. This readable summary is kept because existing screens render the
 * notes column and would otherwise show a bare record where they used to show a
 * profile.
 *
 * The National ID is deliberately absent: it is hashed server-side and must not
 * be written into a free-text column that every reader of the file can see.
 */
function buildNotesPayload(
  form: ReturnType<typeof buildEmptyForm>,
  profile: Record<string, string>,
  prefill?: SuspectPrefill,
): string {
  const parts: string[] = []
  if (form.notes.trim()) parts.push(form.notes.trim())

  const labelled = (key: string, label: string) =>
    profile[key]?.trim() ? `${label}: ${profile[key].trim()}` : ''

  const pob = formatRwLocation(rwLocationFromFields(profile, POB_FIELDS))
  const res = formatRwLocation(rwLocationFromFields(profile, RES_FIELDS))
  const dom = formatRwLocation(rwLocationFromFields(profile, DOM_FIELDS))

  const extended = [
    labelled('party_status', 'Party Status'),
    labelled('father_name', "Father's Name"),
    labelled('mother_name', "Mother's Name"),
    labelled('spouse_name', "Spouse's Name"),
    labelled('sex', 'Sex'),
    pob && `Place of Birth: ${pob}`,
    res && `Residential Address: ${res}`,
    dom && `Domicile Address: ${dom}`,
    labelled('telephone', 'Telephone'),
    labelled('email', 'Email'),
    labelled('marital_status', 'Marital Status'),
    labelled('profession', 'Profession'),
    labelled('properties', 'Properties'),
    labelled('health_status', 'Health Status'),
    labelled('education_level', 'Education Level'),
    labelled('number_of_children', 'Number of Children'),
    labelled('alternative_contact', 'Alternative Contact'),
    prefill && `Related Case: ${prefill.caseReference} — ${prefill.caseTitle}`,
  ].filter(Boolean) as string[]

  if (extended.length) {
    parts.push(['--- Extended Profile ---', ...extended].join('\n'))
  }
  return parts.join('\n\n')
}

export function AddSuspectModal({ onClose, onSuccess, prefill }: Props) {
  const { user } = useAuth()
  const confirm = useConfirm()
  const [form, setForm] = useState(() => buildEmptyForm(prefill, user ?? undefined))
  const [profile, setProfile] = useState(() => buildEmptyProfile(prefill))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError]   = useState<string | null>(null)
  const [addedCount, setAddedCount] = useState(0)

  function set(field: string, value: string) {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  async function doSubmit(): Promise<boolean> {
    const fullName = (profile.full_name ?? '').trim()
    if (!fullName) {
      setError("The person's full name is required.")
      return false
    }

    // `suspects` stores first and last name separately while the shared form
    // collects one full name. Split on the same rule the server's resolver uses
    // when it creates a person, so a record made here and one made from a
    // village report end up shaped identically.
    const parts = fullName.split(/\s+/)
    const firstName = parts[0]
    const lastName = parts.length > 1 ? parts.slice(1).join(' ') : ''
    if (!lastName) {
      setError('Please give both a first name and a family name.')
      return false
    }

    // Confirmed after validation, not before: there is no point asking an
    // operator to approve a record the form is about to reject anyway. The recap
    // repeats the values that are hardest to correct later — the name that will
    // head the file, and the two classifications that decide who can ever see it.
    const agreed = await confirm({
      title: 'Register this person on the suspect register?',
      message: 'A new file is opened under your badge and becomes visible to '
        + 'everyone cleared to see it. Check the details below before continuing.',
      details: [
        `Name: ${fullName}`,
        `Status: ${form.status.replace(/_/g, ' ')} · Threat level ${form.threat_level}`,
        `Classification: ${form.clearance_level} · Owned by ${form.owning_institution}`,
      ],
      confirmLabel: 'Register',
    })
    if (!agreed) return false

    setSubmitting(true)
    setError(null)
    try {
      await suspectsApi.create({
        first_name: firstName,
        last_name:  lastName,
        status:     form.status,
        threat_level: parseInt(form.threat_level, 10),
        // The server normalises this to the CHAR(3) the column takes; sending
        // "Rwandan" straight through would fail the insert.
        nationality: profile.nationality?.trim() || undefined,
        clearance_level:    form.clearance_level,
        owning_institution: form.owning_institution,
        date_of_birth: profile.date_of_birth || undefined,
        gender: profile.sex || undefined,
        notes: buildNotesPayload(form, profile, prefill) || undefined,
        // Hashed server-side and discarded. This is what lets the register see
        // that this person is already on file rather than creating a second row.
        national_id_or_passport: profile.national_id_or_passport?.trim() || undefined,
        // The full civil profile, persisted to person_profiles.
        person_profile: profile,
        // Structured chains, so the server can re-validate what was picked
        // rather than trusting the strings folded into `notes`.
        birthplace: rwLocationFromFields(profile, POB_FIELDS),
        residence:  rwLocationFromFields(profile, RES_FIELDS),
        domicile:   rwLocationFromFields(profile, DOM_FIELDS),
      })
      notifySuccess(`${fullName} registered on the suspect register.`)
      return true
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string; error?: string } } }
      const message = e.response?.data?.error ?? e.response?.data?.message ?? 'Failed to add suspect.'
      setError(message)
      notifyError(err, message)
      return false
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const ok = await doSubmit()
    if (ok) onSuccess()
  }

  async function handleAddAnother(e: React.MouseEvent) {
    e.preventDefault()
    const ok = await doSubmit()
    if (ok) {
      setAddedCount(c => c + 1)
      setForm(buildEmptyForm(prefill, user ?? undefined))
      // Clear the civil profile too. Leaving it populated would carry one
      // person's parents, address and telephone onto the next record entered.
      setProfile(buildEmptyProfile(prefill))
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">

        {/* ── Header ── */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <UserPlus className="h-5 w-5 text-violet-400" />
            <h2 className="text-sm font-bold text-white">Add Suspect</h2>
            {addedCount > 0 && (
              <span className="text-xs bg-violet-900/60 text-violet-300 px-2 py-0.5 rounded-full font-medium">
                {addedCount} saved
              </span>
            )}
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-300 transition">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* ── Scrollable body ── */}
        <div className="flex-1 overflow-y-auto">

          {/* Case pre-fill banner */}
          {prefill && (
            <div className="mx-6 mt-4 flex items-start gap-3 rounded-lg border border-teal-800/60 bg-teal-950/40 p-3">
              <CheckCircle2 className="h-4 w-4 text-teal-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-teal-300">
                  Auto-filled from Case <span className="font-mono">{prefill.caseReference}</span>
                </p>
                <p className="text-xs text-teal-400 mt-0.5 truncate">
                  {prefill.caseTitle}
                  {prefill.category ? ` · ${prefill.category.replace(/_/g, ' ')}` : ''}
                </p>
                <p className="text-[13px] text-teal-500 mt-1">
                  Review and confirm suspect details below. You can edit any field before saving.
                </p>
              </div>
            </div>
          )}

          <form id="suspect-form" onSubmit={handleSubmit} className="p-6 space-y-5">

            {/* ── I-III. The shared national intake form ──
                The civil profile is no longer declared here. It comes from
                lib/person-form-schema.ts via <PersonRecordForm>, so this modal
                and the village-leader report collect the same fields under the
                same keys — which is what lets the register resolve one person
                to one row instead of one row per institution.

                Photographs attach from the person's file once it exists, so the
                media section is hidden on a create form. */}
            <div className={SECTION}>
              <PersonRecordForm
                idPrefix="add-suspect"
                value={profile}
                onChange={setProfile}
                config={{ ...REGISTRY_CONFIG, media: 'hidden' }}
                disabled={submitting}
              />
            </div>

            {/* ── IV. Investigation Classification ── */}
            <div className={SECTION}>
              <p className={SECTION_TITLE}>Investigation Classification</p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Suspect Status</label>
                  <select value={form.status} onChange={e => set('status', e.target.value)} className={SELECT}>
                    {['ACTIVE', 'WANTED', 'ARRESTED', 'IN_CUSTODY', 'INTERPOL_FLAGGED'].map(s => (
                      <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL}>Threat Level</label>
                  <select value={form.threat_level} onChange={e => set('threat_level', e.target.value)} className={SELECT}>
                    <option value="1">1 — Minimal</option>
                    <option value="2">2 — Low</option>
                    <option value="3">3 — Medium</option>
                    <option value="4">4 — High</option>
                    <option value="5">5 — Critical</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Clearance Level</label>
                  <select value={form.clearance_level} onChange={e => set('clearance_level', e.target.value)} className={SELECT}>
                    {['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET'].map(c => (
                      <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL}>Owning Institution</label>
                  <select value={form.owning_institution} onChange={e => set('owning_institution', e.target.value)} className={SELECT}>
                    {['NISS', 'RNP', 'RIB', 'RDF', 'RCS'].map(i => (
                      <option key={i} value={i}>{i}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* ── V. Intelligence Notes ── */}
            <div className={SECTION}>
              <p className={SECTION_TITLE}>Intelligence Notes</p>
              <div>
                <label className={LABEL}>Additional Notes</label>
                <textarea value={form.notes} onChange={e => set('notes', e.target.value)}
                  rows={4} className={`${INPUT} resize-none`}
                  placeholder="Known activities, associates, criminal history, physical description..." />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 text-xs text-red-400 bg-red-950/30 border border-red-900 rounded-lg px-3 py-2">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <p>{error}</p>
              </div>
            )}
          </form>
        </div>

        {/* ── Footer ── */}
        <div className="border-t border-slate-800 px-6 py-4 flex items-center justify-between gap-3 shrink-0 bg-slate-900/80">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-slate-400 hover:text-white transition"
          >
            {addedCount > 0 ? `Done (${addedCount} suspect${addedCount > 1 ? 's' : ''} added)` : 'Cancel'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddAnother}
              disabled={submitting}
              className="flex items-center gap-1.5 rounded-lg border border-violet-700/50 bg-violet-950/30 px-4 py-2 text-sm font-semibold text-violet-300 hover:bg-violet-900/40 disabled:opacity-50 transition"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <Plus className="h-3.5 w-3.5" />
              Add Another Suspect
            </button>

            <button
              type="submit"
              form="suspect-form"
              disabled={submitting}
              className="flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-600 disabled:opacity-50 transition"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <UserPlus className="h-4 w-4" />
              Add Suspect
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
