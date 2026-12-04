'use client'
/**
 * AddTransitModal — record a person's journey.
 *
 * Uses the shared intake form for the person, because the mandate says RNP uses
 * "the normal form used by RIB investigators" — not a reduced one.
 *
 * THE ADVERSE FINDING IS NOT DISMISSIBLE INTO NOTHING. When the server reports
 * that the register holds something against this subject, the modal switches to
 * a finding screen instead of closing. "Block silent completion" means the
 * officer cannot record a wanted person as an ordinary traveller and move on
 * without having seen why.
 */
import { useState } from 'react'
import { X, Route, Loader2, AlertCircle, ShieldAlert, CheckCircle2 } from 'lucide-react'
import PersonRecordForm from '@/components/shared/PersonRecordForm'
import LocationSelector from '@/components/shared/LocationSelector'
import { REGISTRY_CONFIG, emptyPersonProfile } from '@/lib/person-form-schema'
import { transitApi, apiErrorMessage } from '@/lib/api'
import { EMPTY_RW_LOCATION, type RwLocation } from '@/lib/rw-locations'
import type { TransitRecord } from '@/types'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { notifySuccess, notifyError, notifyInfo } from '@/lib/notify'

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm ' +
  'text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none'
const LABEL = 'block text-xs text-slate-400 mb-1'

const MODES = ['ROAD', 'RAIL', 'AIR', 'WATER', 'FOOT']

interface Props {
  onClose: () => void
  onSuccess: () => void
}

