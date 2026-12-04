'use client'

import { useCallback, useRef, useState } from 'react'
import {
  ShieldCheck, ShieldAlert, ShieldQuestion, Search, Loader2, EyeOff,
  MapPin, X, Users, AlertTriangle,
} from 'lucide-react'
import clsx from 'clsx'
import { clearanceApi, apiErrorMessage } from '@/lib/api'
import { IdentityVerification } from './IdentityVerification'
import type {
  ClearanceCheckResult, ClearanceMethod, ClearanceRecord, ClearanceVerdict,
} from '@/types'

/**
 * "Is this person clear?" — mandate clause 7, on every dashboard.
 *
 * The highest-frequency operation in the system, and the one an officer runs
 * standing in the sun holding a phone in one hand. Every design choice here
 * follows from that:
 *
 * - **The verdict is the biggest thing on the screen** and carries an icon and a
 *   word, not colour alone. A red/green pair is unreadable to roughly one man in
 *   twelve, and unreadable to everyone through a cracked screen at noon.
 * - **Three states, three meanings.** Green CLEAR — the register holds nothing.
 *   Red NOT CLEAR — the state wants this person. Amber PARTIAL — note and
 *   verify, not detain. Amber is not a soft red; a stop never degrades into it.
 * - **The withheld banner is not a footnote.** A caller shown two reasons out of
 *   five must not read the list as the whole picture, so the fact that something
 *   was withheld is stated as prominently as the reasons themselves.
 *
 * What is displayed is entirely the server's decision. This component renders
 * whichever tier came back and asks for nothing: there is no tier parameter on
 * the request, because a tier the client can ask for is a tier an attacker can
 * ask for.
 */

// ---------------------------------------------------------------------------
// Input methods
//
// Exact match only, every one of them. There is no partial-name mode and no
// "did you mean" — this endpoint answers yes/no about people to the lowest
// permission in the system, and a search box over it would be a registry
// enumeration oracle. The server refuses partial matches independently.
// ---------------------------------------------------------------------------

interface MethodSpec {
  key: ClearanceMethod
  label: string
  placeholder: string
  hint: string
  inputMode?: 'numeric' | 'tel' | 'text'
}

const METHODS: MethodSpec[] = [
  {
    key: 'national_id',
    label: 'National ID',
    placeholder: '1 1990 8 0012345 6 78',
    hint: 'The full number. It is hashed before it leaves this device’s request and is never stored in the clear.',
    inputMode: 'numeric',
  },
  {
    key: 'passport',
    label: 'Passport',
    placeholder: 'PC0123456',
    hint: 'Exactly as printed, including letters.',
  },
  {
    key: 'phone',
    label: 'Phone',
    placeholder: '0788 123 456',
    hint: 'Matched on the last nine digits, so any way of writing it works.',
    inputMode: 'tel',
  },
  {
    key: 'full_name',
    label: 'Full name',
    placeholder: 'Exact full name',
    hint: 'The complete name, exactly. Partial names match nothing — by design.',
  },
]

// ---------------------------------------------------------------------------
// Verdict presentation
// ---------------------------------------------------------------------------

const VERDICT = {
  CLEAR: {
    word: 'CLEAR',
    line: 'The register holds nothing against this person.',
    fill: 'bg-green-600',
    ring: 'border-green-500',
    Icon: ShieldCheck,
  },
  NOT_CLEAR: {
    word: 'NOT CLEAR',
    line: 'This person has a record. Do not release.',
    fill: 'bg-red-600',
    ring: 'border-red-500',
    Icon: ShieldAlert,
  },
  PARTIAL: {
    word: 'PARTIAL',
    line: 'Something is recorded, but it is not a reason to detain. Verify and report.',
    fill: 'bg-amber-500',
    ring: 'border-amber-500',
    Icon: ShieldQuestion,
  },
} as const satisfies Record<ClearanceVerdict, unknown>

/**
 * What to actually do, per registry status.
 *
 * A verdict without an instruction is a decision handed to whoever is least
 * equipped to make it. This is the guidance the village-leader screening panel
 * carried before P10 unified the surfaces; it applies just as well to a patrol
 * officer at a checkpoint, so it lives in the shared component rather than on
 * one page. "Do not confront" is the load-bearing line — the person who runs
 * this check is frequently unarmed and alone.
 */
