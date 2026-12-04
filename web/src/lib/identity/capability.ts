'use client'

/**
 * What this device can actually do — the one place the question is answered.
 *
 * The mandate says camera capture is a mobile capability and "the desktop app
 * requires peripherals". That is a statement about hardware, not about which
 * device someone is holding, and the difference matters in both directions:
 * a desktop with a webcam can scan a face, and a tablet without a working
 * camera cannot, whatever its user agent says.
 *
 * SO NOTHING HERE READS THE USER AGENT. Capability is detected from the
 * platform's own answer — `mediaDevices.enumerateDevices()` reports a
 * `videoinput` entry for a real capture device and does so without prompting for
 * permission. A UA test would offer a camera button that does nothing on a
 * laptop and hide it on a tablet that has one, and both failures are silent.
 *
 * The rule this exists to enforce: **never render a dead button.** A method the
 * device cannot perform is not shown greyed out with no explanation — it is
 * either absent, or present with the reason it cannot run and a pointer to the
 * method that always works.
 */

/** The five ways the system can establish who somebody is. */
export type VerificationMethod =
  | 'ID_SCAN'
  | 'PASSPORT_SCAN'
  | 'MANUAL_ID'
  | 'FACE_SCAN'
  | 'NAME_SEARCH'
  | 'PHONE_SEARCH'

export interface DeviceCapability {
  /** A real `videoinput` device is present. */
  camera: boolean
  /**
   * Whether the page may actually open it. `getUserMedia` and `crypto.subtle`
   * both require a secure context, so a build served over plain HTTP on a LAN
   * has a camera it cannot use — which is a different problem from not having
   * one, and is worth saying out loud rather than reporting as "no camera".
   */
  secureContext: boolean
  /** SubtleCrypto is available, so a scanned ID can be hashed before it is sent. */
  canHashLocally: boolean
  /** Detection finished. Before this, render nothing rather than the wrong thing. */
  resolved: boolean
}

export const UNKNOWN_CAPABILITY: DeviceCapability = {
  camera: false,
  secureContext: false,
  canHashLocally: false,
  resolved: false,
}

/**
 * Ask the platform. Never throws, never prompts.
 *
 * `enumerateDevices` rejects in a few hardened configurations; that is treated
 * as "no camera", which degrades to the manual path — the safe direction.
 */
export async function detectCapability(): Promise<DeviceCapability> {
  const secure = typeof window !== 'undefined' && window.isSecureContext === true
  const canHash = typeof globalThis.crypto?.subtle?.digest === 'function'

  let camera = false
  try {
    const devices = navigator?.mediaDevices
    if (devices?.enumerateDevices) {
      const list = await devices.enumerateDevices()
      camera = list.some(d => d.kind === 'videoinput')
    }
  } catch {
    // No device information available. Fall through as "no camera".
  }

  return { camera, secureContext: secure, canHashLocally: canHash, resolved: true }
}

/**
 * Whether a method can run on this device at all.
 *
 * The three camera methods need a camera AND a secure context. The other three
 * need neither, which is the whole point of them: manual entry is the universal
 * fallback and is available on every platform, in every context, always.
 */
export function methodAvailable(method: VerificationMethod, cap: DeviceCapability): boolean {
  switch (method) {
    case 'ID_SCAN':
    case 'PASSPORT_SCAN':
    case 'FACE_SCAN':
      return cap.camera && cap.secureContext
    case 'MANUAL_ID':
    case 'NAME_SEARCH':
    case 'PHONE_SEARCH':
      return true
  }
}

/**
 * Why a method is unavailable, in words an officer can act on.
 *
 * Returns null when it is available. Every string here names the alternative,
 * because "camera unavailable" alone leaves somebody standing at a checkpoint
 * with no next step.
 */
export function unavailableReason(
  method: VerificationMethod,
  cap: DeviceCapability,
): string | null {
  if (!cap.resolved || methodAvailable(method, cap)) return null
  if (!cap.camera) {
    return 'This device has no camera. Attach one, or use the National ID number — '
      + 'it works on every device and is the exact method.'
  }
  if (!cap.secureContext) {
    return 'The camera cannot be opened over an insecure connection. Reach this page '
      + 'over HTTPS, or use the National ID number instead.'
  }
  return null
}

/**
 * SHA-256 hex of the digits, computed here so the number never leaves the device.
 *
 * The digits-only normalisation and the lower-case hex encoding must match
 * `Hashing.sha256Hex` and Postgres's `encode(sha256(...), 'hex')` exactly. A
 * different encoding would not fail — it would simply never match, and a wanted
 * person would come back clean.
 *
 * Returns null when SubtleCrypto is unavailable. The caller then sends the
 * number over TLS and the server hashes it before anything is stored. That is a
 * worse but still correct path, and it is deliberately explicit rather than a
 * silent fallback: the difference between "hashed on the device" and "hashed on
 * the server" is worth being able to see.
 */
export async function hashNationalId(raw: string): Promise<string | null> {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  const bytes = new TextEncoder().encode(digits)
  const digest = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}
