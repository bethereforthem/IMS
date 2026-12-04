'use client'
/**
 * IssueConvocationModal — summon a person to a RIB office.
 *
 * Uses the shared intake form for the person, so a summons describes somebody the
 * same way a village report or a registry entry does and the server resolves them
 * to one file rather than a new one.
 */
import { useState } from 'react'
import { X, Gavel, Loader2, AlertCircle } from 'lucide-react'
import PersonRecordForm from '@/components/shared/PersonRecordForm'
import { REGISTRY_CONFIG, emptyPersonProfile } from '@/lib/person-form-schema'
import { convocationsApi, apiErrorMessage } from '@/lib/api'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { notifySuccess, notifyError } from '@/lib/notify'

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm ' +
  'text-white placeholder-slate-500 focus:border-teal-500 focus:outline-none'
const LABEL = 'block text-xs text-slate-400 mb-1'

const DELIVERY = ['HAND_DELIVERY', 'POST', 'LOCAL_LEADER', 'PHONE', 'OTHER']

interface Props {
  onClose: () => void
  onSuccess: () => void
}

export function IssueConvocationModal({ onClose, onSuccess }: Props) {
  const confirm = useConfirm()
  const [profile, setProfile] = useState(() => emptyPersonProfile())
  const [form, setForm] = useState({
    issuing_office: '',
    convocation_reference: '',
    report_by: '',
    delivery_method: 'HAND_DELIVERY',
    service_proof: '',
    subject_matter: '',
    clearance_level: 'CONFIDENTIAL',
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  function set(key: keyof typeof form, value: string) {
    setForm(prev => ({ ...prev, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!profile.full_name?.trim()) {
      setError("The person's full name is required.")
      return
    }
    if (!form.issuing_office.trim() || !form.convocation_reference.trim() || !form.report_by) {
      setError('Issuing office, convocation reference and reporting date are required.')
      return
    }
    const agreed = await confirm({
      title: 'Issue this convocation?',
      message: 'A summons is issued requiring this person to report. It is recorded '
        + 'against them and against your badge.',
      details: [
        `Person: ${profile.full_name.trim()}`,
        `Reference: ${form.convocation_reference.trim()} · ${form.issuing_office.trim()}`,
        `Report by: ${form.report_by}`,
      ],
      confirmLabel: 'Issue convocation',
    })
    if (!agreed) return

    setSubmitting(true)
    setError('')
    try {
      await convocationsApi.issue({
        full_name: profile.full_name.trim(),
        national_id_or_passport: profile.national_id_or_passport?.trim() || undefined,
        date_of_birth: profile.date_of_birth || undefined,
        sex: profile.sex || undefined,
        nationality: profile.nationality || undefined,
        issuing_office: form.issuing_office.trim(),
        convocation_reference: form.convocation_reference.trim(),
        report_by: form.report_by,
        delivery_method: form.delivery_method,
        service_proof: form.service_proof.trim() || undefined,
        subject_matter: form.subject_matter.trim() || undefined,
        province: profile.res_province || undefined,
        district: profile.res_district || undefined,
        sector: profile.res_sector || undefined,
        clearance_level: form.clearance_level,
        person_profile: profile,
      })
      notifySuccess(`Convocation ${form.convocation_reference.trim()} issued to ${profile.full_name.trim()}.`)
      onSuccess()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not issue the convocation.'))
      notifyError(err, 'Could not issue the convocation.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">

        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <Gavel className="h-5 w-5 text-teal-400" aria-hidden />
            <div>
              <h2 className="text-sm font-bold text-white">Issue Convocation</h2>
              <p className="text-[13px] text-slate-500">
                Until they report, this person is visible at every checkpoint.
              </p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="text-slate-500 hover:text-slate-300">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <form id="convocation-form" onSubmit={handleSubmit} className="p-6 space-y-6">

            <PersonRecordForm
              idPrefix="convocation"
              value={profile}
              onChange={setProfile}
              config={{ ...REGISTRY_CONFIG, media: 'hidden' }}
              disabled={submitting}
            />

            <section className="rounded-xl border border-slate-700/50 bg-slate-800/40 p-4 space-y-4">
              <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                Summons
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cv-office" className={LABEL}>
                    Issuing Office <span className="text-red-400">*</span>
                  </label>
                  <input id="cv-office" className={INPUT} value={form.issuing_office}
                    onChange={e => set('issuing_office', e.target.value)}
                    placeholder="e.g. RIB Kicukiro Station" />
                </div>
                <div>
                  <label htmlFor="cv-ref" className={LABEL}>
                    Convocation Reference <span className="text-red-400">*</span>
                  </label>
                  <input id="cv-ref" className={INPUT} value={form.convocation_reference}
                    onChange={e => set('convocation_reference', e.target.value)}
                    placeholder="RIB-CONV-2026-00412" autoComplete="off" />
                  <p className="mt-1 text-[13px] text-slate-500">
                    Unique across the register.
                  </p>
                </div>
                <div>
                  <label htmlFor="cv-by" className={LABEL}>
                    Must Report By <span className="text-red-400">*</span>
                  </label>
                  <input id="cv-by" type="date" className={INPUT} value={form.report_by}
                    onChange={e => set('report_by', e.target.value)} />
                  <p className="mt-1 text-[13px] text-slate-500">
                    After this date, non-appearance makes them outstanding automatically.
                  </p>
                </div>
                <div>
                  <label htmlFor="cv-delivery" className={LABEL}>Delivery Method</label>
                  <select id="cv-delivery" className={INPUT} value={form.delivery_method}
                    onChange={e => set('delivery_method', e.target.value)}>
                    {DELIVERY.map(d => (
                      <option key={d} value={d}>{d.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="cv-proof" className={LABEL}>Proof of Service</label>
                <input id="cv-proof" className={INPUT} value={form.service_proof}
                  onChange={e => set('service_proof', e.target.value)}
                  placeholder="Who received it, when, and how it was acknowledged." />
              </div>

              <div>
                <label htmlFor="cv-subject" className={LABEL}>Subject Matter</label>
                <textarea id="cv-subject" rows={3} className={INPUT} value={form.subject_matter}
                  onChange={e => set('subject_matter', e.target.value)}
                  placeholder="What the person is being asked to attend about." />
              </div>

              <div className="md:w-1/2">
                <label htmlFor="cv-clear" className={LABEL}>Clearance Level</label>
                <select id="cv-clear" className={INPUT} value={form.clearance_level}
                  onChange={e => set('clearance_level', e.target.value)}>
                  <option value="UNCLASSIFIED">UNCLASSIFIED</option>
                  <option value="CONFIDENTIAL">CONFIDENTIAL</option>
                  <option value="SECRET">SECRET</option>
                  <option value="TOP_SECRET">TOP_SECRET</option>
                </select>
              </div>
            </section>

            {error && (
              <p className="flex items-start gap-2 text-sm text-red-400">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> {error}
              </p>
            )}
          </form>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 px-6 py-4 shrink-0">
          <button type="button" onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800">
            Cancel
          </button>
          <button type="submit" form="convocation-form" disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-900/60
                       hover:bg-teal-900 border border-teal-800 text-sm font-medium
                       text-teal-100 disabled:opacity-50">
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Issue Convocation
          </button>
        </div>
      </div>
    </div>
  )
}

export default IssueConvocationModal
