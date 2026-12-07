'use client'
// ---------------------------------------------------------------------------
// The operation planning workspace (command view).
//
//   ┌─ classification banner ─────────────────────────────────────────────┐
//   │ header: code name · status · version · lifecycle actions            │
//   ├──────┬─────────────────────────────────────────┬────────────────────┤
//   │ tool │                 map                     │ properties/layers/ │
//   │ bar  │                                         │ checklist/history  │
//   ├──────┴─────────────────────────────────────────┴────────────────────┤
//   │ phase bar                                                            │
//   └──────────────────────────────────────────────────────────────────────┘
//
// Edits are applied to local state at once and saved in order through a single
// queue, so the map never waits on the network and versions stay in sequence.
// A failed save reloads the plan from the server rather than guessing.
//
// Working together: every few seconds the workspace reports its cursor and
// learns who else is in the plan and the current plan version. When someone
// else has saved, and nothing of ours is waiting to save, the plan is fetched
// again; the map redraws only the objects that changed.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import clsx from 'clsx'
import {
  ArrowLeft, CheckCircle2, Info, Layers, ListChecks, History, Loader2, Lock, Maximize2, Minimize2,
  PanelRightClose, PanelRightOpen, Settings2, AlertTriangle, CloudOff, Share2, Radio,
} from 'lucide-react'
import { useTranslation } from '@/components/shared/I18nProvider'
import { useConfirm } from '@/components/shared/ConfirmProvider'
import { useAuth } from '@/hooks/useAuth'
import { apiErrorMessage } from '@/lib/api'
import { opsApi } from '@/lib/ops/api'
import { batchFor, UndoStack, type Change } from '@/lib/ops/history'
import { cordonRadii, offsetGeometry, splitIntoGrid } from '@/lib/ops/geometry'
import { evaluateChecklist, TEMPLATES } from '@/lib/ops/templates'
import { diffPlans } from '@/lib/ops/diff'
import { CLASSIFICATION_COLORS, GRAPHICS, SYMBOL_BY_CODE } from '@/lib/ops/symbols'
import {
  toInput, type Classification, type MapObject, type ObjectInput, type OpAction, type OpsInstitution, type Peer,
  type Plan, type VersionInfo, type VersionSnapshot,
} from '@/lib/ops/types'
import type { TranslationKey } from '@/lib/i18n'
import { DEFAULT_LAYERS, type LayerState, type NewShape, type OpsMapHandle, type Tool } from './OpsMap'
import { Toolbar } from './Toolbar'
import { PropertiesPanel } from './PropertiesPanel'
import { ChecklistPanel, CursorReadout, GoTo, HistoryPanel, LayersPanel, changeLabel } from './panels'
import { DetailsDialog, PhasesDialog, ReasonDialog } from './dialogs'
import { Initials, SharePanel, peerColor } from './SharePanel'
import { UnitsPanel } from './UnitsPanel'
import { STATE_COLOR, trackerName, trackerState, trackingApi, type OperationTrackers } from '@/lib/tracking/api'

const OpsMap = dynamic(() => import('./OpsMap'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center bg-slate-900 text-sm text-slate-500">…</div>,
})

type Tab = 'properties' | 'layers' | 'checklist' | 'history' | 'units'
type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; version: number } | { kind: 'error' }

/** How often an open plan reports in and checks for others' changes. */
const PRESENCE_MS = 4000

const ACTION_STYLE: Record<OpAction, string> = {
  SUBMIT: 'bg-blue-600 hover:bg-blue-500 text-white',
  APPROVE: 'bg-green-600 hover:bg-green-500 text-white',
  RETURN: 'border border-amber-700 text-amber-200 hover:bg-amber-950',
  ACTIVATE: 'bg-red-600 hover:bg-red-500 text-white',
  COMPLETE: 'bg-slate-200 hover:bg-white text-slate-900',
  ARCHIVE: 'border border-slate-600 text-slate-300 hover:bg-slate-800',
}

const STATUS_STYLE: Record<string, string> = {
  DRAFT: 'bg-slate-700 text-slate-100',
  SUBMITTED: 'bg-blue-900 text-blue-100',
  APPROVED: 'bg-green-900 text-green-100',
  ACTIVE: 'bg-red-700 text-white animate-pulse',
  COMPLETED: 'bg-slate-600 text-slate-100',
  ARCHIVED: 'bg-slate-800 text-slate-400',
}