const STATUS_ADVICE: Record<string, { label: string; advice: string }> = {
  WANTED: {
    label: 'WANTED',
    advice: 'Do NOT confront this person. RNP has been alerted and will respond.',
  },
  INTERPOL_FLAGGED: {
    label: 'INTERPOL FLAGGED',
    advice: 'Do NOT confront this person. RNP has been alerted and will respond.',
  },
  ARRESTED: {
    label: 'ARRESTED',
    advice: 'The record says this person should be in police custody. Verify carefully — security organs have been notified of this check.',
  },
  IN_CUSTODY: {
    label: 'IN CUSTODY',
    advice: 'The record says this person should be in custody. Verify carefully — security organs have been notified of this check.',
  },
  ACTIVE: {
    label: 'UNDER INVESTIGATION',
    advice: 'This person is known to security organs. Remain vigilant and report any suspicious behaviour.',
  },
  CONVICTED: {
    label: 'PAST CONVICTION',
    advice: 'This person has a past criminal record on file. Exercise appropriate vigilance.',
  },
  RELEASED: {
    label: 'PREVIOUSLY IMPRISONED',
    advice: 'This person served a sentence and was released. Exercise appropriate vigilance.',
  },
}

const KIND_LABELS: Record<string, string> = {
  REGISTRY_STATUS: 'Registry status',
  WARRANT: 'Active warrant',
  INTERPOL: 'INTERPOL notice',
  WATCHLIST: 'Watchlist',
  DESERTION: 'Desertion',
  CONVOCATION: 'Unanswered convocation',
  CUSTODY: 'Custody',
  TRANSIT: 'Recorded journey',
  COMMUNITY_THREAT: 'Community report',
}

const kindLabel = (kind: string) =>
  KIND_LABELS[kind] ?? kind.replace(/_/g, ' ').toLowerCase()

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

// ---------------------------------------------------------------------------

export interface ClearanceCheckProps {
  /**
   * Free-text note describing where the check happened — a checkpoint, a border
   * post, a village. Sent with the check and stored on the sighting a NOT CLEAR
   * result creates.
   */
  locationDescription?: string
  /** Rendered above the input, for dashboards that need to say why this is here. */
  intro?: string
  className?: string
  /**
   * P11's multi-modal verification, filled by default.
   *
   * The seam works the way P10 left it: verification resolves an image or a
   * document to an *identifier*, hands it back, and the clearance check that
   * follows is this one. The identity endpoint answers "who is this"; this
   * component answers "is this person clear". Keeping them separate is why a
   * face scan cannot become a criminal-record disclosure by itself.
   *
   * Pass `false` to suppress it, or a render function to substitute something
   * else. The default is `<IdentityVerification>`.
   */
  captureSlot?:
    | false
    | ((onResolved: (method: ClearanceMethod, value: string) => void) => React.ReactNode)
}

