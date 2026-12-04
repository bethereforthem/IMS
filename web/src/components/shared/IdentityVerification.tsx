'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ScanLine, BookUser, Keyboard, ScanFace, UserSearch, Phone,
  Loader2, Info, Check, X, AlertTriangle,
} from 'lucide-react'
import clsx from 'clsx'
import { runOcr } from '@/lib/documentOcr'
import {
  detectCapability, unavailableReason, UNKNOWN_CAPABILITY,
  type DeviceCapability, type VerificationMethod,
} from '@/lib/identity/capability'
import {
  verifyIdentity, confirmIdentity, serverCapabilities, scanDocument,
  offeredMethods, METHOD_LABELS, apiErrorMessage,
  type ServerCapabilities, type VerificationResponse, type FaceCandidate,
} from '@/lib/identity/verify'

/**
 * The five verification methods, on one control.
 *
 * Mandate: "scan his ID or passport, or verify his ID manually, scan face, or
 * search by name or telephone… Scanning face and ID/passport is only applicable
 * on the mobile app; the desktop app requires peripherals."
 *
 * That last clause is implemented as capability, not as platform. A desktop with
 * a webcam gets the camera methods; a phone without a usable one does not. What
 * never varies is that **typing the National ID is always offered** — it is the
 * universal fallback and every other method degrades to it.
 *
 * Two rules this component exists to hold:
 *
 * 1. **No dead buttons.** A method this device cannot perform is not rendered
 *    disabled with no explanation. It is absent, and the panel says once, in
 *    words, why the camera methods are missing and what to use instead.
 * 2. **A face match is never an identification.** Candidates are rendered as a
 *    question — "is this the person in front of you?" — with an explicit
 *    confirm. Nothing downstream sees a subject until an officer has said yes.
 */

const METHOD_ICONS: Record<VerificationMethod, typeof ScanLine> = {
  ID_SCAN: ScanLine,
  PASSPORT_SCAN: BookUser,
  MANUAL_ID: Keyboard,
  FACE_SCAN: ScanFace,
  NAME_SEARCH: UserSearch,
  PHONE_SEARCH: Phone,
}

export interface IdentityVerificationProps {
  /**
   * Called when the subject is established — a deterministic resolution, or a
   * face candidate an officer has explicitly confirmed. Never called from a
   * score alone.
   */
  onResolved?: (subjectId: string, response: VerificationResponse) => void
  /**
   * Hands the identifier back rather than the subject, for callers that want to
   * run their own lookup with it — this is how the P10 clearance check consumes
   * the scanner without the identity endpoint answering its question for it.
   */
  onIdentifier?: (method: 'national_id' | 'passport' | 'full_name' | 'phone', value: string) => void
  className?: string
  compact?: boolean
}