export function OpsWorkspace({ operationId }: { operationId: string }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { user } = useAuth()
  const router = useRouter()

  const [plan, setPlan] = useState<Plan | null>(null)
  const [loadError, setLoadError] = useState('')
  const [objects, setObjects] = useState<MapObject[]>([])
  const objectsRef = useRef<MapObject[]>([])
  objectsRef.current = objects
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>({ type: 'select' })
  const [phaseFilter, setPhaseFilter] = useState<string | null>(null)
  const [layers, setLayers] = useState<LayerState>(DEFAULT_LAYERS)
  const [baseMap, setBaseMap] = useState('🗺️ Streets')
  const [tab, setTab] = useState<Tab>('properties')
  const [panelOpen, setPanelOpen] = useState(true)
  const [cursor, setCursor] = useState<{ lat: number; lng: number } | null>(null)
  const [measure, setMeasure] = useState<string | null>(null)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const [amendReason, setAmendReason] = useState<string | null>(null)
  const [reasonAsk, setReasonAsk] = useState<{ title: string; message: string; initial?: string; resolve(r: string | null): void } | null>(null)
  const [dialog, setDialog] = useState<'details' | 'phases' | null>(null)
  const [versions, setVersions] = useState<VersionInfo[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [preview, setPreview] = useState<VersionSnapshot | null>(null)
  const [meta, setMeta] = useState<{ classifications: Classification[]; institutions: OpsInstitution[] }>({ classifications: [], institutions: ['RNP', 'RIB', 'RDF', 'NISS', 'RCS'] })
  const [redrawNonce, setRedrawNonce] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const [, setHistoryTick] = useState(0)
  const [peers, setPeers] = useState<Peer[]>([])
  const [shareOpen, setShareOpen] = useState(false)
  const [units, setUnits] = useState<OperationTrackers | null>(null)

  const mapHandle = useRef<OpsMapHandle | null>(null)
  const history = useRef(new UndoStack())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const rootRef = useRef<HTMLDivElement>(null)
  const fittedRef = useRef(false)
  // Read by the presence loop, which is registered once.
  const pendingSaves = useRef(0)
  const cursorRef = useRef<{ lat: number; lng: number } | null>(null)
  const liveRef = useRef({ version: 0, selectedId: null as string | null, previewing: false })

  const op = plan?.operation
  const caps = plan?.capabilities
  const editMode = caps?.edit_mode ?? 'LOCKED'
  const canEdit = !!caps?.can_edit && !preview
  const template = TEMPLATES[op?.op_type ?? 'CUSTOM'] ?? TEMPLATES.CUSTOM

  // ── Load ─────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    try {
      const { data } = await opsApi.get(operationId)
      setPlan(data)
      setObjects(data.objects)
      setLoadError('')
      return data
    } catch (e) {
      setLoadError(apiErrorMessage(e, t('ops.loadFailed')))
      return null
    }
  }, [operationId, t])

  useEffect(() => {
    void load().then(d => {
      if (d && !fittedRef.current) {
        fittedRef.current = true
        // Give the map a tick to mount before fitting.
        setTimeout(() => mapHandle.current?.fitObjects(d.objects), 300)
      }
    })
    opsApi.meta().then(r => setMeta({ classifications: r.data.classifications, institutions: r.data.institutions })).catch(() => {})
  }, [load])

  const loadVersions = useCallback(async () => {
    setVersionsLoading(true)
    try { setVersions((await opsApi.versions(operationId)).data.versions) } catch { /* shown as empty */ } finally { setVersionsLoading(false) }
  }, [operationId])
  useEffect(() => { if (tab === 'history') void loadVersions() }, [tab, loadVersions, plan?.operation.plan_version])

  // ── Working together: presence and others' changes ──────────────────────
  liveRef.current = { version: plan?.operation.plan_version ?? 0, selectedId, previewing: !!preview }

  useEffect(() => {
    let stopped = false
    let refreshing = false
    const tick = async () => {
      if (stopped || document.hidden) return
      const live = liveRef.current
      try {
        const c = cursorRef.current
        const { data } = await opsApi.presence(operationId, { lat: c?.lat ?? null, lng: c?.lng ?? null, selected_id: live.selectedId })
        if (stopped) return
        setPeers(data.peers)
        mapHandle.current?.setPeers(data.peers
          .filter(p => p.lat != null && p.lng != null)
          .map(p => ({ id: p.user_id, name: p.full_name, color: peerColor(p.user_id), lat: p.lat as number, lng: p.lng as number })))
        // Someone else saved. Wait until our own saves are through, and never
        // swap the map under a version preview.
        if (data.plan_version > liveRef.current.version && pendingSaves.current === 0 && !live.previewing && !refreshing) {
          refreshing = true
          try {
            const fresh = (await opsApi.live(operationId)).data
            if (!stopped && pendingSaves.current === 0 && fresh.operation.plan_version > liveRef.current.version) {
              setPlan(fresh)
              setObjects(fresh.objects)
              setSelectedId(id => (id && fresh.objects.some(o => o.id === id) ? id : null))
              toast(t('ops.live.updated'), { id: 'ops-live-updated', icon: '↻' })
            }
          } finally {
            refreshing = false
          }
        }
      } catch (e) {
        // 404: access was removed (or the plan is gone) while it was open.
        if ((e as { response?: { status?: number } })?.response?.status === 404 && !stopped) {
          stopped = true
          toast.error(t('ops.live.removed'))
          router.push('/operations')
        }
      }
    }
    void tick()
    const id = setInterval(() => void tick(), PRESENCE_MS)
    return () => { stopped = true; clearInterval(id) }
  }, [operationId, router, t])

  // ── Field units: live GPS trackers committed to this operation ───────────
  useEffect(() => {
    let stopped = false
    const tick = async () => {
      if (stopped || document.hidden) return
      try {
        const { data } = await trackingApi.operationTrackers(operationId)
        if (stopped) return
        setUnits(data)
        const none = new Set<string>()
        mapHandle.current?.setTrackers(data.trackers
          .filter(t => t.device.last_lat != null && t.device.last_lng != null)
          .map(t => ({
            id: t.device.id, name: trackerName(t.device), kind: t.device.kind,
            color: STATE_COLOR[trackerState(t.device, none)], outside: t.outside_aoi,
            lat: t.device.last_lat as number, lng: t.device.last_lng as number,
          })))
      } catch { /* trackers are an overlay; the plan works without them */ }
    }
    void tick()
    const id = setInterval(() => void tick(), 5000)
    return () => { stopped = true; clearInterval(id) }
  }, [operationId])

  // ── Reasons for amendments ───────────────────────────────────────────────
  const askReason = useCallback((title: string, message: string, initial?: string) =>
    new Promise<string | null>(resolve => setReasonAsk({ title, message, initial, resolve })), [])

  /** null = proceed without reason; undefined = the user cancelled. */
  const reasonForSave = useCallback(async (isDelete = false): Promise<string | null | undefined> => {
    if (editMode !== 'AMENDMENT') return null
    if (isDelete) {
      const r = await askReason(t('ops.reason.title'), t('ops.reason.delete'), amendReason ?? '')
      return r ?? undefined
    }
    if (amendReason) return amendReason
    const r = await askReason(t('ops.reason.title'), t('ops.reason.amend'))
    if (r) setAmendReason(r)
    return r ?? undefined
  }, [editMode, amendReason, askReason, t])

  // ── Local apply + queued save ────────────────────────────────────────────
  const applyLocal = useCallback((change: Change, direction: 'undo' | 'redo') => {
    setObjects(prev => {
      const map = new Map(prev.map(o => [o.id, o]))
      for (const item of change.items) {
        const state = direction === 'undo' ? item.before : item.after
        if (!state) { map.delete(item.id); continue }
        const existing = map.get(item.id)
        map.set(item.id, {
          ...(existing ?? {
            operation_id: operationId, rev: 0, owner_institution: user?.institution ?? '',
            classification: op?.classification ?? 'CONFIDENTIAL',
          }),
          ...state,
          classification: state.classification ?? existing?.classification ?? op?.classification ?? 'CONFIDENTIAL',
        } as MapObject)
      }
      return Array.from(map.values())
    })
  }, [operationId, user?.institution, op?.classification])

  const send = useCallback((change: Change, direction: 'undo' | 'redo', reason: string | null) => {
    const batch = batchFor(change, direction)
    pendingSaves.current++
    queue.current = queue.current.then(async () => {
      setSave({ kind: 'saving' })
      // base_rev is read at send time, after earlier saves have returned their revs.
      const current = new Map(objectsRef.current.map(o => [o.id, o]))
      const upserts = batch.upserts.map(u => {
        const before = change.items.find(i => i.id === u.id)?.[direction === 'undo' ? 'after' : 'before']
        const live = current.get(u.id)
        return before && live && live.rev > 0 && direction === 'redo' ? { ...u, base_rev: live.rev } : u
      })
      try {
        const { data } = await opsApi.saveObjects(operationId, {
          upserts, deletes: batch.deletes, reason: reason ?? undefined, change: change.label,
        })
        const fresh = new Map(data.objects.map(o => [o.id, o]))
        setObjects(prev => prev.map(o => fresh.get(o.id) ?? o))
        setPlan(p => (p ? { ...p, operation: { ...p.operation, plan_version: data.plan_version, amendment_count: data.amendment_no ?? p.operation.amendment_count } } : p))
        setSave({ kind: 'saved', version: data.plan_version })
      } catch (e) {
        setSave({ kind: 'error' })
        toast.error(t('ops.saveFailed', { error: apiErrorMessage(e, t('ops.saveFailedGeneric')) }))
        history.current.clear()
        setHistoryTick(x => x + 1)
        await load()
        setRedrawNonce(n => n + 1)
      } finally {
        pendingSaves.current--
      }
    })
  }, [operationId, load, t])

  const commit = useCallback(async (change: Change, isDelete = false) => {
    const reason = await reasonForSave(isDelete)
    if (reason === undefined) { setRedrawNonce(n => n + 1); return false }
    applyLocal(change, 'redo')
    history.current.push(change)
    setHistoryTick(x => x + 1)
    send(change, 'redo', reason)
    return true
  }, [reasonForSave, applyLocal, send])

  const undo = useCallback(async () => {
    if (!history.current.canUndo) return
    const reason = await reasonForSave()
    if (reason === undefined) return
    const c = history.current.takeUndo()
    if (!c) return
    applyLocal(c, 'undo')
    setHistoryTick(x => x + 1)
    send(c, 'undo', reason)
  }, [reasonForSave, applyLocal, send])

  const redo = useCallback(async () => {
    if (!history.current.canRedo) return
    const reason = await reasonForSave()
    if (reason === undefined) return
    const c = history.current.takeRedo()
    if (!c) return
    applyLocal(c, 'redo')
    setHistoryTick(x => x + 1)
    send(c, 'redo', reason)
  }, [reasonForSave, applyLocal, send])

  // ── Creating and editing objects ─────────────────────────────────────────
  const onCreate = useCallback(async (shape: NewShape) => {
    const sym = shape.symbol_code ? SYMBOL_BY_CODE[shape.symbol_code] : null
    const graphic = shape.graphic_type ? GRAPHICS.find(g => g.type === shape.graphic_type) : null
    const input: ObjectInput = {
      id: crypto.randomUUID(),
      phase_id: phaseFilter,
      kind: shape.kind,
      graphic_type: (shape.graphic_type as ObjectInput['graphic_type']) ?? null,
      symbol_code: shape.symbol_code,
      affiliation: sym?.affiliation ?? graphic?.affiliation ?? 'FRIEND',
      status: sym?.status ?? 'PLANNED',
      label: shape.kind === 'text' ? t('ops.prop.textDefault') : null,
      geometry: shape.geometry,
      radius_m: shape.radius_m,
      style: {},
      properties: shape.graphic_type === 'ROUTE' ? { purpose: 'APPROACH', primary: true }
        : shape.symbol_code === 'UNIT' ? { institution: (user?.institution as OpsInstitution) ?? 'RNP', echelon: 'SECTION' }
        : {},
      releasable_to: null,
    }
    const ok = await commit({ label: t('ops.change.create1'), items: [{ id: input.id, before: null, after: input }] })
    if (ok) {
      setSelectedId(input.id)
      setTab('properties')
      setPanelOpen(true)
    }
    // Back to select after placing, so the properties form is what the planner sees next.
    setTool({ type: 'select' })
  }, [commit, phaseFilter, t, user?.institution])

  const byId = useCallback((id: string) => objectsRef.current.find(o => o.id === id) ?? null, [])

  const onGeometryChange = useCallback((id: string, geometry: MapObject['geometry'], radiusM: number | null) => {
    const o = byId(id)
    if (!o) return
    const before = toInput(o, false)
    const after: ObjectInput = { ...before, geometry, radius_m: o.kind === 'circle' ? (radiusM ?? o.radius_m) : null }
    void commit({ label: t('ops.change.move'), items: [{ id, before, after }] })
  }, [byId, commit, t])

  const saveObject = useCallback((next: ObjectInput) => {
    const o = byId(next.id)
    if (!o) return
    const { base_rev: _r, ...after } = next
    void _r
    void commit({ label: t('ops.change.edit'), items: [{ id: o.id, before: toInput(o, false), after }] })
  }, [byId, commit, t])

  const deleteSelected = useCallback(async () => {
    const o = selectedId ? byId(selectedId) : null
    if (!o || !canEdit) return
    if (editMode !== 'AMENDMENT') {
      const ok = await confirm({ title: t('ops.confirm.deleteTitle'), message: t('ops.confirm.deleteMsg', { name: o.label || t('ops.unnamed') }), tone: 'danger' })
      if (!ok) return
    }
    const done = await commit({ label: t('ops.change.delete1'), items: [{ id: o.id, before: toInput(o, false), after: null }] }, true)
    if (done) setSelectedId(null)
  }, [selectedId, byId, canEdit, editMode, confirm, commit, t])

  const duplicateSelected = useCallback(() => {
    const o = selectedId ? byId(selectedId) : null
    if (!o || !canEdit) return
    const copy: ObjectInput = {
      ...toInput(o, false), id: crypto.randomUUID(),
      geometry: offsetGeometry(o.geometry, 40, -20),
      label: o.label ? `${o.label} (2)` : null,
    }
    void commit({ label: t('ops.change.duplicate'), items: [{ id: copy.id, before: null, after: copy }] })
      .then(ok => ok && setSelectedId(copy.id))
  }, [selectedId, byId, canEdit, commit, t])

  const addCordons = useCallback((inner: number, outer: number) => {
    const o = selectedId ? byId(selectedId) : null
    if (!o || o.geometry.type !== 'Point') return
    const radii = cordonRadii(inner, outer)
    if (!radii) { toast.error(t('ops.prop.cordonInvalid')); return }
    const mk = (type: 'INNER_CORDON' | 'OUTER_CORDON', r: number): ObjectInput => ({
      id: crypto.randomUUID(), phase_id: o.phase_id, kind: 'circle', graphic_type: type, symbol_code: null,
      affiliation: 'FRIEND', status: 'PLANNED', label: t(`ops.graphic.${type}`), geometry: o.geometry, radius_m: r,
      style: {}, properties: { parent_id: o.id }, releasable_to: null,
    })
    const a = mk('INNER_CORDON', radii.inner)
    const b = mk('OUTER_CORDON', radii.outer)
    void commit({ label: t('ops.change.cordons'), items: [{ id: a.id, before: null, after: a }, { id: b.id, before: null, after: b }] })
  }, [selectedId, byId, commit, t])

  const splitGrid = useCallback((cellM: number) => {
    const o = selectedId ? byId(selectedId) : null
    if (!o) return
    const cells = splitIntoGrid(o.geometry, cellM)
    if (!cells) { toast.error(t('ops.prop.gridTooMany')); return }
    if (cells.length === 0) return
    const items = cells.map((geometry, i) => {
      const input: ObjectInput = {
        id: crypto.randomUUID(), phase_id: o.phase_id, kind: 'polygon', graphic_type: 'SEARCH_CELL', symbol_code: null,
        affiliation: 'FRIEND', status: 'PLANNED', label: String(i + 1), geometry, radius_m: null, style: {},
        properties: { parent_id: o.id, cell_no: i + 1 }, releasable_to: null,
      }
      return { id: input.id, before: null, after: input }
    })
    void commit({ label: t('ops.change.grid', { n: items.length }), items })
  }, [selectedId, byId, commit, t])

  // ── Operation-level edits ────────────────────────────────────────────────
  const opReason = useCallback(async (): Promise<string | null | undefined> => {
    if (editMode !== 'AMENDMENT') return null
    const r = await askReason(t('ops.reason.title'), t('ops.reason.amend'), amendReason ?? '')
    return r ?? undefined
  }, [editMode, askReason, amendReason, t])

  const runPlanCall = useCallback(async (fn: () => Promise<{ data: Plan }>) => {
    try {
      const { data } = await fn()
      setPlan(data)
      setObjects(data.objects)
      return true
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.saveFailedGeneric')))
      return false
    }
  }, [t])

  const toggleChecklist = useCallback(async (key: string, done: boolean) => {
    if (!op) return
    const reason = await opReason()
    if (reason === undefined) return
    const list = op.checklist.some(c => c.key === key)
      ? op.checklist.map(c => (c.key === key ? { ...c, done } : c))
      : [...op.checklist, { key, done }]
    await runPlanCall(() => opsApi.update(op.id, { checklist: list, reason: reason ?? undefined }))
  }, [op, opReason, runPlanCall])

  const doAction = useCallback(async (action: OpAction) => {
    if (!op) return
    let reason: string | null = null
    if (action === 'RETURN') {
      reason = await askReason(t('ops.action.RETURN'), t('ops.reason.return'))
      if (!reason) return
    } else {
      const ok = await confirm({
        title: t(`ops.action.${action}`),
        message: t(`ops.confirm.${action}` as TranslationKey, { name: op.code_name }),
        tone: action === 'ARCHIVE' ? 'danger' : 'default',
      })
      if (!ok) return
    }
    const ok = await runPlanCall(() => opsApi.transition(op.id, action, reason ?? undefined))
    if (ok) {
      history.current.clear()
      setHistoryTick(x => x + 1)
      setAmendReason(null)
      toast.success(t('ops.actionDone', { action: t(`ops.action.${action}`) }))
    }
  }, [op, askReason, confirm, runPlanCall, t])

  // ── History preview / restore ────────────────────────────────────────────
  const viewVersion = useCallback(async (v: number) => {
    try {
      const { data } = await opsApi.version(operationId, v)
      setPreview(data)
      setSelectedId(null)
      setTool({ type: 'select' })
    } catch (e) {
      toast.error(apiErrorMessage(e, t('ops.loadFailed')))
    }
  }, [operationId, t])

  const restoreVersion = useCallback(async (v: number) => {
    const ok = await confirm({ title: t('ops.hist.restore'), message: t('ops.hist.restoreConfirm', { v }) })
    if (!ok) return
    const reason = await opReason()
    if (reason === undefined) return
    if (await runPlanCall(() => opsApi.restore(operationId, v, reason ?? undefined))) {
      setPreview(null)
      history.current.clear()
      setHistoryTick(x => x + 1)
      toast.success(t('ops.hist.restored', { v }))
    }
  }, [confirm, opReason, runPlanCall, operationId, t])

  const previewDiff = useMemo(() => (preview && plan
    ? diffPlans({ objects: preview.objects, phases: preview.phases }, { objects, phases: plan.phases })
    : null), [preview, plan, objects])

  // ── Keyboard shortcuts ───────────────────────────────────────────────────
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (reasonAsk || dialog || shareOpen || el.closest('input, textarea, select, [contenteditable=true]')) return
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); void undo(); return }
      if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); void redo(); return }
      if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); duplicateSelected(); return }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (k === 'escape') { setTool({ type: 'select' }); return }
      if ((k === 'delete' || k === 'backspace') && selectedId) { e.preventDefault(); void deleteSelected(); return }
      if (k === 'g') { setLayers(l => ({ ...l, grid: !l.grid })); return }
      const tools: Record<string, Tool> = {
        v: { type: 'select' }, m: { type: 'measure' }, n: { type: 'rings' },
        ...(canEdit ? {
          l: { type: 'draw', kind: 'line' }, a: { type: 'draw', kind: 'polygon' }, r: { type: 'draw', kind: 'rectangle' },
          c: { type: 'draw', kind: 'circle' }, f: { type: 'freehand' }, t: { type: 'text' },
        } : {}),
      }
      if (tools[k]) setTool(tools[k])
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [undo, redo, duplicateSelected, deleteSelected, selectedId, canEdit, reasonAsk, dialog, shareOpen])

  // ── Fullscreen ───────────────────────────────────────────────────────────
  useEffect(() => {
    const h = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])

  // ── Render ───────────────────────────────────────────────────────────────
  if (loadError && !plan) {
    return (
      <div className="rounded-xl border border-red-900/60 bg-red-950/30 p-6 text-sm text-red-200">
        <p className="flex items-center gap-2 font-semibold"><CloudOff className="h-4 w-4" /> {loadError}</p>
        <Link href="/operations" className="mt-3 inline-block text-blue-300 hover:underline">{t('ops.back')}</Link>
      </div>
    )
  }
  if (!plan || !op || !caps) {
    return <div className="flex items-center gap-2 p-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />{t('ops.loading')}</div>
  }

  const cls = CLASSIFICATION_COLORS[op.classification]
  const shownObjects = preview ? preview.objects : objects
  const selected = !preview && selectedId ? objects.find(o => o.id === selectedId) ?? null : null
  const checklistRows = evaluateChecklist(op.op_type, objects, op.checklist ?? [])
  const institutions = [op.lead_institution, ...op.participating_institutions]
  // Same rule as the server: your institution drew it, or you lead the operation.
  const selectedEditable = canEdit && !!selected
    && (selected.owner_institution === user?.institution || caps.can_edit_operation)

  return (
    <div ref={rootRef} className={clsx('flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950',
      fullscreen ? 'h-screen rounded-none' : 'h-[calc(100vh-7rem)] min-h-[560px]')}>
      {/* Classification banner */}
      <div className="py-0.5 text-center text-[11px] font-bold uppercase tracking-[0.25em]" style={{ background: cls.bg, color: cls.fg }}>
        {t(cls.label)}
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 bg-slate-900 px-3 py-2">
        <Link href="/operations" className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white" title={t('ops.back')} aria-label={t('ops.back')}>
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-base font-bold tracking-wide text-white">{op.code_name}</h1>
          <p className="text-[11px] text-slate-400">
            {t(`ops.type.${op.op_type}`)} · {op.lead_institution}
            {op.participating_institutions.length > 0 && ` + ${op.participating_institutions.join(', ')}`}
            {op.commander_name && ` · ${t('ops.commander')}: ${op.commander_name}`}
          </p>
        </div>
        <span className={clsx('rounded px-2 py-0.5 text-[11px] font-bold uppercase', STATUS_STYLE[op.status])}>{t(`ops.status.${op.status}`)}</span>
        <span className="font-mono text-xs text-slate-500" title={t('ops.hdr.versionTitle')}>v{op.plan_version}</span>
        {op.amendment_count > 0 && (
          <span className="rounded bg-amber-900/40 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">{t('ops.hdr.amendments', { n: op.amendment_count })}</span>
        )}
        <span className="text-xs text-slate-500">
          {save.kind === 'saving' && <span className="flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />{t('ops.saving')}</span>}
          {save.kind === 'saved' && <span className="flex items-center gap-1 text-green-400"><CheckCircle2 className="h-3 w-3" />{t('ops.saved', { n: save.version })}</span>}
          {save.kind === 'error' && <span className="flex items-center gap-1 text-red-400"><AlertTriangle className="h-3 w-3" />{t('ops.saveFailedGeneric')}</span>}
        </span>

        {caps.access !== 'MEMBER' && (
          <span className="rounded bg-indigo-900/60 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-200"
            title={t('ops.share.yourAccess', { role: t(`ops.share.role.${caps.access}`) })}>
            {t(`ops.access.${caps.access}`)}
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {peers.length > 0 && (
            <div className="flex items-center gap-1.5" title={t('ops.live.inPlan')}>
              <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-400">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />{t('ops.live.badge')}
              </span>
              <div className="flex -space-x-2">
                {peers.slice(0, 5).map(p => (
                  <span key={p.user_id} className="rounded-full ring-2 ring-slate-900">
                    <Initials name={`${p.full_name} · ${p.institution}`} color={peerColor(p.user_id)} />
                  </span>
                ))}
              </div>
              {peers.length > 5 && <span className="text-[11px] text-slate-400">+{peers.length - 5}</span>}
            </div>
          )}
          <button type="button" onClick={() => setShareOpen(true)}
            className="flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800">
            <Share2 className="h-3.5 w-3.5" /> {t('ops.share.button')}
          </button>
          {caps.can_edit_operation && !preview && (
            <button type="button" onClick={() => setDialog('details')}
              className="flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800">
              <Settings2 className="h-3.5 w-3.5" /> {t('ops.details.title')}
            </button>
          )}
          {!preview && caps.actions.map(a => (
            <button key={a} type="button" onClick={() => void doAction(a)}
              className={clsx('rounded-lg px-3 py-1.5 text-xs font-semibold', ACTION_STYLE[a])}>
              {t(`ops.action.${a}`)}
            </button>
          ))}
          <button type="button"
            onClick={() => (document.fullscreenElement ? document.exitFullscreen() : rootRef.current?.requestFullscreen().catch(() => {}))}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" title={t(fullscreen ? 'ops.exitFullscreen' : 'ops.fullscreen')}>
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button type="button" onClick={() => setPanelOpen(o => !o)}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" title={t('ops.togglePanel')}>
            {panelOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mode notices */}
      {(editMode !== 'FREE' || plan.withheld > 0 || preview) && (
        <div className="space-y-px">
          {preview && previewDiff && (
            <div className="flex flex-wrap items-center gap-3 bg-indigo-950 px-3 py-1.5 text-xs text-indigo-100">
              <History className="h-3.5 w-3.5" />
              <span className="font-semibold">{t('ops.hist.viewing', { v: preview.info.version })}</span>
              <span>{changeLabel(t, preview.info.change)}</span>
              <span className="font-mono">{t('ops.hist.diff', { added: previewDiff.added.length, removed: previewDiff.removed.length, changed: previewDiff.changed.length })}</span>
              {caps.can_edit_operation && (
                <button type="button" onClick={() => void restoreVersion(preview.info.version)} className="rounded bg-amber-600 px-2 py-0.5 font-semibold text-white hover:bg-amber-500">
                  {t('ops.hist.restore')}
                </button>
              )}
              <button type="button" onClick={() => setPreview(null)} className="ml-auto rounded border border-indigo-400 px-2 py-0.5 hover:bg-indigo-900">
                {t('ops.hist.backToLive')}
              </button>
            </div>
          )}
          {!preview && editMode === 'AMENDMENT' && (
            <div className="flex flex-wrap items-center gap-2 bg-amber-950/70 px-3 py-1.5 text-xs text-amber-100">
              <AlertTriangle className="h-3.5 w-3.5" /> {t('ops.hdr.amendMode')}
              {amendReason && (
                <>
                  <span className="truncate italic text-amber-300">“{amendReason}”</span>
                  <button type="button" onClick={() => setAmendReason(null)} className="ml-auto underline hover:text-white">{t('ops.hdr.newAmendment')}</button>
                </>
              )}
            </div>
          )}
          {!preview && editMode === 'LOCKED' && (
            <div className="flex items-center gap-2 bg-slate-800 px-3 py-1.5 text-xs text-slate-200">
              <Lock className="h-3.5 w-3.5" /> {t('ops.hdr.locked', { status: t(`ops.status.${op.status}`) })}
            </div>
          )}
          {plan.withheld > 0 && (
            <div className="flex items-center gap-2 bg-slate-900 px-3 py-1 text-xs text-slate-400">
              <Info className="h-3.5 w-3.5" /> {t('ops.hdr.withheld', { n: plan.withheld })}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        <Toolbar
          tool={tool} setTool={setTool} palette={template.palette} canEdit={canEdit}
          canUndo={canEdit && history.current.canUndo} canRedo={canEdit && history.current.canRedo}
          undoLabel={history.current.undoLabel} redoLabel={history.current.redoLabel}
          onUndo={() => void undo()} onRedo={() => void redo()}
        />

        <div className="relative min-w-0 flex-1">
          <OpsMap
            handleRef={mapHandle}
            objects={shownObjects}
            redrawNonce={redrawNonce}
            selectedId={selectedId}
            tool={tool}
            editable={selectedEditable}
            phaseFilter={phaseFilter}
            layers={layers}
            baseMap={baseMap}
            ringDistances={[250, 500, 1000, 2000]}
            onSelect={id => { setSelectedId(id); if (id) { setTab('properties'); setPanelOpen(true) } }}
            onCreate={s => void onCreate(s)}
            onGeometryChange={onGeometryChange}
            onCursor={(lat, lng) => { cursorRef.current = { lat, lng }; setCursor({ lat, lng }) }}
            onMeasure={setMeasure}
          />
          <div className="absolute left-3 top-3 z-[1000]">
            <GoTo onGo={(lat, lng) => { mapHandle.current?.flyTo(lat, lng, 16); mapHandle.current?.mark(lat, lng) }} />
          </div>
          {tool.type !== 'select' && (
            <div className="pointer-events-none absolute left-1/2 top-3 z-[1000] -translate-x-1/2 rounded-md bg-slate-950/90 px-3 py-1.5 text-xs text-slate-200 shadow">
              {measure ?? t(hintFor(tool), { name: tool.type === 'place' ? t(SYMBOL_BY_CODE[tool.symbol]?.label ?? 'ops.sym.CUSTOM') : '' })}
            </div>
          )}
          {cursor && (
            <div className="absolute bottom-7 left-1/2 z-[1000] -translate-x-1/2">
              <CursorReadout lat={cursor.lat} lng={cursor.lng} />
            </div>
          )}
        </div>

        {panelOpen && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900">
            <div className="flex border-b border-slate-800">
              {([
                ['properties', Info, 'ops.tab.properties'],
                ['layers', Layers, 'ops.tab.layers'],
                ['checklist', ListChecks, 'ops.tab.checklist'],
                ['history', History, 'ops.tab.history'],
                ['units', Radio, 'trk.units.tab'],
              ] as const).map(([key, Icon, label]) => (
                <button key={key} type="button" onClick={() => setTab(key)} title={t(label)}
                  className={clsx('flex flex-1 items-center justify-center gap-1 px-1 py-2 text-[11px]',
                    tab === key ? 'border-b-2 border-blue-500 text-white' : 'text-slate-400 hover:text-slate-200')}>
                  <Icon className="h-3.5 w-3.5" /><span className="hidden xl:inline">{t(label)}</span>
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {tab === 'properties' && (
                <PropertiesPanel
                  object={selected}
                  phases={plan.phases}
                  institutions={institutions}
                  classifications={meta.classifications}
                  userInstitution={user?.institution ?? ''}
                  editable={selectedEditable}
                  onSave={saveObject}
                  onDelete={() => void deleteSelected()}
                  onDuplicate={duplicateSelected}
                  onCordons={addCordons}
                  onGrid={splitGrid}
                  onRotate={() => selected && mapHandle.current?.toggleRotate(selected.id)}
                  defaultCordon={template.cordon ?? { inner: 100, outer: 300 }}
                />
              )}
              {tab === 'layers' && <LayersPanel layers={layers} setLayers={setLayers} baseMap={baseMap} setBaseMap={setBaseMap} />}
              {tab === 'checklist' && <ChecklistPanel rows={checklistRows} editable={canEdit} onToggle={(k, d) => void toggleChecklist(k, d)} />}
              {tab === 'units' && (
                <UnitsPanel opId={operationId} data={units} onChange={setUnits}
                  onLocate={(lat, lng) => mapHandle.current?.flyTo(lat, lng, 17)} />
              )}
              {tab === 'history' && (
                <HistoryPanel versions={versions} loading={versionsLoading} current={op.plan_version}
                  canRestore={caps.can_edit_operation} onView={v => void viewVersion(v)} onRestore={v => void restoreVersion(v)} />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Phase bar */}
      <div className="flex items-center gap-1 overflow-x-auto border-t border-slate-800 bg-slate-900 px-3 py-1.5">
        <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('ops.phase.label')}</span>
        <button type="button" onClick={() => setPhaseFilter(null)}
          className={clsx('whitespace-nowrap rounded-full px-3 py-1 text-xs', phaseFilter === null ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800')}>
          {t('ops.phase.all')}
        </button>
        {plan.phases.map(ph => (
          <button key={ph.id} type="button" onClick={() => setPhaseFilter(ph.id)}
            className={clsx('whitespace-nowrap rounded-full px-3 py-1 text-xs', phaseFilter === ph.id ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800')}>
            {ph.ord}. {ph.name}
          </button>
        ))}
        {caps.can_edit_operation && !preview && (
          <button type="button" onClick={() => setDialog('phases')} className="ml-2 whitespace-nowrap text-xs text-blue-400 hover:text-blue-300">
            {t('ops.phase.edit')}
          </button>
        )}
      </div>

      {shareOpen && (
        <SharePanel op={op} access={caps.access} selfId={user?.id} onClose={() => setShareOpen(false)} />
      )}
      {reasonAsk && (
        <ReasonDialog title={reasonAsk.title} message={reasonAsk.message} initial={reasonAsk.initial}
          onDone={r => { reasonAsk.resolve(r); setReasonAsk(null) }} />
      )}
      {dialog === 'phases' && (
        <PhasesDialog phases={plan.phases} onClose={() => setDialog(null)}
          onSave={async list => {
            const reason = await opReason()
            if (reason === undefined) return
            if (await runPlanCall(() => opsApi.phases(op.id, list, reason ?? undefined))) {
              setDialog(null)
              if (phaseFilter && !list.some(p => p.id === phaseFilter)) setPhaseFilter(null)
            }
          }} />
      )}
      {dialog === 'details' && (
        <DetailsDialog op={op} institutions={meta.institutions} classifications={meta.classifications}
          onClose={() => setDialog(null)}
          onSave={async v => {
            const reason = await opReason()
            if (reason === undefined) return
            if (await runPlanCall(() => opsApi.update(op.id, { ...v, reason: reason ?? undefined }))) setDialog(null)
          }} />
      )}
    </div>
  )
}

function hintFor(tool: Tool): TranslationKey {
  switch (tool.type) {
    case 'place': return 'ops.hint.place'
    case 'draw': return tool.kind === 'line' ? 'ops.hint.line' : tool.kind === 'circle' ? 'ops.hint.circle' : 'ops.hint.area'
    case 'freehand': return 'ops.hint.freehand'
    case 'text': return 'ops.hint.text'
    case 'measure': return 'ops.hint.measure'
    case 'rings': return 'ops.hint.rings'
    default: return 'ops.hint.place'
  }
}
