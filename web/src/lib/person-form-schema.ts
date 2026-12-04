/**
 * person-form-schema.ts — the canonical civil profile, declared once.
 *
 * Mandate clause 1 requires every institution to record people by "filling a given
 * form". Before this file each institution had its own: the village-leader page
 * declared the 20 mandated fields inline, AddSuspectModal collected a different
 * eleven, AddCorrectionModal a third set. The same human being was therefore
 * described differently depending on who met them first.
 *
 * This is the one declaration. `PersonRecordForm` renders it, and every caller
 * chooses which SECTIONS apply rather than which fields exist — a caller may hide
 * a section or make it required, but it cannot invent a field or rename one, which
 * is what kept the three forms from converging before.
 *
 * FIELD KEYS ARE A WIRE CONTRACT. They are what the backend's
 * PersonResolutionService maps onto `person_profiles` columns (`pob_district` →
 * `birth_district`, and so on). Renaming a key here silently stops that column
 * being written — the insert still succeeds, the value just never lands.
 */
import {
  RW_FIELDS_BIRTHPLACE, RW_FIELDS_DOMICILE, RW_FIELDS_RESIDENTIAL,
  type RwLevel,
} from './rw-locations'

// ── Option lists ────────────────────────────────────────────────────────────

export const SEX_OPTIONS = ['Male', 'Female'] as const
export const MARITAL_OPTIONS = ['Single', 'Married', 'Divorced', 'Widowed'] as const
export const EDUCATION_OPTIONS = [
  'None', 'Primary', 'Secondary (O-Level)', 'Secondary (A-Level)',
  'Vocational / TVET', 'Bachelor', 'Masters', 'PhD',
] as const

// ── Shape ───────────────────────────────────────────────────────────────────

export type PersonFieldType =
  | 'text' | 'date' | 'select' | 'number' | 'textarea' | 'location'

export type PersonSectionId =
  | 'identity' | 'contact' | 'residence' | 'family' | 'socioeconomic' | 'media'

export interface PersonField {
  key: string
  label: string
  section: PersonSectionId
  type?: PersonFieldType
  options?: readonly string[]
  placeholder?: string
  /** For `location`: which profile keys the selector reads and writes. */
  locationFields?: Partial<Record<RwLevel, string>>
  /** For `location`: deepest level collected. Defaults to `village`. */
  depth?: RwLevel
  /** Required in every context that shows this field at all. */
  alwaysRequired?: boolean
  /** Shown under the input. */
  hint?: string
}

/**
 * The mandated field order. Do not reorder casually — officers transcribe from a
 * paper form that follows this sequence, and a reordered screen produces
 * transcription errors that look like data-entry carelessness.
 */
export const PERSON_FIELDS: readonly PersonField[] = [
  // ── Identity ──────────────────────────────────────────────────────────────
  { key: 'full_name', label: 'Full Name', section: 'identity', alwaysRequired: true,
    placeholder: 'Names as on the National ID' },
  { key: 'national_id_or_passport', label: 'National ID / Passport Number', section: 'identity',
    placeholder: '16-digit NID or passport number',
    hint: 'Used to match this person against the national register. The number itself is never stored — only a one-way hash.' },
  { key: 'date_of_birth', label: 'Date of Birth', section: 'identity', type: 'date' },
  { key: 'sex', label: 'Sex', section: 'identity', type: 'select', options: SEX_OPTIONS },
  { key: 'nationality', label: 'Nationality', section: 'identity', placeholder: 'e.g. Rwandan' },
  { key: 'party_status', label: 'Party Status', section: 'identity',
    placeholder: 'e.g. Member of political party X / None' },

  // ── Contact ───────────────────────────────────────────────────────────────
  { key: 'telephone', label: 'Telephone Number', section: 'contact', placeholder: '07XX XXX XXX' },
  { key: 'email', label: 'Email', section: 'contact', placeholder: 'example@mail.com' },
  { key: 'alternative_contact', label: 'Alternative Contact Information', section: 'contact',
    placeholder: 'Next of kin / relative name and phone' },

  // ── Residence ─────────────────────────────────────────────────────────────
  // A village name alone is ambiguous — nine cells in Rwanda are called Karambi —
  // so these collect the full parent chain, never a free-text address.
  // Collected to village depth, as the village-leader form always has. The
  // server only *requires* district here (LocationCheck "Place of birth"), but
  // narrowing the form to district would throw away sector/cell/village that
  // officers already record.
  { key: 'place_of_birth', label: 'Place of Birth', section: 'residence',
    type: 'location', locationFields: RW_FIELDS_BIRTHPLACE },
  { key: 'residential_address', label: 'Residential Address', section: 'residence',
    type: 'location', locationFields: RW_FIELDS_RESIDENTIAL },
  { key: 'domicile_address', label: 'Domicile Address', section: 'residence',
    type: 'location', locationFields: RW_FIELDS_DOMICILE },

  // ── Family ────────────────────────────────────────────────────────────────
  { key: 'father_name', label: "Father's Name", section: 'family' },
  { key: 'mother_name', label: "Mother's Name", section: 'family' },
  { key: 'spouse_name', label: "Spouse's Name", section: 'family' },
  { key: 'marital_status', label: 'Marital Status', section: 'family',
    type: 'select', options: MARITAL_OPTIONS },
  { key: 'number_of_children', label: 'Number of Children', section: 'family',
    type: 'number', placeholder: '0' },

  // ── Socio-economic ────────────────────────────────────────────────────────
  { key: 'profession', label: 'Profession', section: 'socioeconomic',
    placeholder: 'e.g. Farmer, Trader, Driver' },
  { key: 'education_level', label: 'Education Level', section: 'socioeconomic',
    type: 'select', options: EDUCATION_OPTIONS },
  { key: 'properties', label: 'Properties', section: 'socioeconomic', type: 'textarea',
    placeholder: 'Known properties (land, houses, vehicles, businesses…)' },
  { key: 'health_status', label: 'Health Status', section: 'socioeconomic',
    placeholder: 'e.g. Healthy, chronic illness, disability' },
]

