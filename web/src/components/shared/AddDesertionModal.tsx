'use client'
/**
 * AddDesertionModal — declare an officer of this institution to have deserted.
 *
 * Uses the shared intake form (P02) for the person, so a deserter is described
 * exactly as a village-leader report or a registry entry describes them, and the
 * server resolves them to one registry row rather than a new file.
 *
 * `institution` is fixed to the caller's own and is NOT a field. The server
 * refuses a record for any other institution — an institution declares its own
 * people deserters and nobody else's — so offering a picker would only produce
 * 403s the officer cannot act on.
 */
import { useState } from 'react'
import { X, UserX, Loader2, AlertCircle, ShieldAlert } from 'lucide-react'
import clsx from 'clsx'
import PersonRecordForm from '@/components/shared/PersonRecordForm'
import { REGISTRY_CONFIG, emptyPersonProfile } from '@/lib/person-form-schema'
import { desertionsApi, apiErrorMessage } from '@/lib/api'
import type { Institution } from '@/types'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { notifySuccess, notifyError } from '@/lib/notify'
import { useAuth } from '@/hooks/useAuth'
import { assignableClearances } from '@/lib/rbac'

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm ' +
  'text-white placeholder-slate-500 focus:border-red-500 focus:outline-none'
const LABEL = 'block text-xs text-slate-400 mb-1'

interface Props {
  institution: Institution
  onClose: () => void
  onSuccess: () => void
}

