'use client'

// ---------------------------------------------------------------------------
// Verification and anti-forgery features shared by every exported PDF.
//
// 1. REGISTRATION. Before a document is rendered it is filed with the backend
//    (POST /documents/verifications), which returns a random code. The QR code
//    printed on the page opens /verify/<code>, a public page that says whether
//    the system really issued the paper, when, and by whom — and never what it
//    says. See database/migrations/20261205_document_verifications.sql.
//
// 2. FINGERPRINT. The document's content is hashed (SHA-256 over a canonical
//    JSON form) and the first 16 hex digits are printed beside the QR. The
//    verify page shows the same value; a mismatch means the paper is not the
//    one that was registered.
//
// 3. A UNIQUE FACE. The guilloché band and the rosette seal are drawn from the
//    content hash, so no two issued documents carry the same pattern, and a
//    photocopied pattern pasted onto another document no longer matches its
//    fingerprint. Each document type also has its own palette and page frame
//    (THEMES below), so an investigation report, an intelligence report and a
//    custody record can be told apart at a glance.
//
// If registration fails (backend down, migration not applied), the document is
// still produced — other work must not stop — but it is plainly marked as an
// UNREGISTERED copy with no QR code, rather than carrying a code that would
// fail when scanned.
// ---------------------------------------------------------------------------

import { api, apiErrorMessage } from '@/lib/api'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>

export type DocType = 'INVESTIGATION_REPORT' | 'INTEL_REPORT' | 'CUSTODY_RECORD'

export interface DocTheme {
  /** Dominant colour: mastheads, frames, headings. */
  primary: string
  /** Second colour: hairlines, the seal, pattern highlights. */
  accent: string
  /** Pale fill behind panels. */
  tint: string
  /** Issuing body, printed in the security microtext. */
  issuer: string
  /** Three-letter code, matches the verification-code prefix. */
  short: string
}

export const THEMES: Record<DocType, DocTheme> = {
  // Navy and gold: the formal dossier.
  INVESTIGATION_REPORT: {
    primary: '#1a3a5c', accent: '#b8892b', tint: '#f6f1e4',
    issuer: 'RWANDA INVESTIGATION BUREAU', short: 'RIB',
  },
  // Ink and teal: the analytical product.
  INTEL_REPORT: {
    primary: '#0f172a', accent: '#0e7490', tint: '#ecfeff',
    issuer: 'INTELLIGENCE MANAGEMENT SYSTEM', short: 'INT',
  },
  // Umber and amber: the certificate.
  CUSTODY_RECORD: {
    primary: '#92400e', accent: '#d97706', tint: '#fff7ed',
    issuer: 'RWANDA CORRECTIONAL SERVICE', short: 'RCS',
  },
}

export interface Seal {
  docType: DocType
  theme: DocTheme
  registered: boolean
  code: string | null
  url: string | null
  /** Full SHA-256 of the canonical content, lower-case hex. */
  hash: string
  /** First 16 hex digits, upper-case, grouped for reading aloud. */
  fingerprint: string
  issuedAt: Date
  /** Why registration failed, when it did. */
  error?: string
}

// ── Hashing ────────────────────────────────────────────────────────────────

