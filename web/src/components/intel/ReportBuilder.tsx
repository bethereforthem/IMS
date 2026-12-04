'use client'

import { useEffect, useRef, useState } from 'react'
import { intelApi, type GraphNode, type IntelGraphResponse, type IntelFilters } from '@/lib/intel-client'
import { apiErrorMessage } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { generateIntelReportPdf } from '@/lib/intel-report-pdf'
import { Loader2, FileText, Download, X, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import clsx from 'clsx'
import { AsyncButton } from '@/components/shared/AsyncButton'

// ---------------------------------------------------------------------------
// Generate Intelligence Report (spec §15).
//
// Two things happen here that are easy to get wrong:
//
//   • The graph and map figures are captured from the views the investigator is
//     actually looking at, at the moment they press generate. A report that
//     re-renders its own figures server-side would not be the analysis that was
//     signed.
//   • The record is written before the PDF is produced. The PDF is a rendering
//     of a stored, numbered, audited report — not the artefact itself. If the
//     download fails the report still exists and can be re-rendered.
// ---------------------------------------------------------------------------

interface Props {
  subject: GraphNode
  graph: IntelGraphResponse
  filters?: IntelFilters
  depth: number
  /** Captures the current graph view as a PNG data URL. */
  captureGraph: () => Promise<string>
  /** Captures the current map view as a PNG data URL. */
  captureMap: () => Promise<string>
  onClose: () => void
}

const CLASSIFICATIONS = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']

export function ReportBuilder({
  subject, graph, filters, depth, captureGraph, captureMap, onClose,
}: Props) {
  const { user } = useAuth()

  const [assessment, setAssessment] = useState('')
  const [conclusion, setConclusion] = useState('')
  const [recommendations, setRecommendations] = useState('')
  const [caseReference, setCaseReference] = useState('')
  const [rank, setRank] = useState(user?.role?.replace(/_/g, ' ') ?? '')
  const [phone, setPhone] = useState('')
  const [classification, setClassification] = useState(() => {
    // Default to the most sensitive classification present in the analysis —
    // a report cannot be less protected than the material inside it.
    const order = CLASSIFICATIONS
    return graph.nodes.reduce((acc, n) =>
      order.indexOf(n.classification ?? 'UNCLASSIFIED') > order.indexOf(acc)
        ? (n.classification ?? acc) : acc, 'CONFIDENTIAL')
  })
  const [finalise, setFinalise] = useState(false)

  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState<string>('')
  const [saved, setSaved] = useState<{ id: string; report_number: string } | null>(null)

  // ── Signature pad ───────────────────────────────────────────────────────
  const sigRef = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)
  const hasInk = useRef(false)

  useEffect(() => {
    const canvas = sigRef.current
    if (!canvas) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = canvas.offsetWidth * ratio
    canvas.height = canvas.offsetHeight * ratio
    const g = canvas.getContext('2d')
    if (!g) return
    g.scale(ratio, ratio)
    g.lineWidth = 2
    g.lineCap = 'round'
    g.lineJoin = 'round'
    // The signature pad is paper in both themes (it is reproduced into the PDF),
    // so the ink is a literal — and a canvas could not resolve a CSS variable
    // here in any case.
    g.strokeStyle = '#0f172a'
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, canvas.offsetWidth, canvas.offsetHeight)
  }, [])

  const sigPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const startStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = sigRef.current?.getContext('2d')
    if (!g) return
    drawing.current = true
    hasInk.current = true
    const { x, y } = sigPoint(e)
    g.beginPath()
    g.moveTo(x, y)
  }

  const moveStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return
    const g = sigRef.current?.getContext('2d')
    if (!g) return
    const { x, y } = sigPoint(e)
    g.lineTo(x, y)
    g.stroke()
  }

  const clearSignature = () => {
    const canvas = sigRef.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, canvas.offsetWidth, canvas.offsetHeight)
    hasInk.current = false
  }

  // ── Generate ────────────────────────────────────────────────────────────
  const generate = async () => {
    setBusy(true)
    try {
      setStage('Capturing the relationship graph…')
      let graphImage = ''
      let mapImage = ''
      try { graphImage = await captureGraph() } catch { /* figure is optional */ }

      setStage('Capturing the geographic view…')
      try { mapImage = await captureMap() } catch { /* figure is optional */ }

      const signature = hasInk.current ? sigRef.current?.toDataURL('image/png') ?? '' : ''

      setStage('Recording the intelligence report…')
      const { data } = await intelApi.generateReport({
        subject: subject.id,
        depth,
        classification,
        case_reference: caseReference.trim() || undefined,
        assessment: assessment.trim() || undefined,
        conclusion: conclusion.trim() || undefined,
        recommendations: recommendations.trim() || undefined,
        investigator_rank: rank.trim() || undefined,
        investigator_phone: phone.trim() || undefined,
        signature: signature || undefined,
        graph_image: graphImage || undefined,
        map_image: mapImage || undefined,
        filters,
        status: finalise ? 'FINAL' : 'DRAFT',
      })

      setSaved({ id: data.id, report_number: data.report_number })
      toast.success(`Intelligence report ${data.report_number} recorded`)

      setStage('Rendering the PDF…')
      await generateIntelReportPdf({
        report_number: data.report_number,
        classification: data.classification,
        case_reference: data.case_reference,
        created_at: data.created_at,
        investigator: {
          full_name: user?.full_name ?? data.investigator_name ?? 'Unknown',
          badge_number: user?.badge_number ?? data.investigator_badge ?? '—',
          rank: rank.trim() || null,
          institution: user?.institution ?? data.institution ?? '—',
          telephone: phone.trim() || null,
        },
        subject,
        nodes: graph.nodes,
        edges: graph.edges,
        geo: graph.geo,
        timeline: graph.timeline,
        correlations: graph.correlations,
        assessment,
        conclusion,
        recommendations,
        graph_image: graphImage || null,
        map_image: mapImage || null,
        signature: signature || null,
        restricted_count: graph.restricted_count,
        filters: filters as Record<string, string> | undefined,
        depth,
      })
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not generate the intelligence report.'))
    } finally {
      setBusy(false)
      setStage('')
    }
  }

  const redownload = async () => {
    if (!saved) return
    setBusy(true)
    try {
      const { data } = await intelApi.getReport(saved.id)
      await generateIntelReportPdf({
        report_number: data.report_number,
        classification: data.classification,
        case_reference: data.case_reference,
        created_at: data.created_at,
        investigator: {
          full_name: data.investigator_name ?? 'Unknown',
          badge_number: data.investigator_badge ?? '—',
          rank: data.investigator_rank,
          institution: data.institution ?? '—',
          telephone: data.investigator_phone,
        },
        subject: data.payload.subject,
        nodes: data.payload.graph.nodes,
        edges: data.payload.graph.edges,
        geo: data.payload.geo,
        timeline: data.payload.timeline,
        correlations: data.payload.correlations,
        assessment: data.assessment,
        conclusion: data.conclusion,
        recommendations: data.recommendations,
        graph_image: data.payload.graph_image ?? null,
        map_image: data.payload.map_image ?? null,
        signature: data.payload.signature ?? null,
        restricted_count: data.payload.restricted_count,
        filters: data.payload.filters,
        depth: data.payload.depth,
      })
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not re-render the report.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">

        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-3.5">
          <FileText className="h-5 w-5 text-sky-400" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-white">Generate intelligence report</h2>
            <p className="truncate text-[13px] text-slate-400">
              Subject: {subject.label} · {graph.nodes.length} entities · {graph.edges.length} relationships
              · {graph.correlations.length} patterns
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 transition hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {saved && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-800 bg-emerald-950/40 px-3 py-2.5">
              <Check className="h-4 w-4 shrink-0 text-emerald-400" />
              <p className="flex-1 text-xs text-emerald-300">
                Report <span className="font-mono font-bold">{saved.report_number}</span> has been
                recorded and audited. The PDF is a rendering of that record.
              </p>
              <AsyncButton busyLabel="Rebuilding the PDF…"
                onClick={redownload}
                disabled={busy}
                className="flex shrink-0 items-center gap-1 rounded-lg bg-emerald-900 px-2.5 py-1 text-[13px] font-medium text-emerald-200 transition hover:bg-emerald-800 disabled:opacity-50"
              >
                <Download className="h-3 w-3" /> PDF again
              </AsyncButton>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Classification" hint="Defaults to the most sensitive material in the analysis">
              <select
                value={classification}
                onChange={e => setClassification(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-slate-500"
              >
                {CLASSIFICATIONS.map(c => (
                  <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </Field>
            <Field label="Case reference" hint="Optional — links this report to an existing case file">
              <input
                value={caseReference}
                onChange={e => setCaseReference(e.target.value)}
                placeholder="RWA-RIB-2026-00042"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-slate-500"
              />
            </Field>
            <Field label="Rank / role">
              <input
                value={rank}
                onChange={e => setRank(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-slate-500"
              />
            </Field>
            <Field label="Contact telephone">
              <input
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="07xx xxx xxx"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-slate-500"
              />
            </Field>
          </div>

          <Field
            label="Investigator assessment"
            hint="Your professional analysis. The report keeps this separate from what the records state."
            className="mt-4"
          >
            <textarea
              value={assessment}
              onChange={e => setAssessment(e.target.value)}
              rows={5}
              placeholder="Assess what the connections above do and do not establish, and which of them you have independently verified…"
              className="w-full resize-y rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs leading-relaxed text-slate-200 placeholder-slate-600 outline-none focus:border-slate-500"
            />
          </Field>

          <Field label="Conclusion" className="mt-3">
            <textarea
              value={conclusion}
              onChange={e => setConclusion(e.target.value)}
              rows={3}
              className="w-full resize-y rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs leading-relaxed text-slate-200 outline-none focus:border-slate-500"
            />
          </Field>

          <Field label="Recommended investigative actions" className="mt-3">
            <textarea
              value={recommendations}
              onChange={e => setRecommendations(e.target.value)}
              rows={3}
              className="w-full resize-y rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs leading-relaxed text-slate-200 outline-none focus:border-slate-500"
            />
          </Field>

          <Field label="Signature" hint="Sign with a mouse, stylus or finger" className="mt-4">
            <div className="overflow-hidden rounded-lg border border-slate-700">
              <canvas
                ref={sigRef}
                className="h-28 w-full touch-none bg-[#ffffff]"
                onPointerDown={startStroke}
                onPointerMove={moveStroke}
                onPointerUp={() => { drawing.current = false }}
                onPointerLeave={() => { drawing.current = false }}
              />
            </div>
            <button
              onClick={clearSignature}
              className="mt-1 text-[12px] font-medium text-slate-500 hover:text-slate-300"
            >
              Clear signature
            </button>
          </Field>

          <label className="mt-4 flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
            <input
              type="checkbox"
              checked={finalise}
              onChange={e => setFinalise(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-sky-500"
            />
            <span className="text-[13px] leading-snug text-slate-300">
              Finalise this report
              <span className="block text-[12px] text-slate-500">
                A finalised report is a signed intelligence product: it can no longer be edited or
                deleted. Leave unchecked to keep it as a draft you can revise.
              </span>
            </span>
          </label>

          {graph.restricted_count > 0 && (
            <p className="mt-3 rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-[12px] leading-snug text-amber-300/80">
              {graph.restricted_count} related record{graph.restricted_count === 1 ? '' : 's'} could not be
              read with your clearance and institution access. The report will state this, and those
              records were excluded from the pattern analysis rather than counted in it.
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-slate-800 px-5 py-3.5">
          {busy && (
            <p className="flex items-center gap-2 text-[13px] text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {stage}
            </p>
          )}
          <div className="ml-auto flex gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              {saved ? 'Close' : 'Cancel'}
            </button>
            <button
              onClick={generate}
              disabled={busy}
              className={clsx(
                'flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition',
                busy ? 'bg-slate-700 text-slate-400' : 'bg-sky-600 text-white hover:bg-sky-500'
              )}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              {saved ? 'Generate another' : 'Generate report'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Field({ label, hint, children, className }: {
  label: string
  hint?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <label className={clsx('block', className)}>
      <span className="mb-1 block text-[12px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-slate-600">{hint}</span>}
    </label>
  )
}
