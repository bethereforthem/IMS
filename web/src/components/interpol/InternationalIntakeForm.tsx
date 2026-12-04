'use client'

import { useMemo, useState } from 'react'
import { suspectsApi, apiErrorMessage } from '@/lib/api'
import {
  COUNTRY_OPTIONS, codeForLabel, labelForCode,
  TRAVEL_DOCUMENTS, INTERPOL_NOTICES,
} from '@/lib/countries'
import { Button } from '@/components/shared/Button'
import { Globe, AlertTriangle, ShieldAlert, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import clsx from 'clsx'
import { useConfirm } from '@/components/shared/ConfirmProvider'

// ---------------------------------------------------------------------------
// International (INTERPOL) person intake.
//
// The same registry, the same resolution rules, the same search — but the intake
// is shaped by a passport rather than by a Rwandan National ID, and that changes
// the form in three concrete ways:
//
// 1. Addresses are NOT the Rwandan administrative chain. A subject resident in
//    Kampala has no Rwandan district, and the domestic form's LocationSelector
//    validates against a dataset that does not cover them. Here the country is a
//    dropdown and everything below it is free text, because that is genuinely all
//    the source document gives.
//
// 2. The fields follow the travel document. A national identity card has no MRZ,
//    no expiry and no issuing authority worth recording; a refugee travel document
//    has no meaningful nationality (the MRZ reads XXB). Showing every field for
//    every document type invites the officer to invent values for the ones their
//    document does not carry.
//
// 3. The identifier is the passport number, matched against the register the same
//    way a National ID is — hashed, never stored in the clear. That is what lets a
//    foreign subject surface in domestic search results rather than sitting in a
//    separate silo.
//
// Field order follows the machine-readable zone as it is read off the document,
// top line then bottom line, so an officer transcribing from a passport works
// straight down the page.
// ---------------------------------------------------------------------------

/** Which optional blocks a given travel document actually carries. */
function documentShape(doc: string) {
  const isCard = doc === 'National identity card'
  const isRefugee = doc.startsWith('Refugee') || doc === 'Laissez-passer'
  return {
    // A national ID card has no MRZ expiry or issuing authority worth recording.
    showExpiry: !isCard,
    showIssuingAuthority: !isCard,
    // For a refugee document the "issuing country" is the host state, not the
    // nationality — labelling it correctly is the difference between a usable
    // record and a misleading one.
    issuingCountryLabel: isRefugee ? 'Issuing state (host country)' : 'Issuing country',
    nationalityHint: isRefugee
      ? 'Often XXB on a Convention travel document — record what the MRZ says, not what you infer.'
      : 'As printed in the MRZ, ISO alpha-3.',
  }
}

interface Props {
  onRegistered?: (suspectId: string) => void
}

export function InternationalIntakeForm({ onRegistered }: Props) {
  const confirm = useConfirm()
  const [doc, setDoc] = useState<string>('Passport')
  const [f, setF] = useState<Record<string, string>>({
    surname: '', given_names: '', nationality: '', date_of_birth: '', sex: '',
    document_number: '', issuing_country: '', place_of_issue: '', date_of_expiry: '',
    issuing_authority: '',
    res_country: '', res_state: '', res_city: '', res_street: '',
    birth_country: '', birth_city: '',
    interpol_file_no: '', interpol_notice: 'NONE',
    offence: '', status: 'ACTIVE', threat_level: '3',
    clearance_level: 'CONFIDENTIAL', notes: '',
  })
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<{ id: string; reference?: string } | null>(null)

  const shape = useMemo(() => documentShape(doc), [doc])
  const set = (k: string, v: string) => setF(s => ({ ...s, [k]: v }))

  const nationalityCode = codeForLabel(f.nationality)
  const canSubmit = !!f.surname.trim() && !!f.given_names.trim() && !!nationalityCode && !saving

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return

    if (!await confirm({
      title: 'Register this international subject?',
      message: 'A foreign criminal record is filed into the Rwandan register and becomes '
        + 'searchable by every service cleared to see it.',
      details: [
        `Subject: ${f.given_names.trim()} ${f.surname.trim()}`,
        `Nationality: ${f.nationality || '—'}`,
        `Notice: ${f.interpol_notice} · Classification: ${f.clearance_level}`,
      ],
      confirmLabel: 'Register subject',
    })) return

    setSaving(true)
    try {
      const notice = INTERPOL_NOTICES.find(n => n.value === f.interpol_notice)
      const { data } = await suspectsApi.create({
        first_name: f.given_names.trim(),
        last_name: f.surname.trim(),
        // Foreign-origin records are owned by INTERNATIONAL, never by a Rwandan
        // service — the owning institution is who holds the file, and no Rwandan
        // service holds this one.
        owning_institution: 'INTERNATIONAL',
        status: f.status,
        clearance_level: f.clearance_level,
        threat_level: Number(f.threat_level) || undefined,
        date_of_birth: f.date_of_birth || undefined,
        gender: f.sex || undefined,
        // CHAR(3) in the database — the alpha-3 code, not the display label.
        nationality: nationalityCode ?? undefined,
        // Hashed server-side and discarded. This is what makes the subject
        // findable by document number in ordinary search.
        national_id_or_passport: f.document_number.trim() || undefined,
        international: true,
        country_of_residence: codeForLabel(f.res_country) ?? undefined,
        interpol_file_no: f.interpol_file_no.trim() || undefined,
        interpol_notice: f.interpol_notice === 'NONE'
          ? undefined
          : `${notice?.value} — ${notice?.label.split(' — ')[1] ?? ''}`.trim(),
        notes: composeNotes(f, doc, shape),
        // Read as country / state / city by the server's international branch.
        birthplace: pruned({
          country: codeForLabel(f.birth_country) ?? undefined,
          district: f.birth_city.trim() || undefined,
        }),
        residence: pruned({
          country: codeForLabel(f.res_country) ?? undefined,
          province: f.res_state.trim() || undefined,
          district: f.res_city.trim() || undefined,
          street: f.res_street.trim() || undefined,
        }),
        person_profile: pruned({
          full_name: `${f.given_names.trim()} ${f.surname.trim()}`.trim(),
          nationality: nationalityCode ?? undefined,
          date_of_birth: f.date_of_birth || undefined,
          sex: f.sex || undefined,
          residence_country: codeForLabel(f.res_country) ?? undefined,
          residence_province: f.res_state.trim() || undefined,
          residence_district: f.res_city.trim() || undefined,
          birth_country: codeForLabel(f.birth_country) ?? undefined,
          birth_district: f.birth_city.trim() || undefined,
        }) as Record<string, string>,
      })
      setDone({ id: data.id, reference: data.ims_reference })
      toast.success('International subject registered and searchable.')
      onRegistered?.(data.id)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not register this subject.'))
    } finally {
      setSaving(false)
    }
  }

  if (done) {
    return (
      <div className="rounded-xl border border-accent-700 bg-accent-950/30 p-6 text-center">
        <CheckCircle2 className="mx-auto h-8 w-8 text-accent-400" />
        <h2 className="mt-2 text-base font-bold text-white">Subject registered</h2>
        <p className="mt-1 text-sm text-slate-300">
          Filed as <span className="font-mono text-white">{done.reference ?? done.id.slice(0, 8)}</span>.
          They are now in the national register and will surface in search, the crime
          map and any clearance check — including by passport number.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="subtle" onClick={() => { setDone(null); setF(s => ({ ...s, surname: '', given_names: '', document_number: '', interpol_file_no: '' })) }}>
            Register another
          </Button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-5">

      {/* ── Which document is in front of the officer ─────────────────── */}
      <Section
        icon={Globe}
        title="Travel document"
        blurb="Pick this first — the rest of the form follows what the document actually carries."
      >
        <Grid>
          <Field label="Document type" required>
            <Select value={doc} onChange={setDoc} options={[...TRAVEL_DOCUMENTS]} />
          </Field>
          <Field label="Document number"
                 hint="Hashed on arrival and never stored in the clear. Supplying it is what lets the register recognise this person if another institution already holds a file.">
            <Input value={f.document_number} onChange={v => set('document_number', v)}
                   placeholder="e.g. B1234567" />
          </Field>
          <Field label={shape.issuingCountryLabel}>
            <Select value={f.issuing_country} onChange={v => set('issuing_country', v)}
                    options={COUNTRY_OPTIONS} placeholder="Select a country…" />
          </Field>
          {shape.showExpiry && (
            <Field label="Date of expiry">
              <Input type="date" value={f.date_of_expiry} onChange={v => set('date_of_expiry', v)} />
            </Field>
          )}
          {shape.showIssuingAuthority && (
            <Field label="Issuing authority" hint="As printed on the document.">
              <Input value={f.issuing_authority} onChange={v => set('issuing_authority', v)}
                     placeholder="e.g. Ministry of Internal Affairs" />
            </Field>
          )}
          <Field label="Place of issue">
            <Input value={f.place_of_issue} onChange={v => set('place_of_issue', v)}
                   placeholder="e.g. Kampala" />
          </Field>
        </Grid>
      </Section>

      {/* ── The MRZ, read top line then bottom line ───────────────────── */}
      <Section
        title="Identity, as printed"
        blurb="Transcribe from the machine-readable zone exactly — do not correct spellings or expand initials."
      >
        <Grid>
          <Field label="Surname" required>
            <Input value={f.surname} onChange={v => set('surname', v)} placeholder="MUGABO" />
          </Field>
          <Field label="Given names" required>
            <Input value={f.given_names} onChange={v => set('given_names', v)} placeholder="JEAN PAUL" />
          </Field>
          <Field label="Nationality" required hint={shape.nationalityHint}>
            <Select value={f.nationality} onChange={v => set('nationality', v)}
                    options={COUNTRY_OPTIONS} placeholder="Select a nationality…" />
          </Field>
          <Field label="Date of birth">
            <Input type="date" value={f.date_of_birth} onChange={v => set('date_of_birth', v)} />
          </Field>
          <Field label="Sex">
            <Select value={f.sex} onChange={v => set('sex', v)} options={['M', 'F', 'X']}
                    placeholder="—" />
          </Field>
        </Grid>
      </Section>

      {/* ── Where they are, in a form the source can actually support ─── */}
      <Section
        title="Place of birth and residence"
        blurb="Country from the list; everything below it is free text. Nothing here is validated against a dataset, because none of this system's datasets cover it."
      >
        <Grid>
          <Field label="Country of birth">
            <Select value={f.birth_country} onChange={v => set('birth_country', v)}
                    options={COUNTRY_OPTIONS} placeholder="Select a country…" />
          </Field>
          <Field label="City or town of birth">
            <Input value={f.birth_city} onChange={v => set('birth_city', v)} placeholder="e.g. Bujumbura" />
          </Field>
          <Field label="Country of residence">
            <Select value={f.res_country} onChange={v => set('res_country', v)}
                    options={COUNTRY_OPTIONS} placeholder="Select a country…" />
          </Field>
          <Field label="State, region or province">
            <Input value={f.res_state} onChange={v => set('res_state', v)} placeholder="e.g. Central Region" />
          </Field>
          <Field label="City">
            <Input value={f.res_city} onChange={v => set('res_city', v)} placeholder="e.g. Kampala" />
          </Field>
          <Field label="Street address">
            <Input value={f.res_street} onChange={v => set('res_street', v)} placeholder="e.g. 12 Nakasero Road" />
          </Field>
        </Grid>
      </Section>

      {/* ── The reason the record exists ──────────────────────────────── */}
      <Section
        icon={ShieldAlert}
        title="International crime record"
        blurb="What this subject is recorded for, and under which notice."
      >
        <Grid>
          <Field label="INTERPOL file number">
            <Input value={f.interpol_file_no} onChange={v => set('interpol_file_no', v)}
                   placeholder="e.g. 2026/12345" />
          </Field>
          <Field label="Notice"
                 hint="These are not interchangeable severities — a Red notice is a request to arrest, a Yellow notice is a missing person.">
            <select
              value={f.interpol_notice}
              onChange={e => set('interpol_notice', e.target.value)}
              className={INPUT}
            >
              {INTERPOL_NOTICES.map(n => (
                <option key={n.value} value={n.value}>{n.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Registry status">
            <Select value={f.status} onChange={v => set('status', v)}
                    options={['ACTIVE', 'WANTED', 'INTERPOL_FLAGGED', 'ARRESTED', 'CONVICTED', 'RELEASED', 'DECEASED']} />
          </Field>
          <Field label="Threat level (1–5)">
            <Select value={f.threat_level} onChange={v => set('threat_level', v)}
                    options={['1', '2', '3', '4', '5']} />
          </Field>
          <Field label="Classification"
                 hint="An INTERPOL notice is public information; over-classifying it hides the subject from the officers who need to recognise them.">
            <Select value={f.clearance_level} onChange={v => set('clearance_level', v)}
                    options={['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET']} />
          </Field>
        </Grid>
        <Field label="Offence and circumstances" className="mt-3">
          <textarea
            rows={3}
            value={f.offence}
            onChange={e => set('offence', e.target.value)}
            placeholder="The offence as stated in the notice or the requesting country's submission."
            className={INPUT}
          />
        </Field>
        <Field label="Additional notes" className="mt-3">
          <textarea
            rows={2}
            value={f.notes}
            onChange={e => set('notes', e.target.value)}
            className={INPUT}
          />
        </Field>
      </Section>

      {!nationalityCode && (f.surname || f.given_names) && (
        <p className="flex items-center gap-1.5 text-xs text-amber-400">
          <AlertTriangle className="h-3.5 w-3.5" />
          Nationality must be chosen from the list — it is stored as the ISO alpha-3 code.
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="submit" variant="primary" size="lg" disabled={!canSubmit} loading={saving}>
          Register subject
        </Button>
      </div>
    </form>
  )
}

/**
 * Fold the document details into the notes.
 *
 * <p>`suspects` has no columns for an issuing authority or an expiry date, and
 * widening the registry spine for the INTERPOL channel alone would change the
 * response shape for every existing caller. They go into the notes as readable
 * text, which is where the domestic intake already puts its address chains.
 */
function composeNotes(f: Record<string, string>, doc: string,
                      shape: ReturnType<typeof documentShape>): string {
  const lines: string[] = []
  if (f.offence.trim()) lines.push(`Offence: ${f.offence.trim()}`)
  const docBits = [doc]
  if (f.issuing_country) docBits.push(`issued by ${labelForCode(codeForLabel(f.issuing_country) ?? '')}`)
  if (f.place_of_issue.trim()) docBits.push(`at ${f.place_of_issue.trim()}`)
  if (shape.showExpiry && f.date_of_expiry) docBits.push(`expires ${f.date_of_expiry}`)
  if (shape.showIssuingAuthority && f.issuing_authority.trim()) {
    docBits.push(`authority ${f.issuing_authority.trim()}`)
  }
  lines.push(`Travel document: ${docBits.join(', ')}`)
  if (f.notes.trim()) lines.push(f.notes.trim())
  return lines.join('\n')
}

/** Drop empty keys so the server sees an absent field rather than a blank one. */
function pruned<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') out[k] = v
  }
  return out as T
}

// ── Small form pieces ───────────────────────────────────────────────────────

const INPUT = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm '
  + 'text-slate-200 placeholder:text-slate-600 focus:border-accent-500 focus:outline-none'

function Section({ icon: Icon, title, blurb, children }: {
  icon?: React.ComponentType<{ className?: string }>
  title: string; blurb?: string; children: React.ReactNode
}) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <h2 className="flex items-center gap-2 text-sm font-bold text-white">
        {Icon && <Icon className="h-4 w-4 text-slate-500" />}
        {title}
      </h2>
      {blurb && <p className="mb-3 mt-0.5 text-xs leading-snug text-slate-500">{blurb}</p>}
      {children}
    </section>
  )
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
}

function Field({ label, required, hint, className, children }: {
  label: string; required?: boolean; hint?: string
  className?: string; children: React.ReactNode
}) {
  return (
    <label className={clsx('block', className)}>
      <span className="mb-1 block text-[13px] font-semibold uppercase tracking-wide text-slate-400">
        {label}{required && <span className="ml-0.5 text-red-400">*</span>}
      </span>
      {children}
      {hint && <span className="mt-0.5 block text-[12px] leading-snug text-slate-600">{hint}</span>}
    </label>
  )
}

function Input({ value, onChange, type = 'text', placeholder }: {
  value: string; onChange: (v: string) => void; type?: string; placeholder?: string
}) {
  return (
    <input type={type} value={value} placeholder={placeholder}
           onChange={e => onChange(e.target.value)} className={INPUT} />
  )
}

function Select({ value, onChange, options, placeholder }: {
  value: string; onChange: (v: string) => void
  options: string[] | readonly string[]; placeholder?: string
}) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} className={INPUT}>
      {placeholder && <option value="">{placeholder}</option>}
      {options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  )
}
