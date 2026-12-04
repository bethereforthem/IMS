'use client'

/**
 * How the system establishes who a person is — one entry point, five methods.
 *
 * Mandate verification clause: "scan his ID or passport, or verify his ID
 * manually, scan face, or search by name or telephone".
 *
 * Every caller in the web app goes through {@link verifyIdentity}. That is the
 * point of the module: the five methods differ in how they obtain an identifier
 * and are identical in everything that follows, so the parts that must not vary
 * — hashing before transmission, one identifier per call, exact matching, an
 * advisory-only face result — live here once instead of in each screen.
 *
 * The server chooses nothing about presentation and this module chooses nothing
 * about authorisation. `POST /api/v1/identity/verify` decides what a caller may
 * be told; this decides only which methods to offer on this device.
 */

import { api, apiErrorMessage } from '@/lib/api'
import { extractDocumentData, type DocType, type ExtractedDocument } from '@/lib/documentOcr'
import {
  hashNationalId, type DeviceCapability, type VerificationMethod,
} from './capability'

// ─── Types ────────────────────────────────────────────────────────────────────

export type VerificationOutcome =
  | 'RESOLVED'    // exactly one person, deterministically
  | 'NO_MATCH'    // nobody
  | 'CANDIDATES'  // faces proposed for a human to confirm — NOT an identification
  | 'AMBIGUOUS'   // more than one person matched an identifier that should name one
  | 'REFUSED'

export interface VerifiedSubject {
  id: string
  ims_reference: string | null
  full_name: string | null
  date_of_birth: string | null
  gender: string | null
  nationality: string | null
  passport_number: string | null
  /** Always masked. The register holds only a digest. */
  national_id: string | null
}

export interface FaceCandidate {
  suspect_id: string
  media_id: string | null
  ims_reference: string | null
  full_name: string | null
  status: string | null
  threat_level: number | null
  similarity: number
  confirmed: boolean
}

export interface VerificationResponse {
  method: VerificationMethod
  outcome: VerificationOutcome
  found: boolean
  verification_id: string | null
  match_count: number
  /**
   * False for every face result, whatever the score. A client that renders a
   * single high-scoring candidate as "identified" is the failure this field
   * exists to make awkward to write.
   */
  identified: boolean
  requires_human_confirmation: boolean
  candidates: FaceCandidate[]
  candidate_count?: number
  corpus_size?: number
  corpus_available?: boolean
  threshold?: number
  model?: string
  nida_checked?: boolean
  nida_match?: boolean | null
  subject: VerifiedSubject | null
  /** Somebody matched, but their file is classified above the caller. */
  withheld?: boolean
}

export interface ServerCapabilities {
  methods: VerificationMethod[]
  face_match: { available: boolean; corpus_size: number; reason: string | null }
  face_match_threshold: number
  face_model: string
  face_embedding_dimension: number
  face_match_max_candidates: number
  nida_live: boolean
  verification_log_generalised: boolean
}

/** Exactly one of these per call. The server refuses more than one. */
export type IdentityInput =
  | { method: 'ID_SCAN'; national_id?: string; national_id_hash?: string }
  | { method: 'MANUAL_ID'; national_id: string }
  | { method: 'PASSPORT_SCAN'; passport: string }
  | { method: 'FACE_SCAN'; embedding: number[] }
  | { method: 'NAME_SEARCH'; full_name: string }
  | { method: 'PHONE_SEARCH'; phone: string }

// ─── The entry point ──────────────────────────────────────────────────────────

/**
 * Establish who this person is.
 *
 * A `national_id` on an `ID_SCAN` or `MANUAL_ID` is hashed here, on this device,
 * before the request is built — so the digits never cross the network at all.
 * If SubtleCrypto is unavailable (a build served over plain HTTP), the digits go
 * over TLS and the server hashes them before anything is stored; that path is
 * taken deliberately and reported in the result rather than happening silently.
 */
export async function verifyIdentity(
  input: IdentityInput,
  opts?: { deviceType?: 'DESKTOP' | 'MOBILE' | 'TABLET' },
): Promise<VerificationResponse & { hashed_on_device: boolean }> {
  const body: Record<string, unknown> = {
    method: input.method,
    device_type: opts?.deviceType ?? guessDeviceType(),
  }
  let hashedOnDevice = false

  switch (input.method) {
    case 'ID_SCAN':
    case 'MANUAL_ID': {
      const explicit = 'national_id_hash' in input ? input.national_id_hash : undefined
      if (explicit) {
        body.national_id_hash = explicit
        hashedOnDevice = true
        break
      }
      const raw = input.national_id ?? ''
      const digest = await hashNationalId(raw)
      if (digest) {
        body.national_id_hash = digest
        hashedOnDevice = true
      } else {
        body.national_id = raw
      }
      break
    }
    case 'PASSPORT_SCAN':
      body.passport = input.passport
      break
    case 'FACE_SCAN':
      body.embedding = input.embedding
      break
    case 'NAME_SEARCH':
      body.full_name = input.full_name
      break
    case 'PHONE_SEARCH':
      body.phone = input.phone
      break
  }

  const { data } = await api.post<VerificationResponse>('/identity/verify', body)
  return { ...data, candidates: data.candidates ?? [], hashed_on_device: hashedOnDevice }
}

/**
 * Record that an officer confirmed a proposed candidate.
 *
 * The separate call is the point. A face match suggests; a named officer looking
 * at the person decides; this is the decision, and it is what anything
 * downstream may act on.
 */