export function AddDesertionModal({ institution, onClose, onSuccess }: Props) {
  const confirm = useConfirm()
  const { user } = useAuth()

  // Only what this officer can actually file. Offering SECRET to somebody cleared
  // to CONFIDENTIAL means they complete the whole form, confirm, and are refused
  // by `DesertionService.create` at the last step. CONFIDENTIAL is the floor: a
  // desertion is never UNCLASSIFIED.
  const clearanceOptions = assignableClearances(user, 'CONFIDENTIAL')

  const [profile, setProfile] = useState(() => emptyPersonProfile())
  const [service, setService] = useState({
    service_number: '', service_rank: '', unit: '', duty_station: '',
    last_seen_on_duty: '', declared_deserted_at: '',
    weapon_description: '', circumstances: '',
    // The weakest one they may assign, which for most officers is the only one.
    clearance_level: clearanceOptions[0] ?? 'CONFIDENTIAL',
  })
  const [weaponTaken, setWeaponTaken] = useState(false)
  const [markWanted, setMarkWanted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  function set(key: keyof typeof service, value: string) {
    setService(prev => ({ ...prev, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!profile.full_name?.trim()) {
      setError("The officer's full name is required.")
      return
    }
    const agreed = await confirm({
      title: 'Record this desertion?',
      message: markWanted
        ? 'The officer is entered on the desertion register AND marked wanted, which '
          + 'raises an alert across the estate.'
        : 'The officer is entered on the desertion register under your badge.',
      details: [
        `Officer: ${profile.full_name.trim()}`,
        `Service: ${institution}${service.service_number ? ' · ' + service.service_number : ''}`,
        `Weapon taken: ${weaponTaken ? 'YES' : 'no'} · Mark wanted: ${markWanted ? 'YES' : 'no'}`,
      ],
      confirmLabel: 'Record desertion',
      tone: markWanted ? 'danger' : 'default',
    })
    if (!agreed) return

    setSubmitting(true)
    setError('')
    try {
      await desertionsApi.create({
        full_name: profile.full_name.trim(),
        institution,
        national_id_or_passport: profile.national_id_or_passport?.trim() || undefined,
        date_of_birth: profile.date_of_birth || undefined,
        sex: profile.sex || undefined,
        nationality: profile.nationality || undefined,
        service_number: service.service_number.trim() || undefined,
        service_rank: service.service_rank.trim() || undefined,
        unit: service.unit.trim() || undefined,
        duty_station: service.duty_station.trim() || undefined,
        province: profile.res_province || undefined,
        district: profile.res_district || undefined,
        sector: profile.res_sector || undefined,
        last_seen_on_duty: service.last_seen_on_duty || undefined,
        declared_deserted_at: service.declared_deserted_at || undefined,
        weapon_taken: weaponTaken,
        weapon_description: weaponTaken
          ? (service.weapon_description.trim() || undefined) : undefined,
        circumstances: service.circumstances.trim() || undefined,
        clearance_level: service.clearance_level,
        mark_wanted: markWanted,
        person_profile: profile,
      })
      notifySuccess(`${profile.full_name.trim()} recorded on the desertion register.`)
      onSuccess()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not record the desertion.'))
      notifyError(err, 'Could not record the desertion.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">

        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <UserX className="h-5 w-5 text-red-400" aria-hidden />
            <div>
              <h2 className="text-sm font-bold text-white">Record Desertion</h2>
              <p className="text-[13px] text-slate-500">{institution} — own establishment only</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="text-slate-500 hover:text-slate-300">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <form id="desertion-form" onSubmit={handleSubmit} className="p-6 space-y-6">

            <PersonRecordForm
              idPrefix="desertion"
              value={profile}
              onChange={setProfile}
              config={{ ...REGISTRY_CONFIG, media: 'hidden' }}
              disabled={submitting}
            />

            <section className="rounded-xl border border-slate-700/50 bg-slate-800/40 p-4 space-y-4">
              <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                Service Record
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="d-num" className={LABEL}>Service Number</label>
                  <input id="d-num" className={INPUT} value={service.service_number}
                    onChange={e => set('service_number', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="d-rank" className={LABEL}>Rank</label>
                  <input id="d-rank" className={INPUT} value={service.service_rank}
                    onChange={e => set('service_rank', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="d-unit" className={LABEL}>Unit</label>
                  <input id="d-unit" className={INPUT} value={service.unit}
                    onChange={e => set('unit', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="d-station" className={LABEL}>Duty Station</label>
                  <input id="d-station" className={INPUT} value={service.duty_station}
                    onChange={e => set('duty_station', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="d-seen" className={LABEL}>Last Seen On Duty</label>
                  <input id="d-seen" type="date" className={INPUT} value={service.last_seen_on_duty}
                    onChange={e => set('last_seen_on_duty', e.target.value)} />
                </div>
                <div>
                  <label htmlFor="d-declared" className={LABEL}>Declared Deserted</label>
                  <input id="d-declared" type="date" className={INPUT}
                    value={service.declared_deserted_at}
                    onChange={e => set('declared_deserted_at', e.target.value)} />
                  <p className="mt-1 text-[13px] text-slate-500">Defaults to today.</p>
                </div>
              </div>

              <div>
                <label htmlFor="d-circ" className={LABEL}>Circumstances</label>
                <textarea id="d-circ" rows={3} className={INPUT} value={service.circumstances}
                  onChange={e => set('circumstances', e.target.value)}
                  placeholder="How and when the absence was discovered, and what is known since." />
              </div>
            </section>

            {/* The highest-signal field in the record: it decides whether the alert
                raised to NISS and RNP is CRITICAL or HIGH. */}
            <section className={clsx(
              'rounded-xl border p-4 space-y-3',
              weaponTaken ? 'border-red-800 bg-red-950/30' : 'border-slate-700/50 bg-slate-800/40',
            )}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={weaponTaken}
                  onChange={e => setWeaponTaken(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800" />
                <span>
                  <span className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <ShieldAlert className="h-4 w-4 text-red-400" aria-hidden />
                    A firearm is outstanding
                  </span>
                  <span className="block text-[13px] text-slate-400 mt-0.5">
                    Raises a CRITICAL alert to NISS and RNP instead of HIGH.
                  </span>
                </span>
              </label>

              {weaponTaken && (
                <div>
                  <label htmlFor="d-weapon" className={LABEL}>Weapon / equipment description</label>
                  <input id="d-weapon" className={INPUT} value={service.weapon_description}
                    onChange={e => set('weapon_description', e.target.value)}
                    placeholder="Type, serial number, rounds issued…" />
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-700/50 bg-slate-800/40 p-4 space-y-4">
              <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                Classification
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="d-clear" className={LABEL}>Clearance Level</label>
                  <select id="d-clear" className={INPUT} value={service.clearance_level}
                    onChange={e => set('clearance_level', e.target.value)}>
                    {clearanceOptions.map(level => (
                      <option key={level} value={level}>{level}</option>
                    ))}
                  </select>
                  <p className="mt-1 text-[13px] text-slate-500">
                    A desertion is never unclassified.
                    {clearanceOptions.length === 1 && (
                      <> Your clearance files at {clearanceOptions[0]}.</>
                    )}
                  </p>
                </div>
                <div className="flex items-start">
                  <label className="flex items-start gap-3 cursor-pointer mt-6">
                    <input type="checkbox" checked={markWanted}
                      onChange={e => setMarkWanted(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800" />
                    <span>
                      <span className="text-sm text-slate-100">Mark as WANTED</span>
                      <span className="block text-[13px] text-slate-400 mt-0.5">
                        Flags them at every checkpoint in the country. Absence without
                        leave is not automatically grounds for this.
                      </span>
                    </span>
                  </label>
                </div>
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
          <button type="submit" form="desertion-form" disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-900/60
                       hover:bg-red-900 border border-red-800 text-sm font-medium
                       text-red-100 disabled:opacity-50">
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Record Desertion
          </button>
        </div>
      </div>
    </div>
  )
}

export default AddDesertionModal
