'use client'
/**
 * PersonRecordForm — the one intake form, for all six institutions.
 *
 * Mandate clause 1: "all institutions will record information of criminals by
 * filling a given form and all data should be stored in a single centralised
 * database." This component is the given form. It renders `PERSON_FIELDS` from
 * lib/person-form-schema.ts; callers choose which SECTIONS apply, never which
 * fields exist, so no institution can quietly drift back to its own field set.
 *
 *   <PersonRecordForm
 *     value={profile}
 *     onChange={setProfile}
 *     config={VILLAGE_LEADER_CONFIG}
 *     idPrefix="village-report"
 *     provenance={provenance}        // optional, after a registry match
 *   >
 *     <InsecuritySection />          // record-specific payload slot
 *   </PersonRecordForm>
 *
 * PROVENANCE: after the backend resolves a submission against the register it
 * reports which fields it already held. Those inputs are marked "on file" so an
 * officer can see they are contributing to an existing record rather than
 * opening a fresh one — the difference between enriching a file and creating a
 * duplicate, which is invisible without it.
 */
import { useMemo, type ReactNode } from 'react'
import clsx from 'clsx'
import { AlertCircle, FileCheck2 } from 'lucide-react'
import LocationSelector from '@/components/shared/LocationSelector'
import {
  PERSON_SECTIONS, fieldsForSection, isRequired, locationKeys,
  maskIdentifier, MIN_ID_DIGITS,
  type PersonField, type PersonFormConfig, type PersonSectionId,
} from '@/lib/person-form-schema'
import { rwLocationFromFields, type RwLocation } from '@/lib/rw-locations'

// Styling is expressed only through the token scale, never a literal colour, so
// both themes follow from the same classes — see theme-tokens.css.
const LBL = 'block text-xs font-medium text-slate-400 mb-1'
const INP = 'w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 ' +
  'text-sm text-slate-100 placeholder-slate-500 focus:outline-none ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500'

export interface PersonRecordFormProps {
  value: Record<string, string>
  onChange: (next: Record<string, string>) => void
  config: PersonFormConfig
  /** Unique per mounted form — keeps label/input pairs correct when two render. */
  idPrefix: string
  /** Field keys the register already holds, from a resolution response. */
  provenance?: { onFile?: string[]; contributed?: string[] } | null
  disabled?: boolean
  /** Record-specific payload (the report, the case, the custody entry). */
  children?: ReactNode
  /** Rendered inside the media section, so callers supply their own capture UI. */
  mediaSlot?: ReactNode
}

export default function PersonRecordForm({
  value, onChange, config, idPrefix, provenance, disabled, children, mediaSlot,
}: PersonRecordFormProps) {

  const onFile = useMemo(() => new Set(provenance?.onFile ?? []), [provenance])

  function setField(key: string, next: string) {
    onChange({ ...value, [key]: next })
  }

  function patchFields(patch: Record<string, string>) {
    onChange({ ...value, ...patch })
  }

  const visibleSections = PERSON_SECTIONS.filter(s => config[s.id] !== 'hidden')

  return (
    <div className="space-y-8">
      {visibleSections.map(section => (
        <section key={section.id}>
          <div className="flex items-baseline justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wide">
              {section.title}
            </h3>
            {config[section.id] === 'required' && (
              <span className="text-[13px] text-slate-500">Required</span>
            )}
          </div>
          {section.blurb && (
            <p className="text-xs text-slate-500 mb-3">{section.blurb}</p>
          )}

          {section.id === 'media' ? (
            mediaSlot ?? <p className="text-xs text-slate-500">No capture available here.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {fieldsForSection(section.id).map(field => (
                <PersonFieldInput
                  key={field.key}
                  field={field}
                  value={value}
                  idPrefix={idPrefix}
                  required={isRequired(field, config)}
                  disabled={disabled}
                  onFile={onFile}
                  setField={setField}
                  patchFields={patchFields}
                />
              ))}
            </div>
          )}
        </section>
      ))}

      {children}
    </div>
  )
}

// ── One field ───────────────────────────────────────────────────────────────