export const PERSON_SECTIONS: { id: PersonSectionId; title: string; blurb?: string }[] = [
  { id: 'identity', title: 'Identity' },
  { id: 'contact', title: 'Contact' },
  { id: 'residence', title: 'Residence', blurb: 'Full administrative chain — a village name alone is ambiguous.' },
  { id: 'family', title: 'Family' },
  { id: 'socioeconomic', title: 'Socio-economic' },
  { id: 'media', title: 'Photograph & Documents' },
]

// ── Per-caller configuration ────────────────────────────────────────────────

export type SectionMode = 'required' | 'optional' | 'hidden'

/** Which sections a given intake shows, and how strictly. */
export type PersonFormConfig = Partial<Record<PersonSectionId, SectionMode>>

/**
 * The village-leader community report: the full mandated profile, because this is
 * the form the mandate describes and the one the other institutions were told to
 * adopt.
 */
export const VILLAGE_LEADER_CONFIG: PersonFormConfig = {
  identity: 'required', contact: 'optional', residence: 'optional',
  family: 'optional', socioeconomic: 'optional', media: 'optional',
}

/**
 * Registry intake by an investigator. Same fields; the civil detail is optional
 * because an investigator often opens a file knowing only a name and an ID.
 */
export const REGISTRY_CONFIG: PersonFormConfig = {
  identity: 'required', contact: 'optional', residence: 'optional',
  family: 'optional', socioeconomic: 'optional', media: 'optional',
}

/** Custody intake — identity and next-of-kin matter most at the gate. */
export const CUSTODY_CONFIG: PersonFormConfig = {
  identity: 'required', contact: 'optional', residence: 'optional',
  family: 'optional', socioeconomic: 'optional', media: 'optional',
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** The keys a `location` field owns — it writes five, not one. */
export function locationKeys(field: PersonField): string[] {
  return Object.values(field.locationFields ?? {})
}

/** Every form-state key the schema produces, location chains expanded. */
export function allPersonKeys(): string[] {
  return PERSON_FIELDS.flatMap(f =>
    f.type === 'location' ? locationKeys(f) : [f.key])
}

/** Blank form state. */
export function emptyPersonProfile(): Record<string, string> {
  return Object.fromEntries(allPersonKeys().map(k => [k, ''])) as Record<string, string>
}

export function fieldsForSection(section: PersonSectionId): PersonField[] {
  return PERSON_FIELDS.filter(f => f.section === section)
}

/**
 * Is this field required in this configuration?
 *
 * A field is required when it is marked `alwaysRequired` AND its section is
 * shown. Marking a whole section `required` does not make every field in it
 * mandatory — it means the section must be completed to a useful degree, which
 * only the caller can judge.
 */
export function isRequired(field: PersonField, config: PersonFormConfig): boolean {
  return !!field.alwaysRequired && config[field.section] !== 'hidden'
}

/**
 * Digits-only length that distinguishes a National ID from a passport.
 * Mirrors MIN_ID_DIGITS in PersonResolutionService — the two must agree, or the
 * form tells the officer one thing and the register does another.
 */
export const MIN_ID_DIGITS = 8

/** Display form of an identifier. The plaintext is never sent to any log. */
export function maskIdentifier(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.length < MIN_ID_DIGITS) return raw
  return `••••${digits.slice(-4)}`
}