export async function confirmIdentity(verificationId: string, subjectId: string) {
  const { data } = await api.post<{
    confirmed: boolean
    verification_id: string
    subject_id: string
    confirmed_by: string
    logged: boolean
  }>('/identity/confirm', { verification_id: verificationId, subject_id: subjectId })
  return data
}

/** What this deployment can serve. Client-side device capability is `detectCapability`. */
export async function serverCapabilities(): Promise<ServerCapabilities> {
  const { data } = await api.get<ServerCapabilities>('/identity/capabilities')
  return data
}

/** Add one stored photograph to the face-match corpus. */
export async function enrolFace(params: {
  media_id: string
  embedding: number[]
  model?: string
  capture_source?: 'MOBILE_CAMERA' | 'UPLOAD' | 'EDGE_NODE'
}) {
  const { data } = await api.post<{
    enrolled: boolean; embedding_id: string; corpus_size: number
  }>('/identity/face-enrolment', params)
  return data
}

// ─── Document scanning ────────────────────────────────────────────────────────

/**
 * What a scanned document yields, with the National ID already reduced to a
 * digest.
 *
 * `national_id_hash` replaces the digits; `doc_number` carries the masked form
 * for display. There is no field on this type that holds the plaintext, and that
 * is the mechanism — a shape that cannot carry the number cannot leak it into a
 * log line, a piece of component state, a React DevTools tree or an error
 * message written six months from now.
 */
export interface ScannedDocument extends Omit<ExtractedDocument, 'doc_number' | 'raw_ocr_text'> {
  /** Masked for a national ID (`••••1234`); as printed for a passport. */
  doc_number: string | null
  /** Present only for a national ID, and only when hashing was possible here. */
  national_id_hash: string | null
  /**
   * Dropped entirely for a national ID.
   *
   * The dump is unstructured text containing the sixteen digits, usually more
   * than once and often mangled by OCR. No redaction of a field like that can be
   * trusted to have caught every copy, so it is not carried rather than cleaned.
   */
  raw_ocr_text: string | null
}

/**
 * Parse an OCR result and immediately reduce anything sensitive in it.
 *
 * Sanitising happens in the same function as extraction, not in the caller. A
 * two-step API where the caller is expected to remember to sanitise is one that
 * eventually gets called in one step.
 */
export async function scanDocument(
  ocrText: string,
  confidence: number,
  hintDocType?: DocType,
): Promise<ScannedDocument> {
  const extracted = extractDocumentData(ocrText, confidence, hintDocType)
  return sanitiseExtraction(extracted)
}

/** Exported for the harness and for callers that already hold an extraction. */
export async function sanitiseExtraction(doc: ExtractedDocument): Promise<ScannedDocument> {
  const isNationalId = doc.doc_type === 'NATIONAL_ID'
  const digits = (doc.doc_number ?? '').replace(/\D/g, '')

  if (!isNationalId) {
    return { ...doc, national_id_hash: null }
  }

  const hash = digits.length >= 8 ? await hashNationalId(digits) : null
  return {
    ...doc,
    doc_number: digits.length >= 8 ? maskId(digits) : doc.doc_number,
    national_id_hash: hash,
    raw_ocr_text: null,
  }
}

/** Matches the server's `maskId` and `PersonResolutionService.maskId`. */
export function maskId(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 4) return '••••'
  return '••••' + digits.slice(-4)
}

// ─── Presentation helpers ─────────────────────────────────────────────────────

export const METHOD_LABELS: Record<VerificationMethod, string> = {
  ID_SCAN: 'Scan ID card',
  PASSPORT_SCAN: 'Scan passport',
  MANUAL_ID: 'Type ID number',
  FACE_SCAN: 'Scan face',
  NAME_SEARCH: 'Search by name',
  PHONE_SEARCH: 'Search by phone',
}

/**
 * The methods worth offering here.
 *
 * Server capability and device capability are both consulted, and neither alone
 * is sufficient: a device with a camera still cannot face-match against an empty
 * corpus, and a populated corpus is no use on a laptop with no webcam.
 */
export function offeredMethods(
  cap: DeviceCapability,
  server: ServerCapabilities | null,
): VerificationMethod[] {
  const all: VerificationMethod[] = [
    'ID_SCAN', 'PASSPORT_SCAN', 'MANUAL_ID', 'FACE_SCAN', 'NAME_SEARCH', 'PHONE_SEARCH',
  ]
  return all.filter(m => {
    if (m === 'FACE_SCAN') {
      // Hidden rather than shown-and-failing when there is nothing to match
      // against. A button that always answers "no match" teaches an officer that
      // face scanning does not work, and they stop using it when it does.
      if (!server?.face_match?.available) return false
    }
    if (!cap.resolved) return m === 'MANUAL_ID' || m === 'NAME_SEARCH' || m === 'PHONE_SEARCH'
    return methodOnDevice(m, cap)
  })
}

function methodOnDevice(m: VerificationMethod, cap: DeviceCapability): boolean {
  if (m === 'ID_SCAN' || m === 'PASSPORT_SCAN' || m === 'FACE_SCAN') {
    return cap.camera && cap.secureContext
  }
  return true
}

function guessDeviceType(): 'DESKTOP' | 'MOBILE' | 'TABLET' {
  // Recorded on the verification row for later analysis of where checks happen.
  // NOT used for any capability decision — that is `detectCapability`, which asks
  // the platform instead of guessing from a string.
  if (typeof window === 'undefined') return 'DESKTOP'
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  if (!coarse) return 'DESKTOP'
  return Math.min(window.screen.width, window.screen.height) >= 600 ? 'TABLET' : 'MOBILE'
}

export { apiErrorMessage }