export function ClearanceCheck({
  locationDescription,
  intro,
  className,
  captureSlot,
}: ClearanceCheckProps) {
  const [method, setMethod] = useState<ClearanceMethod>('national_id')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ClearanceCheckResult | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const spec = METHODS.find(m => m.key === method) ?? METHODS[0]

  const run = useCallback(async (m: ClearanceMethod, v: string) => {
    const trimmed = v.trim()
    if (!trimmed) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      // Position is read per check rather than held: the officer moves between
      // checks, and a coordinate captured when the dashboard loaded would place
      // a sighting at the wrong checkpoint. Declining or failing is fine — the
      // check proceeds without coordinates, as useGeoAudit already allows.
      const coords = await currentPosition()
      const { data } = await clearanceApi.check(
        { [m]: trimmed },
        {
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          description: locationDescription,
        },
      )
      setResult(data)
    } catch (e) {
      setError(apiErrorMessage(e, 'The check could not be completed.'))
    } finally {
      setBusy(false)
    }
  }, [locationDescription])

  const reset = () => {
    setValue('')
    setResult(null)
    setError(null)
    inputRef.current?.focus()
  }

  /** Fill the input from a scanner and run the check straight away. */
  const fill = useCallback((m: ClearanceMethod, v: string) => {
    setMethod(m)
    setValue(v)
    void run(m, v)
  }, [run])

  return (
    <section
      className={clsx(
        'rounded-xl border border-line bg-surface p-4 shadow-card sm:p-5',
        className,
      )}
    >
      <header className="mb-3 flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-brand-500" />
        <h2 className="text-sm font-bold uppercase tracking-wider text-fg">
          Clearance check
        </h2>
      </header>

      {intro && <p className="mb-3 text-xs text-fg-muted">{intro}</p>}

      {/* Method picker. Large hit targets — this is used on a phone, gloved. */}
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Identify by">
        {METHODS.map(m => (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={m.key === method}
            onClick={() => { setMethod(m.key); setResult(null); setError(null) }}
            className={clsx(
              'rounded-lg px-3 py-2 text-xs font-semibold transition-colors',
              m.key === method
                ? 'bg-brand-500 text-white'
                : 'bg-surface-raised text-fg-muted hover:bg-surface-hover hover:text-fg',
            )}
          >
            {m.label}
          </button>
        ))}
      </div>

      <form
        onSubmit={e => { e.preventDefault(); void run(method, value) }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <input
          ref={inputRef}
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder={spec.placeholder}
          inputMode={spec.inputMode}
          autoComplete="off"
          spellCheck={false}
          aria-label={spec.label}
          className="min-w-0 flex-1 rounded-lg border border-line-strong bg-page px-3 py-3 text-base text-fg placeholder:text-fg-faint focus:border-brand-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="flex items-center justify-center gap-2 rounded-lg bg-brand-500 px-5 py-3 text-sm font-bold text-white transition hover:bg-brand-600 disabled:opacity-40"
        >
          {busy
            ? <Loader2 className="h-4 w-4 animate-spin" />
            : <Search className="h-4 w-4" />}
          Check
        </button>
      </form>

      <p className="mt-2 text-[13px] text-fg-faint">{spec.hint}</p>

      {captureSlot !== false && (
        <div className="mt-3">
          {typeof captureSlot === 'function'
            ? captureSlot(fill)
            : (
              // The scanner hands back an identifier and this component runs the
              // clearance check with it. It deliberately does not consume the
              // identity endpoint's answer: "who is this" and "what is held
              // against them" are different questions with different permissions.
              <IdentityVerification
                compact
                onIdentifier={(m, v) => fill(m as ClearanceMethod, v)}
              />
            )}
        </div>
      )}

      {error && (
        <p className="mt-3 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      {result && <Verdict result={result} onClear={reset} />}
    </section>
  )
}

// ---------------------------------------------------------------------------

function Verdict({ result, onClear }: { result: ClearanceCheckResult; onClear: () => void }) {
  const v = VERDICT[result.verdict] ?? VERDICT.PARTIAL
  const { Icon } = v
  const advice = result.subject_status ? STATUS_ADVICE[result.subject_status] : undefined

  return (
    <div className={clsx('mt-4 overflow-hidden rounded-xl border-2', v.ring)}>
      {/*
        The verdict panel. `on-accent` pins `text-white` back to real white over
        a solid accent fill, which the light theme otherwise re-points at a dark
        neutral. Icon plus word plus sentence, so the meaning survives without
        colour.
      */}
      <div className={clsx('on-accent flex items-center gap-4 px-4 py-5', v.fill)}>
        <Icon className="h-12 w-12 shrink-0 text-white" strokeWidth={2.5} />
        <div className="min-w-0">
          <p className="text-3xl font-black leading-none tracking-tight text-white sm:text-4xl">
            {v.word}
          </p>
          <p className="mt-1.5 text-sm font-medium text-white/90">{v.line}</p>
        </div>
        <button
          type="button"
          onClick={onClear}
          aria-label="Dismiss result"
          className="ml-auto shrink-0 self-start rounded p-1 text-white/70 transition hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-3 bg-surface-raised px-4 py-3">
        {/*
          What to do about it. Placed above the detail because the officer
          reading this on a phone in the sun will read one thing, and it should
          be the instruction rather than the evidence.
        */}
        {advice && (
          <div>
            <p className="text-sm font-bold text-fg">{advice.label}</p>
            <p className="mt-0.5 text-xs text-fg-body">{advice.advice}</p>
          </div>
        )}

        {/* Threat level and owner — with the status above, the RESULT_ONLY payload. */}
        {(result.threat_level != null || result.owning_institution) && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            {result.threat_level != null && (
              <span className="text-fg-body">
                Threat level{' '}
                <strong className="text-lg font-bold text-fg">{result.threat_level}</strong>
                {/* suspects.threat_level is CHECK (BETWEEN 1 AND 5) — the "/10"
                    in the patrol alert text is wrong, not this. */}
                <span className="text-fg-faint">/5</span>
              </span>
            )}
            {result.owning_institution && (
              <span className="text-fg-body">
                Record held by{' '}
                <strong className="font-bold text-fg">{result.owning_institution}</strong>
              </span>
            )}
          </div>
        )}

        {/*
          The deliberate existence-disclosure channel, made visible. A caller who
          cannot see why must still know that a reason exists, or they will read
          a short list — or an empty one — as the whole picture.
        */}
        {result.withheld && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-400">
            <EyeOff className="mt-px h-4 w-4 shrink-0" />
            <span>
              At least one record contributed to this verdict that your clearance does not
              permit you to see. Escalate rather than concluding from what is shown here.
            </span>
          </p>
        )}

        {result.ambiguous && (
          <p className="flex items-start gap-2 text-xs text-amber-400">
            <Users className="mt-px h-4 w-4 shrink-0" />
            More than one person matches this identifier. Confirm identity before acting.
          </p>
        )}

        {result.inconclusive && (
          <p className="flex items-start gap-2 text-xs text-amber-400">
            <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
            One source could not be read, so this answer may be incomplete.
          </p>
        )}

        {/* STANDARD and above: what kinds of record, and when. */}
        {!!result.records?.length && (
          <ul className="divide-y divide-line border-t border-line pt-1">
            {result.records.map((r, i) => <RecordRow key={i} record={r} />)}
          </ul>
        )}

        {/* FULL only. */}
        {result.subject && (
          <div className="border-t border-line pt-3 text-sm">
            <p className="font-bold text-fg">{result.subject.full_name ?? 'Unnamed record'}</p>
            <p className="text-xs text-fg-muted">
              {[
                result.subject.ims_reference,
                result.subject.status,
                result.subject.nationality,
                result.subject.national_id,
              ].filter(Boolean).join(' · ')}
            </p>
          </div>
        )}

        <p className="flex items-start gap-1.5 pt-1 text-[13px] text-fg-faint">
          <MapPin className="mt-px h-3 w-3 shrink-0" />
          <span>
            Checked {formatDate(result.checked_at)} · recorded in the audit log with your
            badge and position · disclosure tier {result.tier.replace('_', ' ').toLowerCase()}
            {result.verdict === 'CLEAR'
              // No sighting and no location record is written when nobody is found or
              // nothing is held: GPS from an encounter with a person who has no criminal
              // record is discarded, never persisted (Law No. 058/2021).
              ? '. No position was stored for this person — nothing adverse was found.'
              : '.'}
          </span>
        </p>
      </div>
    </div>
  )
}

function RecordRow({ record }: { record: ClearanceRecord }) {
  const critical = record.severity === 'CRITICAL'
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
      <span
        className={clsx(
          'rounded px-1.5 py-0.5 text-[13px] font-bold uppercase tracking-wide',
          critical ? 'bg-red-950 text-red-400' : 'bg-amber-950 text-amber-400',
        )}
      >
        {kindLabel(record.kind)}
      </span>
      {record.status && <span className="text-xs text-fg-body">{record.status}</span>}
      {record.institution && <span className="text-xs text-fg-muted">{record.institution}</span>}
      <span className="ml-auto text-xs text-fg-faint">{formatDate(record.recorded_at)}</span>
      {record.detail && (
        <p className="w-full text-xs text-fg-muted">{record.detail}</p>
      )}
    </li>
  )
}

/**
 * The device position, or null.
 *
 * Resolves rather than rejects when permission is refused or the fix times out:
 * a check must never fail because a phone could not see the sky. The audit row
 * is written either way, and a sighting without coordinates is still a sighting.
 */
function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(null)
  }
  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      () => resolve(null),
      { timeout: 4000, maximumAge: 60000 },
    )
  })
}