export function AddTransitModal({ onClose, onSuccess }: Props) {
  const confirm = useConfirm()
  const [profile, setProfile] = useState(() => emptyPersonProfile())
  const [origin, setOrigin] = useState<RwLocation>(EMPTY_RW_LOCATION)
  const [destination, setDestination] = useState<RwLocation>(EMPTY_RW_LOCATION)
  const [journey, setJourney] = useState({
    mode_of_travel: 'ROAD', carrier_name: '', vehicle_plate: '',
    departure_at: '', expected_arrival_at: '', purpose: '',
    risk_assessment: '', risk_notes: '',
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<TransitRecord | null>(null)

  function set(key: keyof typeof journey, value: string) {
    setJourney(prev => ({ ...prev, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!profile.full_name?.trim()) {
      setError("The subject's full name is required.")
      return
    }
    if (!origin.district || !destination.district) {
      setError('Origin and destination districts are required.')
      return
    }
    const agreed = await confirm({
      title: 'Record this journey?',
      message: 'The movement is entered on the transit register and the subject is '
        + 'checked against the register as it is saved.',
      details: [
        `Subject: ${profile.full_name.trim()}`,
        `Route: ${origin.district} → ${destination.district}`,
        `Mode: ${journey.mode_of_travel}${journey.vehicle_plate ? ' · ' + journey.vehicle_plate : ''}`,
      ],
      confirmLabel: 'Record journey',
    })
    if (!agreed) return

    setSubmitting(true)
    setError('')
    try {
      const res = await transitApi.create({
        full_name: profile.full_name.trim(),
        national_id_or_passport: profile.national_id_or_passport?.trim() || undefined,
        date_of_birth: profile.date_of_birth || undefined,
        sex: profile.sex || undefined,
        nationality: profile.nationality || undefined,
        origin,
        destination,
        mode_of_travel: journey.mode_of_travel || undefined,
        carrier_name: journey.carrier_name.trim() || undefined,
        vehicle_plate: journey.vehicle_plate.trim() || undefined,
        departure_at: journey.departure_at
          ? new Date(journey.departure_at).toISOString() : undefined,
        expected_arrival_at: journey.expected_arrival_at
          ? new Date(journey.expected_arrival_at).toISOString() : undefined,
        purpose: journey.purpose.trim() || undefined,
        risk_assessment: journey.risk_assessment
          ? Number(journey.risk_assessment) : undefined,
        risk_notes: journey.risk_notes.trim() || undefined,
        person_profile: profile,
      })

      const created = res.data
      // An adverse finding stops here rather than closing. The officer must see
      // what the register holds before the entry leaves their screen.
      if (created?.adverse_check?.adverse) {
        // Not reported as a plain success: the journey saved, but the register
        // has something to say about this person and the officer must read it.
        notifyInfo(`Journey recorded — the register flagged ${profile.full_name.trim()}. Read the finding before closing.`)
        setResult(created)
      } else {
        notifySuccess(`Journey recorded for ${profile.full_name.trim()}.`)
        onSuccess()
      }
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not record the journey.'))
      notifyError(err, 'Could not record the journey.')
    } finally {
      setSubmitting(false)
    }
  }

  if (result) {
    const check = result.adverse_check
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
        <div className="w-full max-w-lg rounded-xl border border-red-800 bg-slate-900 shadow-2xl">
          <div className="border-b border-red-900/60 px-6 py-4 flex items-center gap-3">
            <ShieldAlert className="h-5 w-5 text-red-400" aria-hidden />
            <h2 className="text-sm font-bold text-red-200">
              Recorded — subject carries an adverse record
            </h2>
          </div>
          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-300">
              The journey has been recorded. The register holds the following against{' '}
              <span className="font-semibold text-white">{result.suspect_name}</span>:
            </p>
            <ul className="space-y-1.5">
              {check?.reasons.map(r => (
                <li key={r} className="flex items-start gap-2 text-sm text-red-300">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
                  {r}
                </li>
              ))}
            </ul>
            <p className="text-[13px] text-slate-400">
              A {check?.severity} alert has been raised to{' '}
              {result.destination_district ?? 'the destination'} district command, RNP and NISS.
            </p>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-800 px-6 py-4">
            <button onClick={onSuccess}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200">
              Acknowledged
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">

        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <Route className="h-5 w-5 text-blue-400" aria-hidden />
            <div>
              <h2 className="text-sm font-bold text-white">Record Transit</h2>
              <p className="text-[13px] text-slate-500">
                The subject is checked against the national register on save.
              </p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="text-slate-500 hover:text-slate-300">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <form id="transit-form" onSubmit={handleSubmit} className="p-6 space-y-6">

            <PersonRecordForm
              idPrefix="transit"
              value={profile}
              onChange={setProfile}
              config={{ ...REGISTRY_CONFIG, media: 'hidden' }}
              disabled={submitting}
            />

            <section className="rounded-xl border border-slate-700/50 bg-slate-800/40 p-4 space-y-4">
              <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                Journey
              </h3>

              {/* Full administrative chains — a village name alone is ambiguous. */}
              <div>
                <p className={LABEL}>Origin <span className="text-red-400">*</span></p>
                <LocationSelector idPrefix="transit-origin" value={origin} depth="sector"
                  onChange={next => setOrigin(next)} disabled={submitting}
                  classNames={{ label: LABEL, select: INPUT }} />
              </div>
              <div>
                <p className={LABEL}>Destination <span className="text-red-400">*</span></p>
                <LocationSelector idPrefix="transit-destination" value={destination} depth="sector"
                  onChange={next => setDestination(next)} disabled={submitting}
                  classNames={{ label: LABEL, select: INPUT }} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="t-mode" className={LABEL}>Mode of Travel</label>
                  <select id="t-mode" className={INPUT} value={journey.mode_of_travel}
                    onChange={e => set('mode_of_travel', e.target.value)}>
                    {MODES.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="t-plate" className={LABEL}>Vehicle Plate</label>
                  <input id="t-plate" className={INPUT} value={journey.vehicle_plate}
                    onChange={e => set('vehicle_plate', e.target.value)} placeholder="RAD 123 A" />
                </div>
                <div>
                  <label htmlFor="t-carrier" className={LABEL}>Carrier / Operator</label>
                  <input id="t-carrier" className={INPUT} value={journey.carrier_name}
                    onChange={e => set('carrier_name', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="t-risk" className={LABEL}>Risk Assessment (1-5)</label>
                  <input id="t-risk" type="number" min={1} max={5} className={INPUT}
                    value={journey.risk_assessment}
                    onChange={e => set('risk_assessment', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="t-dep" className={LABEL}>Departure</label>
                  <input id="t-dep" type="datetime-local" className={INPUT}
                    value={journey.departure_at}
                    onChange={e => set('departure_at', e.target.value)} />
                  <p className="mt-1 text-[13px] text-slate-500">Defaults to now.</p>
                </div>
                <div>
                  <label htmlFor="t-eta" className={LABEL}>Expected Arrival</label>
                  <input id="t-eta" type="datetime-local" className={INPUT}
                    value={journey.expected_arrival_at}
                    onChange={e => set('expected_arrival_at', e.target.value)} />
                </div>
              </div>

              <div>
                <label htmlFor="t-purpose" className={LABEL}>Purpose of Journey</label>
                <input id="t-purpose" className={INPUT} value={journey.purpose}
                  onChange={e => set('purpose', e.target.value)} />
              </div>
              <div>
                <label htmlFor="t-notes" className={LABEL}>Risk Notes</label>
                <textarea id="t-notes" rows={3} className={INPUT} value={journey.risk_notes}
                  onChange={e => set('risk_notes', e.target.value)} />
              </div>
            </section>

            {error && (
              <p className="flex items-start gap-2 text-sm text-red-400">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden /> {error}
              </p>
            )}
          </form>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-800 px-6 py-4 shrink-0">
          <p className="text-[13px] text-slate-500 flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            Origin and destination are recorded, not sensed.
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800">
              Cancel
            </button>
            <button type="submit" form="transit-form" disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-900/60
                         hover:bg-blue-900 border border-blue-800 text-sm font-medium
                         text-blue-100 disabled:opacity-50">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Record Transit
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default AddTransitModal