/** JSON with object keys sorted, so the same content always hashes the same. */
function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>
    return `{${Object.keys(o).sort()
      .filter(k => o[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Where the QR code points. Set NEXT_PUBLIC_VERIFY_BASE_URL to the address
 * people outside this computer can reach (for example http://192.168.1.20:3000
 * or the production domain); otherwise the current origin is used.
 */
function verifyBase(): string {
  const configured = process.env.NEXT_PUBLIC_VERIFY_BASE_URL
  if (configured) return configured.replace(/\/$/, '')
  return typeof window !== 'undefined' ? window.location.origin : ''
}

/**
 * Hash the content and register the document. Never throws: a failure yields an
 * unregistered seal, and the document is printed as an unverifiable copy.
 */
export async function sealDocument(opts: {
  docType: DocType
  reference: string | null | undefined
  classification: string | null | undefined
  content: unknown
}): Promise<Seal> {
  const issuedAt = new Date()
  const theme = THEMES[opts.docType]
  const hash = await sha256Hex(canonical({
    type: opts.docType,
    reference: opts.reference ?? null,
    issued: issuedAt.toISOString(),
    content: opts.content,
  }))
  const fingerprint = hash.slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, '$1 ')

  try {
    const { data } = await api.post<{ code: string; issued_at: string }>('/documents/verifications', {
      doc_type: opts.docType,
      reference: opts.reference ?? null,
      classification: opts.classification ?? null,
      content_hash: hash,
    })
    return {
      docType: opts.docType, theme, registered: true,
      code: data.code,
      url: `${verifyBase()}/verify/${encodeURIComponent(data.code)}`,
      hash, fingerprint,
      issuedAt: data.issued_at ? new Date(data.issued_at) : issuedAt,
    }
  } catch (err) {
    console.warn('[pdf-security] document not registered', err)
    return {
      docType: opts.docType, theme, registered: false,
      code: null, url: null, hash, fingerprint, issuedAt,
      error: apiErrorMessage(err, 'verification service unavailable'),
    }
  }
}

// ── Seeded patterns ───────────────────────────────────────────────────────

/** mulberry32 — a small deterministic PRNG, seeded from the content hash. */
function rng(hash: string, salt: number): () => number {
  let a = (parseInt(hash.slice(salt * 8 % 56, salt * 8 % 56 + 8), 16) ^ (salt * 0x9e3779b9)) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const round = (n: number) => Math.round(n * 100) / 100

/**
 * A guilloché band — interlaced sine curves like those on banknotes. Every
 * parameter comes from the document hash, so the band is unique per document.
 */
export function guillocheBand(seal: Seal, width = 515, height = 34, salt = 1): Obj {
  const r = rng(seal.hash, salt)
  const colours = [seal.theme.primary, seal.theme.accent]
  const curves: Obj[] = []
  const lines = 7
  const f1 = 2 + Math.floor(r() * 5)
  const f2 = 9 + Math.floor(r() * 12)
  for (let c = 0; c < lines; c++) {
    const p1 = r() * Math.PI * 2
    const p2 = r() * Math.PI * 2
    const a1 = (height / 2 - 2) * (0.45 + r() * 0.25)
    const a2 = (height / 2 - 2) - a1
    const points: { x: number; y: number }[] = []
    const steps = 220
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = t * width
      const y = height / 2
        + a1 * Math.sin(f1 * Math.PI * 2 * t + p1 + c * 0.45)
        + a2 * Math.sin(f2 * Math.PI * 2 * t + p2)
      points.push({ x: round(x), y: round(y) })
    }
    curves.push({
      type: 'polyline', points,
      lineWidth: 0.35, lineColor: colours[c % 2], strokeOpacity: 0.75,
    })
  }
  // Frame rules top and bottom so the band reads as a printed security strip.
  curves.push(
    { type: 'line', x1: 0, y1: 0, x2: width, y2: 0, lineWidth: 0.6, lineColor: seal.theme.primary },
    { type: 'line', x1: 0, y1: height, x2: width, y2: height, lineWidth: 0.6, lineColor: seal.theme.primary },
  )
  return { canvas: curves }
}

/**
 * A rosette seal: layered hypotrochoids drawn from the hash, with the first
 * four fingerprint digits at its centre. Unique to the document.
 */
export function rosetteSeal(seal: Seal, size = 78, font?: string): Obj {
  const r = rng(seal.hash, 3)
  const c = size / 2
  const shapes: Obj[] = []
  const layers = 3
  for (let l = 0; l < layers; l++) {
    const k = 5 + Math.floor(r() * 7) + l          // lobes
    const outer = c - 1 - l * (size * 0.07)
    const rr = outer / (k + 1)
    const R = rr * k
    const d = rr * (0.6 + r() * 0.9)
    const rot = r() * Math.PI
    const scale = outer / (R - rr + d)
    const points: { x: number; y: number }[] = []
    const steps = 420
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI * 2
      const x = (R - rr) * Math.cos(t) + d * Math.cos(((R - rr) / rr) * t)
      const y = (R - rr) * Math.sin(t) - d * Math.sin(((R - rr) / rr) * t)
      const xr = x * Math.cos(rot) - y * Math.sin(rot)
      const yr = x * Math.sin(rot) + y * Math.cos(rot)
      points.push({ x: round(c + xr * scale), y: round(c + yr * scale) })
    }
    shapes.push({
      type: 'polyline', points, closePath: true,
      lineWidth: 0.4, lineColor: l % 2 ? seal.theme.accent : seal.theme.primary,
    })
  }
  shapes.push(
    { type: 'ellipse', x: c, y: c, r1: c - 0.5, r2: c - 0.5, lineWidth: 1.1, lineColor: seal.theme.primary },
    { type: 'ellipse', x: c, y: c, r1: size * 0.19, r2: size * 0.19, lineWidth: 0.8, lineColor: seal.theme.primary, color: '#ffffff' },
  )
  return {
    width: size,
    stack: [
      { canvas: shapes },
      {
        text: seal.hash.slice(0, 4).toUpperCase(),
        fontSize: size * 0.11, bold: true, color: seal.theme.primary, alignment: 'center',
        characterSpacing: 0.5,
        margin: [0, -(c + size * 0.075), 0, c - size * 0.075],
        ...(font ? { font } : {}),
      },
    ],
  }
}

/** One line of 3pt repeating text: unreadable to a copier, legible under a loupe. */
export function microtext(seal: Seal, width = 515): Obj {
  const unit = `${seal.theme.short} · AUTHENTIC DOCUMENT · ${seal.code ?? 'UNREGISTERED'} · ${seal.fingerprint} · `
  const chars = Math.floor(width / 1.95)
  return {
    text: unit.repeat(Math.ceil(chars / unit.length) + 1).slice(0, chars),
    fontSize: 3, color: seal.theme.primary, characterSpacing: 0, lineHeight: 1,
    margin: [0, 1, 0, 1],
  }
}

/** The diagonal watermark pdfmake lays under every page. */
export function watermark(seal: Seal, font: string): Obj {
  return {
    text: seal.registered ? `${seal.theme.short} · ${seal.code}` : `${seal.theme.short} · UNREGISTERED COPY`,
    color: seal.theme.primary, opacity: 0.045, bold: true, font, angle: -40,
  }
}

const fmtIssued = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** The QR, or a plain box explaining why there is none. */
function qrBlock(seal: Seal, size: number): Obj {
  if (seal.registered && seal.url) {
    return { qr: seal.url, fit: size, eccLevel: 'M', foreground: '#000000', background: '#ffffff' }
  }
  return {
    table: {
      widths: [size - 8],
      heights: [size - 8],
      body: [[{
        text: 'NOT\nREGISTERED', fontSize: 8, bold: true, color: '#b91c1c', alignment: 'center',
        margin: [0, size / 2 - 16, 0, 0],
      }]],
    },
    layout: {
      hLineWidth: () => 1, vLineWidth: () => 1,
      hLineColor: () => '#b91c1c', vLineColor: () => '#b91c1c',
    },
  }
}

/**
 * The full verification panel: QR, code, fingerprint, instructions and the
 * document's own rosette seal.
 */
export function verificationPanel(seal: Seal, font: string): Obj {
  const t = seal.theme
  const info: Obj[] = seal.registered
    ? [
        { text: 'SCAN TO VERIFY THIS DOCUMENT', fontSize: 7.5, bold: true, color: t.accent, characterSpacing: 1.2 },
        { text: seal.code, fontSize: 13, bold: true, color: t.primary, characterSpacing: 1, margin: [0, 3, 0, 3] },
        {
          text: [
            { text: 'Fingerprint  ', fontSize: 7.5, color: '#64748b', bold: true },
            { text: seal.fingerprint, fontSize: 8.5, color: '#0f172a', characterSpacing: 0.6 },
          ],
        },
        {
          text: [
            { text: 'Issued  ', fontSize: 7.5, color: '#64748b', bold: true },
            { text: fmtIssued(seal.issuedAt), fontSize: 8.5, color: '#0f172a' },
          ],
          margin: [0, 1, 0, 4],
        },
        {
          text: `Scan the code, or open ${seal.url}. The page must say AUTHENTIC and show the same fingerprint as printed here. Any difference means this copy is not genuine.`,
          fontSize: 6.8, color: '#475569', lineHeight: 1.2,
        },
      ]
    : [
        { text: 'UNREGISTERED COPY', fontSize: 9, bold: true, color: '#b91c1c', characterSpacing: 1.2 },
        {
          text: 'This copy could not be filed with the document verification service and cannot be verified by QR code. Generate it again once the service is available before relying on it outside the system.',
          fontSize: 7.5, color: '#475569', lineHeight: 1.25, margin: [0, 3, 0, 3],
        },
        {
          text: [
            { text: 'Fingerprint  ', fontSize: 7.5, color: '#64748b', bold: true },
            { text: seal.fingerprint, fontSize: 8.5, color: '#0f172a' },
          ],
        },
        ...(seal.error ? [{ text: `Reason: ${seal.error}`, fontSize: 6.8, color: '#94a3b8', margin: [0, 2, 0, 0] }] : []),
      ]

  return {
    unbreakable: true,
    table: {
      widths: ['*'],
      body: [[{
        fillColor: t.tint,
        stack: [
          {
            columns: [
              { width: 92, stack: [qrBlock(seal, 88)] },
              { width: '*', stack: info, margin: [4, 2, 6, 0] },
              rosetteSeal(seal, 76, font),
            ],
            columnGap: 8,
          },
          microtext(seal, 495),
        ],
      }]],
    },
    layout: {
      hLineWidth: () => 1.2, vLineWidth: () => 1.2,
      hLineColor: () => t.primary, vLineColor: () => t.primary,
      paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 8, paddingBottom: () => 4,
    },
  }
}

/** A small QR with its code, for signature blocks. */
export function compactSeal(seal: Seal): Obj {
  return {
    width: 'auto',
    stack: [
      qrBlock(seal, 64),
      {
        text: seal.code ?? 'UNREGISTERED',
        fontSize: 6.5, bold: true, color: seal.registered ? seal.theme.primary : '#b91c1c',
        alignment: 'center', margin: [0, 3, 0, 0],
      },
      { text: seal.fingerprint, fontSize: 5.5, color: '#64748b', alignment: 'center' },
    ],
  }
}

/** The short line for running footers: "Verify: RIB-XXXX-…". */
export function footerVerifyLine(seal: Seal): string {
  return seal.registered
    ? `Verify: ${seal.code}`
    : 'UNREGISTERED COPY · not verifiable'
}

/** A4 is 595.28 × 841.89 pt. */
const PAGE_W = 595.28
const PAGE_H = 841.89

/**
 * The per-type page frame drawn under every page — the at-a-glance identity of
 * each document type.
 */
export function pageBackground(seal: Seal): () => Obj {
  const t = seal.theme
  switch (seal.docType) {
    // Dossier: a navy spine down the left edge with a gold hairline.
    case 'INVESTIGATION_REPORT':
      return () => ({
        canvas: [
          { type: 'rect', x: 0, y: 0, w: 16, h: PAGE_H, color: t.primary },
          { type: 'line', x1: 19, y1: 0, x2: 19, y2: PAGE_H, lineWidth: 0.8, lineColor: t.accent },
          { type: 'line', x1: 21.5, y1: 0, x2: 21.5, y2: PAGE_H, lineWidth: 0.3, lineColor: t.accent },
        ],
      })
    // Analytical product: registration corner marks and a teal top rule.
    case 'INTEL_REPORT': {
      const m = 18, L = 26
      const corner = (x: number, y: number, dx: number, dy: number): Obj[] => [
        { type: 'line', x1: x, y1: y, x2: x + dx * L, y2: y, lineWidth: 1.4, lineColor: t.accent },
        { type: 'line', x1: x, y1: y, x2: x, y2: y + dy * L, lineWidth: 1.4, lineColor: t.accent },
      ]
      return () => ({
        canvas: [
          { type: 'rect', x: 0, y: 0, w: PAGE_W, h: 5, color: t.primary },
          { type: 'rect', x: 0, y: 5, w: PAGE_W, h: 1.5, color: t.accent },
          ...corner(m, m + 6, 1, 1),
          ...corner(PAGE_W - m, m + 6, -1, 1),
          ...corner(m, PAGE_H - m, 1, -1),
          ...corner(PAGE_W - m, PAGE_H - m, -1, -1),
        ],
      })
    }
    // Certificate: a double frame around the whole sheet.
    case 'CUSTODY_RECORD':
      return () => ({
        canvas: [
          // Kept inside 9pt of the edge: the classification banners start at 14.
          { type: 'rect', x: 5, y: 5, w: PAGE_W - 10, h: PAGE_H - 10, lineWidth: 2.2, lineColor: t.primary },
          { type: 'rect', x: 8.5, y: 8.5, w: PAGE_W - 17, h: PAGE_H - 17, lineWidth: 0.6, lineColor: t.accent },
        ],
      })
  }
}
