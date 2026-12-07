'use client'
import { useState, useEffect, useCallback } from 'react'
import { api, desertionsApi, transitApi } from '@/lib/api'
import { format, formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import {
  User, X, AlertTriangle, Loader2, Shield, FileText, Lock,
  Briefcase, Building2, Fingerprint, Megaphone, MapPin, UserX, Route,
} from 'lucide-react'
import type { ServiceDesertion, TransitRecord } from '@/types'
import { Tooltip } from '@/components/shared/Tooltip'
import { SUSPECT_STATUS, THREAT_LEVEL, CASE_STATUS, useGlossary } from '@/lib/glossary'

interface LinkedCase {
  id: string
  case_reference: string
  title: string
  status: string
  lead_institution: string
  role?: string
}

interface WarrantRow {
  id: string
  warrant_type?: string
  charges?: string
  priority?: string
  active?: boolean
  issued_at?: string
}

interface CustodyRow {
  id?: string
  facility_name?: string
  cell_block?: string
  custody_status?: string
  intake_date?: string
  release_date?: string
  actual_release_at?: string
  sentence_years?: number
  offense_description?: string
  court_name?: string
  next_review?: string
}

interface CommunityProfile {
  full_name?: string
  party_status?: string
  father_name?: string
  mother_name?: string
  date_of_birth?: string
  sex?: string
  place_of_birth?: string
  residential_address?: string
  domicile_address?: string
  telephone?: string
  email?: string
  national_id_or_passport?: string
  nationality?: string
  marital_status?: string
  profession?: string
  properties?: string
  health_status?: string
  education_level?: string
  number_of_children?: string
  alternative_contact?: string
}

/**
 * The 1:1 civil profile from `person_profiles` — the national register's own
 * record of the person, as distinct from what a village leader reported about
 * them (`CommunityProfile` above). Addresses arrive as the five administrative
 * levels rather than one string, because that is how Rwandan addresses are held
 * and validated everywhere else in this system.
 */
interface RegistryProfile {
  party_status?: string | null
  father_name?: string | null
  mother_name?: string | null
  spouse_name?: string | null
  birth_country?: string | null; birth_province?: string | null; birth_district?: string | null
  birth_sector?: string | null; birth_cell?: string | null; birth_village?: string | null
  residence_country?: string | null; residence_province?: string | null; residence_district?: string | null
  residence_sector?: string | null; residence_cell?: string | null; residence_village?: string | null
  domicile_country?: string | null; domicile_province?: string | null; domicile_district?: string | null
  domicile_sector?: string | null; domicile_cell?: string | null; domicile_village?: string | null
  telephone?: string | null
  email?: string | null
  alternative_contact?: string | null
  marital_status?: string | null
  profession?: string | null
  education_level?: string | null
  number_of_children?: string | null
  properties?: string | null
  health_status?: string | null
  /** SOURCE = an officer entered it about a real person; TEST_DATA = generated. */
  data_source?: string | null
}

interface PersonMediaRow {
  id: string
  media_type?: string
  storage_bucket?: string
  storage_path?: string
  signed_url?: string | null
  is_primary?: boolean
}

interface CommunityReport {
  id: string
  insecurity_type?: string | null
  description?: string | null
  person_profile?: CommunityProfile | null
  file_urls?: string[]
  location_description?: string | null
  reported_at?: string
  reporter?: { full_name: string; badge_number: string } | null
  institution?: string
}

interface SuspectDetail {
  id: string
  ims_reference?: string
  full_name: string
  first_name?: string
  last_name?: string
  aliases?: string[]
  status: string
  clearance_level?: string
  date_of_birth?: string
  gender?: string
  nationality?: string
  /** Masked for display, e.g. "1193 8*** **** *467". The full number is never stored. */
  national_id_masked?: string
  passport_number?: string
  height_cm?: number
  weight_kg?: number
  eye_color?: string
  distinguishing_marks?: string
  physical_description?: string
  owning_institution?: string
  interpol_notice?: string
  interpol_file_no?: string
  threat_level?: number
  known_associates?: string
  notes?: string
  created_at?: string
  linked_cases?: LinkedCase[]
  warrants?: WarrantRow[]
  corrections_records?: CustodyRow[]
  community_reports?: CommunityReport[]
}

const STATUS_BADGE: Record<string, string> = {
  WANTED:           'text-red-400 bg-red-950 border border-red-900/50',
  ACTIVE:           'text-amber-400 bg-amber-950 border border-amber-900/40',
  ARRESTED:         'text-blue-400 bg-blue-950 border border-blue-900/40',
  IN_CUSTODY:       'text-purple-400 bg-purple-950 border border-purple-900/40',
  CONVICTED:        'text-slate-300 bg-slate-800 border border-slate-700',
  RELEASED:         'text-green-400 bg-green-950 border border-green-900/40',
  INTERPOL_FLAGGED: 'text-orange-400 bg-orange-950 border border-orange-900/40',
  DECEASED:         'text-slate-500 bg-slate-800 border border-slate-700',
}

const CASE_STATUS_BADGE: Record<string, string> = {
  OPEN:                'text-blue-400 bg-blue-950',
  UNDER_INVESTIGATION: 'text-amber-400 bg-amber-950',
  PROSECUTION:         'text-orange-400 bg-orange-950',
  CLOSED:              'text-green-400 bg-green-950',
  COLD:                'text-slate-400 bg-slate-800',
}

const CLASSIFICATION_BADGE: Record<string, string> = {
  TOP_SECRET:   'text-red-400 bg-red-950 border border-red-900/40',
  SECRET:       'text-amber-400 bg-amber-950 border border-amber-900/40',
  CONFIDENTIAL: 'text-yellow-400 bg-yellow-950 border border-yellow-900/30',
  UNCLASSIFIED: 'text-green-400 bg-green-950 border border-green-900/30',
}

function Field({ label, value }: { label: string; value?: string | number | null }) {
  if (value === null || value === undefined || value === '') return null
  return (
    <div className="bg-slate-800/60 rounded-lg p-3">
      <p className="text-[12px] text-slate-500 uppercase tracking-wider">{label}</p>
      <p className="text-xs text-slate-200 mt-0.5">{String(value)}</p>
    </div>
  )
}

export function SuspectDetailModal({
  suspectId, onClose, onOpenCase,
}: {
  suspectId: string
  onClose: () => void
  onOpenCase?: (caseId: string) => void
}) {
  const describe = useGlossary()
  const [detail, setDetail] = useState<SuspectDetail | null>(null)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error' | 'justify' | 'clearance'>('loading')
  const [denyMessage, setDenyMessage] = useState('')
  const [justification, setJustification] = useState('')

  const load = useCallback((withJustification?: string) => {
    setLoadState('loading')
    const params = withJustification ? { justification: withJustification } : undefined
    api.get(`/suspects/${suspectId}`, { params })
      .then(r => { setDetail(r.data as SuspectDetail); setLoadState('ready') })
      .catch(err => {
        if (err?.response?.status === 403) {
          const msg: string = err.response?.data?.error ?? ''
          setDenyMessage(msg)
          // TOP_SECRET records require a written justification (audited);
          // insufficient clearance is a hard denial
          setLoadState(msg.toLowerCase().includes('justification') ? 'justify' : 'clearance')
        } else {
          setLoadState('error')
        }
      })
  }, [suspectId])

  useEffect(() => { load() }, [load])

  // Service record, fetched separately so GET /suspects/{id} keeps the response
  // shape every existing caller already reads. Scoped server-side exactly like
  // the register: out-of-clearance and out-of-institution records are simply
  // absent, and a 403 here (the role holds no desertion:read at all) leaves the
  // section hidden rather than showing an error on an unrelated profile.
  const [desertions, setDesertions] = useState<ServiceDesertion[]>([])
  useEffect(() => {
    let cancelled = false
    desertionsApi.forSuspect(suspectId)
      .then(r => { if (!cancelled) setDesertions(r.data ?? []) })
      .catch(() => { if (!cancelled) setDesertions([]) })
    return () => { cancelled = true }
  }, [suspectId])

  // Movement timeline — the "when they are going" half of the register. Same
  // pattern and same reasoning as the service record above.
  const [transits, setTransits] = useState<TransitRecord[]>([])
  useEffect(() => {
    let cancelled = false
    transitApi.forSuspect(suspectId)
      .then(r => { if (!cancelled) setTransits(r.data ?? []) })
      .catch(() => { if (!cancelled) setTransits([]) })
    return () => { cancelled = true }
  }, [suspectId])

  // Civil profile and photograph. Same pattern and same reasoning as the two
  // sections above: separate endpoints, and a 403 (the role holds no
  // person_media:read at all) hides the section rather than erroring the file.
  const [profile, setProfile] = useState<RegistryProfile | null>(null)
  useEffect(() => {
    let cancelled = false
    api.get(`/suspects/${suspectId}/profile`)
      .then(r => { if (!cancelled) setProfile(r.data ?? null) })
      .catch(() => { if (!cancelled) setProfile(null) })
    return () => { cancelled = true }
  }, [suspectId])

  const [photo, setPhoto] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    api.get(`/suspects/${suspectId}/media`)
      .then(r => {
        if (cancelled) return
        const rows: PersonMediaRow[] = r.data ?? []
        const face = rows.find(m => m.is_primary && m.media_type === 'FACE') ?? rows.find(m => m.is_primary)
        if (!face) return setPhoto(null)
        // Stored photographs (on this server, LocalMediaStore) arrive with a short-lived signed
        // URL. Locally-served files (bucket 'public-local') have none — their
        // storage_path is already a path under /public and is used directly.
        setPhoto(face.signed_url ?? face.storage_path ?? null)
      })
      .catch(() => { if (!cancelled) setPhoto(null) })
    return () => { cancelled = true }
  }, [suspectId])

  const age = detail?.date_of_birth
    ? Math.floor((Date.now() - new Date(detail.date_of_birth).getTime()) / (365.25 * 24 * 3600 * 1000))
    : null

  /** Village → Cell → Sector → District → Province, the way an address is read aloud. */
  const addressOf = (p: RegistryProfile, k: 'birth' | 'residence' | 'domicile') =>
    [p[`${k}_village`], p[`${k}_cell`], p[`${k}_sector`], p[`${k}_district`], p[`${k}_province`], p[`${k}_country`]]
      .filter(Boolean).join(', ') || null

  const activeWarrants = (detail?.warrants ?? []).filter(w => w.active)

  const communityReports = detail?.community_reports ?? []
  // Most recent report carrying a civil profile from a village leader
  const communityProfile = communityReports.find(r => r.person_profile)?.person_profile

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <Fingerprint className="h-4 w-4 text-violet-400" />
            <span className="text-sm font-semibold text-white">
              {detail ? (detail.ims_reference ?? 'Suspect Profile') : 'Suspect Profile'}
            </span>
            {detail?.clearance_level && (
              <span className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded', CLASSIFICATION_BADGE[detail.clearance_level] ?? 'text-slate-400 bg-slate-800')}>
                {detail.clearance_level.replace('_', ' ')}
              </span>
            )}
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white transition">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loadState === 'loading' && (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
            </div>
          )}

          {loadState === 'error' && (
            <div className="flex flex-col items-center gap-3 py-16 text-slate-400">
              <AlertTriangle className="h-8 w-8 text-red-400" />
              <p className="text-sm">Failed to load suspect profile.</p>
            </div>
          )}

          {loadState === 'clearance' && (
            <div className="flex flex-col items-center gap-3 py-16 text-slate-400">
              <Lock className="h-8 w-8 text-red-400" />
              <p className="text-sm font-semibold text-red-300">Access Denied — Clearance Level</p>
              <p className="text-xs text-slate-500 text-center max-w-sm">
                {denyMessage || 'Your clearance level is not sufficient to view this record.'}
              </p>
              <p className="text-[12px] text-slate-600">This access attempt has been recorded in the audit log.</p>
            </div>
          )}

          {loadState === 'justify' && (
            <div className="flex flex-col items-center gap-4 py-10">
              <Lock className="h-8 w-8 text-red-400" />
              <p className="text-sm text-slate-300 font-semibold">TOP SECRET record — justification required</p>
              <p className="text-xs text-slate-500 text-center max-w-sm">
                Access to this record is restricted. Provide a written justification
                (minimum 10 characters). Your access will be permanently recorded in the audit log.
              </p>
              <textarea
                value={justification}
                onChange={e => setJustification(e.target.value)}
                rows={3}
                placeholder="Reason for accessing this record…"
                className="w-full max-w-sm rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-red-500 focus:outline-none"
              />
              <button
                onClick={() => load(justification)}
                disabled={justification.trim().length < 10}
                className="rounded-lg bg-red-700 px-4 py-2 text-xs font-bold text-white hover:bg-red-600 transition disabled:opacity-40"
              >
                Request Access
              </button>
            </div>
          )}

          {loadState === 'ready' && detail && (
            <>
              {/* Identity */}
              <div className="flex items-start gap-4">
                {/* The photograph, falling back to the placeholder mark when the
                    person has no image or the role cannot read media. Square with
                    a soft radius rather than a circle: this stands in for a
                    custody photograph, and a circular crop cuts the top of the
                    head off every portrait. */}
                {photo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the path is
                  // either a locally served file or a signed URL that expires in five
                  // minutes; next/image would cache and then serve a dead URL.
                  <img
                    src={photo}
                    alt={`Photograph of ${detail.full_name}`}
                    className="h-20 w-20 rounded-xl object-cover border border-slate-700 bg-slate-800 shrink-0"
                    onError={() => setPhoto(null)}
                  />
                ) : (
                  <div className="h-20 w-20 rounded-xl bg-violet-950 border border-violet-900/50 flex items-center justify-center shrink-0">
                    <User className="h-8 w-8 text-violet-400" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg font-bold text-white leading-snug">{detail.full_name}</h2>
                  {!!detail.aliases?.length && (
                    <p className="text-xs text-slate-500 italic mt-0.5">
                      alias: {detail.aliases.join(', ')}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Tooltip content={describe(SUSPECT_STATUS, detail.status)}>
                      <span className={clsx('text-[12px] font-bold uppercase px-2 py-0.5 rounded cursor-help', STATUS_BADGE[detail.status] ?? 'text-slate-400 bg-slate-800')}>
                        {detail.status.replace(/_/g, ' ')}
                      </span>
                    </Tooltip>
                    {detail.owning_institution && (
                      <span className="flex items-center gap-1 text-[12px] font-medium text-slate-400 bg-slate-800 px-2 py-0.5 rounded">
                        <Building2 className="h-3 w-3" />
                        {detail.owning_institution}
                      </span>
                    )}
                    {detail.interpol_notice && (
                      <span className="text-[12px] font-bold uppercase px-2 py-0.5 rounded bg-orange-950 text-orange-400 border border-orange-900/40">
                        INTERPOL {detail.interpol_notice}
                      </span>
                    )}
                    {detail.threat_level != null && (
                      <Tooltip content={describe(THREAT_LEVEL, detail.threat_level)}>
                        <span className="flex items-center gap-1 cursor-help">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <span key={i} className={clsx('h-1.5 w-1.5 rounded-full inline-block',
                              i < (detail.threat_level ?? 0) ? 'bg-red-500' : 'bg-slate-700')} />
                          ))}
                          <span className="text-[12px] text-slate-500 ml-1">threat {detail.threat_level}/5</span>
                        </span>
                      </Tooltip>
                    )}
                  </div>
                </div>
              </div>

              {/* Personal details */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Field label="Date of Birth" value={detail.date_of_birth ? `${format(new Date(detail.date_of_birth), 'dd MMM yyyy')}${age != null ? ` (${age} yrs)` : ''}` : null} />
                <Field label="Gender" value={detail.gender} />
                <Field label="Nationality" value={detail.nationality} />
                <Field label="Height" value={detail.height_cm ? `${detail.height_cm} cm` : null} />
                <Field label="Weight" value={detail.weight_kg ? `${detail.weight_kg} kg` : null} />
                <Field label="Eye Color" value={detail.eye_color} />
                {/* Masked by design — the full National ID is never stored in a
                    readable form, only as a one-way hash used for matching. */}
                <Field label="National ID" value={detail.national_id_masked} />
                <Field label="Passport" value={detail.passport_number} />
                <Field label="Interpol File" value={detail.interpol_file_no} />
                <Field label="In System Since" value={detail.created_at ? formatDistanceToNow(new Date(detail.created_at), { addSuffix: true }) : null} />
              </div>

              {/* Civil profile held by the national register itself. Distinct from
                  the village-leader record below: this is the register's own view
                  of the person, that one is what a community reported. */}
              {profile && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-violet-400" />
                    Civil Profile — National Register
                    {/* A generated record must say so on the screen an officer acts
                        from, not only in the column that stores it. */}
                    {profile.data_source && profile.data_source !== 'SOURCE' && (
                      <span className="ml-1 rounded bg-amber-950 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-400 border border-amber-900/40">
                        {profile.data_source === 'MIXED' ? 'Partly test data' : 'Test data'}
                      </span>
                    )}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <Field label="Telephone" value={profile.telephone} />
                    <Field label="Alt. Contact" value={profile.alternative_contact} />
                    <Field label="Email" value={profile.email} />
                    <Field label="Father's Name" value={profile.father_name} />
                    <Field label="Mother's Name" value={profile.mother_name} />
                    <Field label="Spouse" value={profile.spouse_name} />
                    <Field label="Marital Status" value={profile.marital_status} />
                    <Field label="Children" value={profile.number_of_children} />
                    <Field label="Profession" value={profile.profession} />
                    <Field label="Education" value={profile.education_level} />
                    <Field label="Health" value={profile.health_status} />
                    <Field label="Party Status" value={profile.party_status} />
                    <Field label="Properties" value={profile.properties} />
                  </div>
                  <div className="mt-3 space-y-2">
                    {([['Place of Birth', 'birth'], ['Residence', 'residence'], ['Domicile', 'domicile']] as const)
                      .map(([label, key]) => {
                        const value = addressOf(profile, key)
                        return value ? (
                          <div key={key} className="bg-slate-800/60 rounded-lg p-3">
                            <p className="text-[12px] text-slate-500 uppercase tracking-wider flex items-center gap-1">
                              <MapPin className="h-3 w-3" />{label}
                            </p>
                            <p className="text-xs text-slate-200 mt-0.5">{value}</p>
                          </div>
                        ) : null
                      })}
                  </div>
                </div>
              )}

              {/* Community civil profile (village leader reporting format) */}
              {communityProfile && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Megaphone className="h-3.5 w-3.5 text-orange-400" />
                    Community Profile — Village Leader Record
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <Field label="Party Status" value={communityProfile.party_status} />
                    <Field label="Father's Name" value={communityProfile.father_name} />
                    <Field label="Mother's Name" value={communityProfile.mother_name} />
                    <Field label="Place of Birth" value={communityProfile.place_of_birth} />
                    <Field label="Residential Address" value={communityProfile.residential_address} />
                    <Field label="Domicile Address" value={communityProfile.domicile_address} />
                    <Field label="Telephone" value={communityProfile.telephone} />
                    <Field label="Email" value={communityProfile.email} />
                    <Field label="ID / Passport" value={communityProfile.national_id_or_passport} />
                    <Field label="Marital Status" value={communityProfile.marital_status} />
                    <Field label="Profession" value={communityProfile.profession} />
                    <Field label="Health Status" value={communityProfile.health_status} />
                    <Field label="Education Level" value={communityProfile.education_level} />
                    <Field label="Children" value={communityProfile.number_of_children} />
                    <Field label="Alt. Contact" value={communityProfile.alternative_contact} />
                  </div>
                  {communityProfile.properties && (
                    <div className="mt-2 bg-slate-800/60 rounded-lg p-3">
                      <p className="text-[12px] text-slate-500 uppercase tracking-wider">Properties</p>
                      <p className="text-xs text-slate-200 mt-0.5">{communityProfile.properties}</p>
                    </div>
                  )}
                </div>
              )}

              {detail.distinguishing_marks && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Distinguishing Marks</p>
                  <p className="text-sm text-slate-300 bg-slate-800/40 rounded-lg p-3">{detail.distinguishing_marks}</p>
                </div>
              )}

              {detail.physical_description && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Physical Description</p>
                  <p className="text-sm text-slate-300 bg-slate-800/40 rounded-lg p-3">{detail.physical_description}</p>
                </div>
              )}

              {detail.notes && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Intelligence Notes</p>
                  <p className="text-sm text-slate-300 leading-relaxed bg-slate-800/40 rounded-lg p-3">{detail.notes}</p>
                </div>
              )}

              {detail.known_associates && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Known Associates</p>
                  <p className="text-sm text-slate-300 bg-slate-800/40 rounded-lg p-3">{detail.known_associates}</p>
                </div>
              )}

              {/* Active warrants */}
              {activeWarrants.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-amber-400" />
                    Active Warrants ({activeWarrants.length})
                  </p>
                  <div className="space-y-2">
                    {activeWarrants.map(w => (
                      <div key={w.id} className="flex items-center justify-between bg-amber-950/20 border border-amber-900/30 rounded-lg px-4 py-2.5">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-200 truncate">{w.charges ?? 'Charges pending'}</p>
                          <p className="text-[12px] text-slate-500">
                            {w.warrant_type ?? 'ARREST'} · issued {w.issued_at ? formatDistanceToNow(new Date(w.issued_at), { addSuffix: true }) : '—'}
                          </p>
                        </div>
                        <span className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0',
                          w.priority === 'CRITICAL' ? 'bg-red-950 text-red-400' : 'bg-amber-950 text-amber-400')}>
                          {w.priority ?? 'HIGH'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Service record — an officer who deserted (mandate 2a-2e). Placed
                  above custody history because "this person was one of ours, and
                  left with a weapon" changes how everything below it reads. */}
              {desertions.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <UserX className="h-3.5 w-3.5 text-red-400" />
                    Service Record — Desertion ({desertions.length})
                  </p>
                  <div className="space-y-2">
                    {desertions.map(d => (
                      <div key={d.id}
                        className={clsx('rounded-lg border p-3',
                          d.status === 'DESERTED'
                            ? 'border-red-900/60 bg-red-950/20'
                            : 'border-slate-700/60 bg-slate-800/40')}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm text-slate-100">
                              {d.institution}
                              {d.service_rank ? ` · ${d.service_rank}` : ''}
                              {d.unit ? ` · ${d.unit}` : ''}
                            </p>
                            <p className="text-[13px] text-slate-500 mt-0.5">
                              Declared {d.declared_deserted_at}
                              {typeof d.days_outstanding === 'number'
                                ? ` · ${d.days_outstanding} days outstanding` : ''}
                              {d.service_number ? ` · ${d.service_number}` : ''}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span className="rounded px-2 py-0.5 text-[12px] font-semibold bg-slate-800 text-slate-300">
                              {d.status}
                            </span>
                            {d.weapon_taken && (
                              <span className="rounded px-2 py-0.5 text-[12px] font-semibold bg-red-950 text-red-400">
                                ARMED
                              </span>
                            )}
                          </div>
                        </div>
                        {d.weapon_taken && d.weapon_description && (
                          <p className="text-[13px] text-red-300/80 mt-2">
                            Weapon outstanding: {d.weapon_description}
                          </p>
                        )}
                        {d.resolution_notes && (
                          <p className="text-[13px] text-slate-400 mt-2">{d.resolution_notes}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Movement timeline. Ordered newest-first by the server; the most
                  recent journey is the one that answers "where is this person
                  now, and where were they going". */}
              {transits.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Route className="h-3.5 w-3.5 text-blue-400" />
                    Movement Timeline ({transits.length})
                  </p>
                  <div className="space-y-2">
                    {transits.map(t => (
                      <div key={t.id}
                        className={clsx('rounded-lg border p-3',
                          t.adverse_record_found
                            ? 'border-red-900/60 bg-red-950/20'
                            : 'border-slate-700/60 bg-slate-800/40')}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm text-slate-100">
                              {t.origin_district ?? '?'} → {t.destination_district ?? '?'}
                            </p>
                            <p className="text-[13px] text-slate-500 mt-0.5">
                              {t.departure_at
                                ? format(new Date(t.departure_at), 'dd MMM yyyy HH:mm') : '—'}
                              {t.mode_of_travel ? ` · ${t.mode_of_travel}` : ''}
                              {t.vehicle_plate ? ` · ${t.vehicle_plate}` : ''}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span className="rounded px-2 py-0.5 text-[12px] font-semibold bg-slate-800 text-slate-300">
                              {t.status}
                            </span>
                            {t.adverse_record_found && (
                              <span className="rounded px-2 py-0.5 text-[12px] font-semibold bg-red-950 text-red-400">
                                FLAGGED
                              </span>
                            )}
                          </div>
                        </div>
                        {t.purpose && (
                          <p className="text-[13px] text-slate-400 mt-2">{t.purpose}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Imprisonment history */}
              {!!detail.corrections_records?.length && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Shield className="h-3.5 w-3.5 text-purple-400" />
                    Imprisonment History ({detail.corrections_records.length})
                  </p>
                  <div className="space-y-2">
                    {[...detail.corrections_records]
                      .sort((a, b) => new Date(b.intake_date ?? 0).getTime() - new Date(a.intake_date ?? 0).getTime())
                      .map((r, i) => {
                        const released = r.actual_release_at ?? (r.custody_status === 'RELEASED' ? r.release_date : null)
                        const isCurrent = !released && ['PRE_TRIAL', 'SENTENCED'].includes(r.custody_status ?? '')
                        return (
                          <div key={r.id ?? i} className={clsx(
                            'rounded-lg px-4 py-2.5 border',
                            isCurrent
                              ? 'bg-purple-950/20 border-purple-900/40'
                              : 'bg-slate-800/40 border-slate-800'
                          )}>
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-slate-200">
                                {r.facility_name}
                                {r.cell_block && <span className="text-slate-500 font-normal"> · {r.cell_block}</span>}
                              </p>
                              <span className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0',
                                isCurrent ? 'bg-purple-950 text-purple-400' :
                                released ? 'bg-green-950 text-green-400' : 'bg-slate-800 text-slate-400')}>
                                {isCurrent ? `IN CUSTODY · ${String(r.custody_status).replace('_', ' ')}` : String(r.custody_status ?? '—').replace('_', ' ')}
                              </span>
                            </div>
                            <p className="text-[13px] text-slate-400 mt-1">
                              {r.intake_date ? format(new Date(r.intake_date), 'dd MMM yyyy') : '—'}
                              {' → '}
                              {released ? format(new Date(released), 'dd MMM yyyy') : 'present'}
                              {r.sentence_years != null && ` · ${r.sentence_years}-year sentence`}
                            </p>
                            {r.offense_description && (
                              <p className="text-[13px] text-slate-500 mt-0.5">{r.offense_description}</p>
                            )}
                            {r.court_name && (
                              <p className="text-[12px] text-slate-600 mt-0.5">{r.court_name}</p>
                            )}
                          </div>
                        )
                      })}
                  </div>
                </div>
              )}

              {/* Community insecurity reports (all institutions see these) */}
              {communityReports.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Megaphone className="h-3.5 w-3.5 text-orange-400" />
                    Community Reports ({communityReports.length})
                  </p>
                  <div className="space-y-2">
                    {communityReports.map(r => (
                      <div key={r.id} className="rounded-lg px-4 py-2.5 border bg-orange-950/10 border-orange-900/30">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-200">
                            {String(r.insecurity_type ?? 'REPORT').replace(/_/g, ' ')}
                          </p>
                          <span className="text-[12px] text-slate-500 shrink-0">
                            {r.reported_at ? format(new Date(r.reported_at), 'dd MMM yyyy HH:mm') : '—'}
                          </span>
                        </div>
                        {r.description && (
                          <p className="text-[13px] text-slate-400 mt-1 leading-relaxed">{r.description}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1.5">
                          {r.reporter && (
                            <p className="text-[12px] text-slate-500">
                              Reported by {r.reporter.full_name} ({r.reporter.badge_number}) · Village Leader
                            </p>
                          )}
                          {r.location_description && (
                            <p className="text-[12px] text-slate-500 flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {r.location_description}
                            </p>
                          )}
                          {!!r.file_urls?.length && (
                            <p className="text-[12px] text-slate-500">{r.file_urls.length} exhibit(s)</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Linked cases */}
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Briefcase className="h-3.5 w-3.5 text-teal-400" />
                  Linked Cases ({detail.linked_cases?.length ?? 0})
                </p>
                {!detail.linked_cases?.length ? (
                  <p className="text-xs text-slate-600 bg-slate-800/30 rounded-lg px-3 py-4 text-center">
                    No cases linked to this suspect.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {detail.linked_cases.map(c => (
                      <button
                        key={c.id}
                        onClick={() => onOpenCase?.(c.id)}
                        disabled={!onOpenCase}
                        className={clsx(
                          'w-full flex items-center justify-between bg-slate-800/50 rounded-lg px-4 py-2.5 text-left',
                          onOpenCase && 'hover:bg-slate-800 transition cursor-pointer'
                        )}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-200 truncate">{c.title}</p>
                          <p className="text-[12px] text-slate-500 font-mono">{c.case_reference} · {c.lead_institution}{c.role ? ` · ${c.role}` : ''}</p>
                        </div>
                        <span title={describe(CASE_STATUS, c.status) ?? undefined}
                              className={clsx('text-[12px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0', CASE_STATUS_BADGE[c.status] ?? 'text-slate-400 bg-slate-800')}>
                          {c.status.replace(/_/g, ' ')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
