'use client'
/**
 * PersonMediaCapture — the photograph and document slot on the intake form.
 *
 * The mandate requires that "whoever is recorded in the system, his/her images
 * should be stored", and that camera capture is a mobile capability while the
 * desktop falls back to other peripherals.
 *
 * FEATURE DETECTION, NOT USER AGENT — and detected in exactly one place. The
 * camera button appears when `lib/identity/capability` reports a real
 * `videoinput`, so it shows on a phone, shows on a desktop with a webcam
 * attached, and stays hidden on a desktop without one. This component used to
 * carry its own copy of that check; P11 needed the same answer in three more
 * places and two detectors that disagree about whether a camera exists is a
 * button that appears on one screen and not the next.
 *
 * Uploads go to the PRIVATE `person-media` bucket through the backend. Nothing
 * here ever holds a durable URL — `signed_url` expires in five minutes.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Camera, Upload, Loader2, Star, AlertCircle, FileText } from 'lucide-react'
import clsx from 'clsx'
import { suspectsApi } from '@/lib/api'
import { apiErrorMessage } from '@/lib/api'
import {
  detectCapability, UNKNOWN_CAPABILITY, type DeviceCapability,
} from '@/lib/identity/capability'
import type { PersonMedia, PersonMediaType } from '@/types'

const MEDIA_TYPES: { value: PersonMediaType; label: string }[] = [
  { value: 'FACE', label: 'Photograph' },
  { value: 'ID_DOCUMENT', label: 'National ID' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'OTHER', label: 'Other document' },
]

const BTN = 'inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium ' +
  'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ' +
  'disabled:opacity-50 disabled:cursor-not-allowed'

export interface PersonMediaCaptureProps {
  /**
   * The registry person these images belong to. Null before the record exists —
   * the form then explains that capture unlocks after the person is created,
   * rather than silently doing nothing.
   */
  suspectId: string | null
  disabled?: boolean
  onUploaded?: (media: PersonMedia) => void
}

export default function PersonMediaCapture({
  suspectId, disabled, onUploaded,
}: PersonMediaCaptureProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)

  const [capability, setCapability] = useState<DeviceCapability>(UNKNOWN_CAPABILITY)
  const hasCamera = capability.camera && capability.secureContext
  const [mediaType, setMediaType] = useState<PersonMediaType>('FACE')
  const [items, setItems] = useState<PersonMedia[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // One detector for the whole application. Never throws and never prompts; a
  // failure to enumerate resolves as "no camera", which degrades to the upload
  // path — the safe direction.
  useEffect(() => {
    let cancelled = false
    void detectCapability().then(c => { if (!cancelled) setCapability(c) })
    return () => { cancelled = true }
  }, [])

  const load = useCallback(async () => {
    if (!suspectId) return
    try {
      const res = await suspectsApi.media(suspectId)
      setItems(res.data ?? [])
    } catch {
      // A gallery that will not load must not block the form it sits inside.
      setItems([])
    }
  }, [suspectId])

  useEffect(() => { void load() }, [load])

  async function send(file: File, source: 'MOBILE_CAMERA' | 'UPLOAD') {
    if (!suspectId) return
    setBusy(true)
    setError('')
    try {
      const res = await suspectsApi.uploadMedia(suspectId, file, {
        media_type: mediaType,
        capture_source: source,
        // The first image of a type becomes the one shown as "the" photograph.
        is_primary: !items.some(i => i.media_type === mediaType),
      })
      if (res.data) {
        setItems(prev => [res.data as PersonMedia, ...prev])
        onUploaded?.(res.data)
      }
      await load()
    } catch (e) {
      setError(apiErrorMessage(e, 'Upload failed.'))
    } finally {
      setBusy(false)
    }
  }

  if (!suspectId) {
    return (
      <p className="text-xs text-slate-500">
        Photographs can be attached once the person record has been created.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={mediaType}
          onChange={e => setMediaType(e.target.value as PersonMediaType)}
          disabled={disabled || busy}
          aria-label="Type of image"
          className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
        >
          {MEDIA_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>

        {hasCamera && (
          <button type="button" className={BTN} disabled={disabled || busy}
            onClick={() => cameraRef.current?.click()}>
            <Camera className="w-4 h-4" aria-hidden /> Capture
          </button>
        )}

        <button type="button" className={BTN} disabled={disabled || busy}
          onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
                : <Upload className="w-4 h-4" aria-hidden />}
          Upload
        </button>

        {!hasCamera && (
          <span className="text-[13px] text-slate-500">
            No camera detected — attach a file from a scanner or connected device.
          </span>
        )}
      </div>

      {/* `capture` asks a mobile browser for the camera directly; a desktop
          browser ignores the attribute and opens its file picker. */}
      <input ref={cameraRef} type="file" accept="image/*" capture="environment"
        className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) void send(f, 'MOBILE_CAMERA'); e.target.value = '' }} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf"
        className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) void send(f, 'UPLOAD'); e.target.value = '' }} />

      {error && (
        <p className="text-xs text-red-400 flex items-center gap-1">
          <AlertCircle className="w-3 h-3" aria-hidden /> {error}
        </p>
      )}

      {items.length > 0 && (
        <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {items.map(m => (
            <li key={m.id} className="relative rounded-lg overflow-hidden border border-slate-700 bg-slate-800">
              {m.mime_type === 'application/pdf' || !m.signed_url ? (
                <div className="h-24 flex flex-col items-center justify-center text-slate-400 gap-1">
                  <FileText className="w-6 h-6" aria-hidden />
                  <span className="text-[12px]">{m.media_type.replace(/_/g, ' ')}</span>
                </div>
              ) : (
                // Unoptimised: the URL is signed and expires, so Next's image
                // optimiser would cache a link that is dead within minutes.
                <Image src={m.signed_url} alt={m.media_type} width={160} height={96}
                  unoptimized className="h-24 w-full object-cover" />
              )}
              {m.is_primary && (
                <span className="absolute top-1 right-1 text-amber-400" title="Primary image">
                  <Star className="w-3.5 h-3.5 fill-current" aria-hidden />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