function PersonFieldInput({
  field, value, idPrefix, required, disabled, onFile, setField, patchFields,
}: {
  field: PersonField
  value: Record<string, string>
  idPrefix: string
  required: boolean
  disabled?: boolean
  onFile: Set<string>
  setField: (key: string, next: string) => void
  patchFields: (patch: Record<string, string>) => void
}) {
  const id = `${idPrefix}-${field.key}`

  // A location field owns its five chain keys; it is "on file" if any of them is.
  const held = field.type === 'location'
    ? locationKeys(field).some(k => onFile.has(k))
    : onFile.has(field.key)

  const label = (
    <label htmlFor={id} className={LBL}>
      {field.label}
      {required && <span className="text-red-400"> *</span>}
      {held && (
        <span className="ml-2 inline-flex items-center gap-1 text-[12px] text-green-400">
          <FileCheck2 className="w-3 h-3" aria-hidden />
          on file
        </span>
      )}
    </label>
  )

  if (field.type === 'location') {
    const current = rwLocationFromFields(value, field.locationFields) as RwLocation
    return (
      <div className="md:col-span-2">
        {label}
        <LocationSelector
          idPrefix={id}
          value={current}
          onChange={(_next, patch) => patchFields(patch)}
          depth={field.depth ?? 'village'}
          required={required}
          disabled={disabled}
          fieldNames={field.locationFields}
          classNames={{ label: LBL, select: INP }}
        />
      </div>
    )
  }

  const common = {
    id,
    disabled,
    required,
    value: value[field.key] ?? '',
    className: INP,
  }

  return (
    <div className={field.type === 'textarea' ? 'md:col-span-2' : undefined}>
      {label}

      {field.type === 'select' ? (
        <select {...common} onChange={e => setField(field.key, e.target.value)}>
          <option value="">Select…</option>
          {field.options?.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : field.type === 'textarea' ? (
        <textarea {...common} rows={3} placeholder={field.placeholder}
          onChange={e => setField(field.key, e.target.value)} />
      ) : (
        <input {...common}
          type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'}
          placeholder={field.placeholder}
          onChange={e => setField(field.key, e.target.value)} />
      )}

      {field.key === 'national_id_or_passport'
        ? <IdentifierHint raw={value[field.key] ?? ''} hint={field.hint} />
        : field.hint && <p className="mt-1 text-[13px] text-slate-500">{field.hint}</p>}
    </div>
  )
}

/**
 * Tells the officer how the value they typed will be treated, before they submit.
 *
 * The distinction is not cosmetic: an identifier with enough digits is hashed and
 * becomes the strongest matching key in the register, while a shorter one is
 * stored as a passport number in the clear. An officer who mistypes a National ID
 * by one digit creates a second file for the same person, and nothing downstream
 * can tell that happened.
 */
function IdentifierHint({ raw, hint }: { raw: string; hint?: string }) {
  const digits = raw.replace(/\D/g, '')
  const trimmed = raw.trim()

  if (!trimmed) {
    return hint ? <p className="mt-1 text-[13px] text-slate-500">{hint}</p> : null
  }

  if (digits.length >= MIN_ID_DIGITS) {
    return (
      <p className="mt-1 text-[13px] text-green-400">
        Stored as a one-way hash · shown as {maskIdentifier(trimmed)}
      </p>
    )
  }

  return (
    <p className="mt-1 text-[13px] text-amber-400 flex items-start gap-1">
      <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" aria-hidden />
      <span>
        Too few digits for a National ID — this will be recorded as a passport
        number and stored in the clear.
      </span>
    </p>
  )
}

/** Small helper so callers can show what a submission contributed. */
export function ProvenanceSummary({
  matched, method, filled,
}: { matched: boolean; method?: string; filled?: string[] }) {
  if (!matched) {
    return (
      <p className="text-xs text-slate-400">
        No existing record matched — a new registry entry was created.
      </p>
    )
  }
  return (
    <div className="text-xs text-slate-400 space-y-1">
      <p className="text-green-400">
        Matched an existing registry record{method ? ` by ${method.replace(/_/g, ' ').toLowerCase()}` : ''}.
      </p>
      {filled && filled.length > 0 && (
        <p>This submission added: {filled.join(', ').replace(/_/g, ' ')}.</p>
      )}
    </div>
  )
}