export function IdentityVerification({
  onResolved, onIdentifier, className, compact,
}: IdentityVerificationProps) {
  const [cap, setCap] = useState<DeviceCapability>(UNKNOWN_CAPABILITY)
  const [server, setServer] = useState<ServerCapabilities | null>(null)
  const [method, setMethod] = useState<VerificationMethod>('MANUAL_ID')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<VerificationResponse | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    void detectCapability().then(c => { if (!cancelled) setCap(c) })
    void serverCapabilities()
      .then(s => { if (!cancelled) setServer(s) })
      // A capabilities call that fails must not take the panel down with it: the
      // manual method needs nothing from the server to be offered.
      .catch(() => { if (!cancelled) setServer(null) })
    return () => { cancelled = true }
  }, [])

  const methods = offeredMethods(cap, server)
  const cameraHidden = cap.resolved
    && !methods.includes('ID_SCAN')
    && unavailableReason('ID_SCAN', cap)

  // Keep the selected method one that is actually on offer. Without this a
  // desktop lands on FACE_SCAN from a remembered state and shows nothing.
  useEffect(() => {
    if (methods.length && !methods.includes(method)) setMethod('MANUAL_ID')
  }, [methods, method])

  const reset = () => { setValue(''); setResult(null); setError(null); setStage('') }

  const run = useCallback(async (fn: () => Promise<VerificationResponse>) => {
    setBusy(true); setError(null); setResult(null)
    try {
      const res = await fn()
      setResult(res)
      // A deterministic resolution is the subject. A face result is not, however
      // high it scored — it waits for confirm().
      if (res.outcome === 'RESOLVED' && res.subject) {
        onResolved?.(res.subject.id, res)
      }
    } catch (e) {
      setError(apiErrorMessage(e, 'Verification could not be completed.'))
    } finally {
      setBusy(false); setStage('')
    }
  }, [onResolved])

  async function submit() {
    const v = value.trim()
    if (!v) return
    switch (method) {
      case 'MANUAL_ID':
      case 'ID_SCAN':
        onIdentifier?.('national_id', v)
        return run(() => verifyIdentity({ method: 'MANUAL_ID', national_id: v }))
      case 'PASSPORT_SCAN':
        onIdentifier?.('passport', v)
        return run(() => verifyIdentity({ method: 'PASSPORT_SCAN', passport: v }))
      case 'NAME_SEARCH':
        onIdentifier?.('full_name', v)
        return run(() => verifyIdentity({ method: 'NAME_SEARCH', full_name: v }))
      case 'PHONE_SEARCH':
        onIdentifier?.('phone', v)
        return run(() => verifyIdentity({ method: 'PHONE_SEARCH', phone: v }))
      case 'FACE_SCAN':
        setError('Take a photograph to scan a face.')
        return
    }
  }

  /**
   * OCR a captured document, then verify by what it yielded.
   *
   * `scanDocument` hashes and strips before returning, so the plaintext National
   * ID exists only inside Tesseract's output and the sanitiser. It never reaches
   * component state, which is what would otherwise put it in a React DevTools
   * tree and in every error boundary that serialises props.
   */
  async function onCaptured(file: File) {
    setBusy(true); setError(null); setResult(null)
    try {
      setStage('Reading the document…')
      const ocr = await runOcr(file, pct => setStage(`Reading the document… ${pct}%`))
      const doc = await scanDocument(
        ocr.text, ocr.confidence, method === 'PASSPORT_SCAN' ? 'PASSPORT' : 'NATIONAL_ID')

      if (method === 'PASSPORT_SCAN') {
        if (!doc.doc_number) {
          setError('No passport number could be read. Type the number instead.')
          return
        }
        setValue(doc.doc_number)
        onIdentifier?.('passport', doc.doc_number)
        await run(() => verifyIdentity({ method: 'PASSPORT_SCAN', passport: doc.doc_number! }))
        return
      }

      if (!doc.national_id_hash) {
        // Either nothing readable, or no SubtleCrypto to hash it with. Both end
        // at the same place, and it is the method that always works.
        setError('No National ID could be read from that image. Type the number instead.')
        setMethod('MANUAL_ID')
        return
      }
      setValue(doc.doc_number ?? '')
      await run(() => verifyIdentity({
        method: 'ID_SCAN', national_id_hash: doc.national_id_hash!,
      }))
    } catch (e) {
      setError(apiErrorMessage(e, 'The document could not be read.'))
    } finally {
      setBusy(false); setStage('')
    }
  }

  async function confirm(candidate: FaceCandidate) {
    if (!result?.verification_id) return
    setBusy(true); setError(null)
    try {
      await confirmIdentity(result.verification_id, candidate.suspect_id)
      const confirmed: VerificationResponse = {
        ...result,
        outcome: 'RESOLVED',
        identified: true,
        requires_human_confirmation: false,
        candidates: result.candidates.map(c => ({
          ...c, confirmed: c.suspect_id === candidate.suspect_id,
        })),
      }
      setResult(confirmed)
      onResolved?.(candidate.suspect_id, confirmed)
    } catch (e) {
      setError(apiErrorMessage(e, 'The confirmation could not be recorded.'))
    } finally {
      setBusy(false)
    }
  }

  const isCamera = method === 'ID_SCAN' || method === 'PASSPORT_SCAN' || method === 'FACE_SCAN'

  return (
    <div className={clsx('rounded-xl border border-line bg-surface-raised p-3', className)}>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {methods.map(m => {
          const Icon = METHOD_ICONS[m]
          return (
            <button
              key={m}
              type="button"
              onClick={() => { setMethod(m); reset() }}
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors',
                m === method
                  ? 'bg-brand-500 text-white'
                  : 'bg-surface text-fg-muted hover:bg-surface-hover hover:text-fg',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {METHOD_LABELS[m]}
            </button>
          )
        })}
      </div>

      {/*
        Said once, in words, instead of three greyed-out buttons. An officer who
        cannot scan needs to know what to do next, not which controls are broken.
      */}
      {cameraHidden && (
        <p className="mb-2 flex items-start gap-1.5 text-[13px] text-fg-faint">
          <Info className="mt-px h-3 w-3 shrink-0" />
          {cameraHidden}
        </p>
      )}

      {isCamera ? (
        <div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0]
              if (f) void onCaptured(f)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => cameraRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 py-3 text-sm font-bold text-white transition hover:bg-brand-600 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
            {method === 'FACE_SCAN' ? 'Capture face' : 'Capture document'}
          </button>
          {method === 'FACE_SCAN' && (
            <p className="mt-2 text-[13px] text-fg-faint">
              Face matching proposes people for you to confirm. It never identifies
              anyone on its own
              {server?.face_match_threshold != null
                && ` — matches below ${server.face_match_threshold} similarity are not shown`}.
            </p>
          )}
        </div>
      ) : (
        <form
          onSubmit={e => { e.preventDefault(); void submit() }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <input
            value={value}
            onChange={e => setValue(e.target.value)}
            placeholder={placeholderFor(method)}
            inputMode={method === 'MANUAL_ID' || method === 'PHONE_SEARCH' ? 'numeric' : 'text'}
            autoComplete="off"
            spellCheck={false}
            aria-label={METHOD_LABELS[method]}
            className="min-w-0 flex-1 rounded-lg border border-line-strong bg-page px-3 py-2.5 text-sm text-fg placeholder:text-fg-faint focus:border-brand-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !value.trim()}
            className="rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-brand-600 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Verify'}
          </button>
        </form>
      )}

      {stage && <p className="mt-2 text-[13px] text-fg-muted">{stage}</p>}

      {error && (
        <p className="mt-2 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}

      {result && !compact && <Outcome result={result} onConfirm={confirm} busy={busy} />}
    </div>
  )
}

// ---------------------------------------------------------------------------

function Outcome({
  result, onConfirm, busy,
}: {
  result: VerificationResponse
  onConfirm: (c: FaceCandidate) => void
  busy: boolean
}) {
  if (result.outcome === 'NO_MATCH') {
    return (
      <p className="mt-3 rounded-lg border border-line bg-page px-3 py-2 text-xs text-fg-muted">
        No registry record matches.
        {result.corpus_available === false
          && ' No photographs have been enrolled, so a face scan cannot match anyone yet.'}
      </p>
    )
  }

  if (result.subject && result.outcome === 'RESOLVED') {
    return (
      <div className="mt-3 rounded-lg border border-green-500/40 bg-green-950/20 px-3 py-2">
        <p className="text-sm font-bold text-fg">{result.subject.full_name ?? 'Unnamed record'}</p>
        <p className="text-[13px] text-fg-muted">
          {[result.subject.ims_reference, result.subject.nationality, result.subject.national_id]
            .filter(Boolean).join(' · ')}
        </p>
        {result.identified && result.candidates.some(c => c.confirmed) && (
          <p className="mt-1 text-[13px] text-green-400">
            Confirmed by you. The confirmation is what the system records — not the
            similarity score.
          </p>
        )}
      </div>
    )
  }

  if (result.withheld) {
    return (
      <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-400">
        A record matches, but it is classified above your clearance. Escalate rather
        than concluding anything from this.
      </p>
    )
  }

  if (result.outcome === 'AMBIGUOUS') {
    return (
      <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-400">
        <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
        {result.match_count} records match this identifier. Confirm identity another
        way before acting.
      </p>
    )
  }

  // Candidates. Rendered as a question, never as an answer.
  return (
    <div className="mt-3">
      <p className="mb-2 text-xs font-semibold text-amber-400">
        Possible matches — is one of these the person in front of you?
      </p>
      <ul className="space-y-1.5">
        {result.candidates.map(c => (
          <li
            key={c.suspect_id}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-page px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-fg">
                {c.full_name ?? c.ims_reference ?? 'Unnamed record'}
              </p>
              <p className="text-[13px] text-fg-muted">
                {[c.ims_reference, c.status].filter(Boolean).join(' · ')}
                {' · '}similarity {c.similarity.toFixed(3)}
              </p>
            </div>
            {c.confirmed ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-green-400">
                <Check className="h-3.5 w-3.5" /> Confirmed
              </span>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => onConfirm(c)}
                className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-brand-600 disabled:opacity-40"
              >
                This is them
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 flex items-start gap-1.5 text-[13px] text-fg-faint">
        <X className="mt-px h-3 w-3 shrink-0" />
        None of these? The scan has matched nobody. Use the National ID number.
      </p>
    </div>
  )
}

function placeholderFor(method: VerificationMethod): string {
  switch (method) {
    case 'MANUAL_ID':
    case 'ID_SCAN':
      return 'National ID number'
    case 'PASSPORT_SCAN':
      return 'Passport number, as printed'
    case 'NAME_SEARCH':
      return 'Exact full name'
    case 'PHONE_SEARCH':
      return '0788 123 456'
    default:
      return ''
  }
}
