'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import {
  intelApi, ENTITY_COLOR, ENTITY_LABEL, CLASSIFICATION_CLS, shortDate,
  type IntelGraphResponse, type SearchHit, type IntelFilters, type GraphNode,
  type QueryKind, type GeoPoint, type EntityType,
} from '@/lib/intel-client'
import { apiErrorMessage } from '@/lib/api'
import { useTranslation } from '@/components/shared/I18nProvider'
import { AsyncButton } from '@/components/shared/AsyncButton'
import { geoIndex, haversineKm, pluralType, type TimePreset } from '@/lib/intel-graph-view'
import {
  subscribe, getWorkspace, getNotes, toggleWorkspace, noteCountByTarget,
  type WorkspaceItem, type InvestigationNote,
} from '@/lib/intel-workspace'
import { SearchPanel } from '@/components/intel/SearchPanel'
import { InvestigationFilters } from '@/components/intel/InvestigationFilters'
import { IntelGraph, type IntelGraphHandle } from '@/components/intel/IntelGraph'
import { IntelTimeline } from '@/components/intel/IntelTimeline'
import { EntityPanel } from '@/components/intel/EntityPanel'
import { CaseBrief } from '@/components/intel/CaseBrief'
import { NodeDetailCard } from '@/components/intel/NodeDetailCard'
import { InsightsPanel } from '@/components/intel/InsightsPanel'
import { WorkspacePanel } from '@/components/intel/WorkspacePanel'
import { ReportBuilder } from '@/components/intel/ReportBuilder'
import type { NodeAction } from '@/components/intel/NodeMenu'
import type { IntelMapHandle } from '@/components/intel/IntelMap'
import {
  Network, MapPin, Clock, LayoutGrid, FileText, FileSearch, Download, Loader2, Lock,
  AlertTriangle, Search as SearchIcon, PanelRightClose, PanelRightOpen,
} from 'lucide-react'
import toast from 'react-hot-toast'
import clsx from 'clsx'

// Leaflet reads `window` at import time, so the map can only load in the browser.
const IntelMap = dynamic(
  () => import('@/components/intel/IntelMap').then(m => m.IntelMap),
  { ssr: false, loading: () => <MapSkeleton /> },
)

// ---------------------------------------------------------------------------
// Intelligence Investigation Workspace.
//
//   Search → Entity summary → Graph | Map | Timeline → Details → Analysis → Report
//
// Two structural decisions drive everything else here:
//
// 1. Progressive disclosure. A search opens at depth 1 — the subject's
//    immediate relationships and nothing more. Going wider is always an
//    explicit act ("Expand Relationships", or expanding one node). That keeps
//    the first screen readable and keeps the server doing bounded work.
//
// 2. Nothing unmounts. Full-screen mode and the view tabs only change CSS, so
//    the graph's layout, the map's pan/zoom, the timeline's filters and the
//    current selection all survive every switch. Conditionally rendering these
//    would reset the investigation each time the operator changed view.
// ---------------------------------------------------------------------------

type View = 'graph' | 'map' | 'timeline' | 'split'
type SidePanel = 'entity' | 'insights' | 'workspace'

const EMPTY_GRAPH: IntelGraphResponse = {
  nodes: [], edges: [], geo: [], timeline: [], correlations: [],
  restricted_count: 0, truncated: false, subject_id: null, generated_at: '',
}

/** Progressive disclosure starts here — spec §4. */
const INITIAL_DEPTH = 1
const MAX_DEPTH = 4

export default function IntelWorkspacePage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading intelligence workspace…
      </div>
    }>
      <IntelWorkspace />
    </Suspense>
  )
}

function IntelWorkspace() {
  const searchParams = useSearchParams()
  const { t } = useTranslation()

  // ── Search ──────────────────────────────────────────────────────────────
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<IntelFilters>({})
  const [timePreset, setTimePreset] = useState<TimePreset>('all')
  const [proximityKm, setProximityKm] = useState<number | null>(null)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [kinds, setKinds] = useState<QueryKind[]>([])
  const [searchTotal, setSearchTotal] = useState(0)
  const [searchRestricted, setSearchRestricted] = useState(0)
  const [searching, setSearching] = useState(false)

  // ── Graph ───────────────────────────────────────────────────────────────
  const [graph, setGraph] = useState<IntelGraphResponse>(EMPTY_GRAPH)
  const [graphLoading, setGraphLoading] = useState(false)
  const [subjectId, setSubjectId] = useState<string | null>(null)
  const [depth, setDepth] = useState(INITIAL_DEPTH)
  const [expanding, setExpanding] = useState<Set<string>>(new Set())

  // ── View state ──────────────────────────────────────────────────────────
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set())
  const [view, setView] = useState<View>('split')
  const [sidePanel, setSidePanel] = useState<SidePanel>('insights')
  const [fullscreen, setFullscreen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [showReport, setShowReport] = useState(false)
  const [entityRefresh, setEntityRefresh] = useState(0)
  // The detail card floats over the canvas; the side drawer keeps the full
  // record. Separate state so dismissing the card does not clear the selection.
  const [cardNodeId, setCardNodeId] = useState<string | null>(null)

  const graphRef = useRef<IntelGraphHandle | null>(null)
  const mapRef = useRef<IntelMapHandle | null>(null)

  // ── Workspace + notes (device-local) ────────────────────────────────────
  const [workspace, setWorkspace] = useState<WorkspaceItem[]>([])
  const [notes, setNotes] = useState<InvestigationNote[]>([])
  useEffect(() => {
    const sync = () => { setWorkspace(getWorkspace()); setNotes(getNotes()) }
    sync()
    return subscribe(sync)
  }, [])

  const workspaceIds = useMemo(() => new Set(workspace.map(i => i.nodeId)), [workspace])
  const noteCounts = useMemo(() => noteCountByTarget(), [notes])

  const subject = useMemo(
    () => graph.nodes.find(n => n.id === subjectId) ?? null,
    [graph.nodes, subjectId],
  )
  const selectedNode = useMemo(
    () => graph.nodes.find(n => n.id === selectedId) ?? null,
    [graph.nodes, selectedId],
  )

  // ── Distance filter, applied to the mapped points (spec §11) ────────────
  const visibleGeo = useMemo(() => {
    if (proximityKm === null || graph.geo.length === 0) return graph.geo
    // Measure from the subject's own recorded location when it has one,
    // otherwise from the first mapped point — a radius has to have a centre,
    // and silently returning everything would misrepresent the filter.
    const centre =
      graph.geo.find(g => g.subject_node_id === subjectId || g.node_id === subjectId) ?? graph.geo[0]
    return graph.geo.filter(g => haversineKm(centre, g) <= proximityKm)
  }, [graph.geo, proximityKm, subjectId])

  const geoByNode = useMemo(() => geoIndex(visibleGeo), [visibleGeo])

  // ── Search ──────────────────────────────────────────────────────────────
  // Searches are fired by a debounce as the operator types, and a search takes long
  // enough that they do not come back in the order they were sent. Without a guard the
  // slower answer to an earlier prefix lands last and replaces the results for what is
  // actually in the box — the operator sees hits that do not match what they typed.
  // Only the most recently issued search may touch state.
  const searchSeq = useRef(0)

  const runSearch = useCallback(async (term: string, f: IntelFilters) => {
    const q = term.trim()
    const seq = ++searchSeq.current
    if (q.length < 2) { setHits([]); setKinds([]); setSearchTotal(0); setSearching(false); return }
    setSearching(true)
    try {
      const { data } = await intelApi.search(q, f)
      if (seq !== searchSeq.current) return
      setHits(data.hits ?? [])
      setKinds(data.kinds ?? [])
      setSearchTotal(data.total ?? 0)
      setSearchRestricted(data.restricted_count ?? 0)
    } catch (e) {
      if (seq !== searchSeq.current) return
      toast.error(apiErrorMessage(e, 'Intelligence search failed.'))
      setHits([]); setKinds([])
    } finally {
      // A superseded request must not clear the spinner the current one is showing.
      if (seq === searchSeq.current) setSearching(false)
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => { void runSearch(query, filters) }, 350)
    return () => clearTimeout(t)
  }, [query, filters, runSearch])

  // ── Graph loading ───────────────────────────────────────────────────────
  const loadGraph = useCallback(async (id: string, d: number, f: IntelFilters) => {
    setGraphLoading(true)
    setSubjectId(id)
    setDepth(d)
    try {
      const { data } = await intelApi.graph({ subject: id, depth: d, filters: f })
      setGraph(data)
      setSelectedId(id)
      setHighlighted(new Set())
      if (data.truncated) {
        toast('Graph size limit reached — expand individual nodes to go further.', { icon: '⚠️' })
      }
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not build the intelligence graph.'))
      setGraph(EMPTY_GRAPH)
    } finally {
      setGraphLoading(false)
    }
  }, [])

  // Deep link: /intel?subject=person:<uuid> or /intel?q=<term>
  useEffect(() => {
    const s = searchParams.get('subject')
    const q = searchParams.get('q')
    if (s) void loadGraph(s, INITIAL_DEPTH, {})
    else if (q) { setQuery(q); void runSearch(q, {}) }
    // Mount only — navigation after this is driven by the UI.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Re-run the graph when filters change, so filters are live (spec §11).
  const filtersKey = JSON.stringify(filters)
  const firstFilterRun = useRef(true)
  useEffect(() => {
    if (firstFilterRun.current) { firstFilterRun.current = false; return }
    if (!subjectId) return
    void loadGraph(subjectId, depth, filters)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey])

  const onSelectHit = (hit: SearchHit) => {
    if (hit.node.restricted) {
      toast.error(hit.node.restricted_reason ?? 'Related record exists but access is restricted.')
      return
    }
    void loadGraph(hit.node.id, INITIAL_DEPTH, filters)
  }

  /** Pull in the next relationship level for the whole graph (spec §4). */
  const expandAll = useCallback(() => {
    if (!subjectId) return
    if (depth >= MAX_DEPTH) {
      toast('Maximum relationship depth reached. Expand individual nodes to go further.', { icon: 'ℹ️' })
      return
    }
    void loadGraph(subjectId, depth + 1, filters)
  }, [subjectId, depth, filters, loadGraph])

  /** Merge one node's expansion into the graph already on screen. */
  const expandNode = useCallback(async (id: string) => {
    if (expanding.has(id)) return
    setExpanding(prev => new Set(prev).add(id))
    try {
      const { data } = await intelApi.expand(id, filters)
      let added = 0
      setGraph(prev => {
        const nodes = new Map(prev.nodes.map(n => [n.id, n]))
        for (const n of data.nodes) if (!nodes.has(n.id)) { nodes.set(n.id, n); added++ }
        const edges = new Map(prev.edges.map(e => [e.id, e]))
        for (const e of data.edges) if (!edges.has(e.id)) edges.set(e.id, e)
        const geo = new Map(prev.geo.map(g => [g.id, g]))
        for (const g of data.geo) if (!geo.has(g.id)) geo.set(g.id, g)
        const timeline = new Map(prev.timeline.map(t => [t.id, t]))
        for (const t of data.timeline) if (!timeline.has(t.id)) timeline.set(t.id, t)
        return {
          ...prev,
          nodes: [...nodes.values()],
          edges: [...edges.values()],
          geo: [...geo.values()],
          timeline: [...timeline.values()].sort((a, b) => a.at.localeCompare(b.at)),
          restricted_count: prev.restricted_count + (data.restricted_count ?? 0),
        }
      })
      toast.success(added
        ? `${added} connected ${added === 1 ? 'entity' : 'entities'} added`
        : 'No further connections found')
      setEntityRefresh(v => v + 1)
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Could not expand this node.'))
    } finally {
      setExpanding(prev => { const n = new Set(prev); n.delete(id); return n })
    }
  }, [expanding, filters])

  // ── Cross-view selection (spec §10) ─────────────────────────────────────
  const selectNode = useCallback((id: string | null) => {
    setSelectedId(id)
    if (id) { setSidePanel('entity'); setCardNodeId(id) }
    else setCardNodeId(null)
  }, [])

  const showOnMap = useCallback((nodeId: string) => {
    const point = visibleGeo.find(g => g.node_id === nodeId || g.subject_node_id === nodeId)
    if (!point) {
      toast('No geographic information is recorded for this entity.', { icon: '📍' })
      return
    }
    if (fullscreen) setFullscreen(false)
    setView(v => (v === 'graph' ? 'split' : v === 'timeline' ? 'split' : v))
    setSelectedId(nodeId)
    // Let the map become visible and re-measure before it is asked to fly.
    setTimeout(() => mapRef.current?.focus(point.id), 120)
  }, [visibleGeo, fullscreen])

  const onSelectMapPoint = (point: GeoPoint) => {
    selectNode(point.subject_node_id ?? point.node_id)
  }

  // ── Node actions (spec §5) ──────────────────────────────────────────────
  const handleNodeAction = useCallback((action: NodeAction, nodeId: string) => {
    const node = graph.nodes.find(n => n.id === nodeId)
    switch (action) {
      case 'details':
        setSelectedId(nodeId); setSidePanel('entity'); setDrawerOpen(true)
        break
      case 'cases':
        graphRef.current?.showOnlyTypes(['person', 'case', 'crime'])
        graphRef.current?.focusNode(nodeId)
        toast('Showing cases and offences only', { icon: '🗂️' })
        break
      case 'persons':
        graphRef.current?.showOnlyTypes(['person', 'case'])
        graphRef.current?.focusNode(nodeId)
        toast('Showing people and their shared cases', { icon: '👥' })
        break
      case 'locations':
        graphRef.current?.showOnlyTypes(['person', 'location', 'crime', 'case'])
        graphRef.current?.focusNode(nodeId)
        toast('Showing locations only', { icon: '📍' })
        break
      case 'timeline':
        if (fullscreen) setFullscreen(false)
        setView('timeline'); setSelectedId(nodeId)
        break
      case 'map':
        showOnMap(nodeId)
        break
      case 'expand':
        void expandNode(nodeId)
        break
      case 'investigate':
        void loadGraph(nodeId, INITIAL_DEPTH, filters)
        break
      case 'workspace':
        if (node) {
          const added = toggleWorkspace({
            nodeId: node.id, type: node.type, label: node.label,
            sublabel: node.sublabel ?? null, subjectId,
          })
          toast.success(added ? 'Added to workspace' : 'Removed from workspace')
        }
        break
      case 'note':
        setSelectedId(nodeId); setSidePanel('workspace'); setDrawerOpen(true)
        break
      case 'report':
        if (nodeId !== subjectId) void loadGraph(nodeId, depth, filters)
        if (fullscreen) setFullscreen(false)
        setShowReport(true)
        break
    }
  }, [graph.nodes, subjectId, depth, filters, fullscreen, expandNode, loadGraph, showOnMap])

  const focusInsight = (nodeIds: string[]) => {
    setHighlighted(new Set(nodeIds))
    if (!fullscreen) setView(v => (v === 'map' || v === 'timeline' ? 'split' : v))
    graphRef.current?.fit()
  }

  // ── Exports ─────────────────────────────────────────────────────────────
  const exportGraph = async (format: 'svg' | 'png') => {
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      const base = `intel-graph-${(subject?.label ?? 'subject').replace(/[^a-zA-Z0-9]/g, '-')}-${stamp}`
      if (format === 'svg') {
        const svg = graphRef.current?.toSVG()
        if (!svg) return
        downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${base}.svg`)
      } else {
        const png = await graphRef.current?.toPNG(2)
        if (!png) return
        downloadDataUrl(png, `${base}.png`)
      }
      toast.success(`Graph exported as ${format.toUpperCase()}`)
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Export failed.'))
    }
  }

  const captureGraph = async () => (await graphRef.current?.toPNG(2)) ?? ''
  const captureMap = async () => (await mapRef.current?.toPNG()) ?? ''

  const graphCaption = subject
    ? `Sentinel intelligence graph — subject: ${subject.label} · level ${depth} · generated ${shortDate(graph.generated_at)}`
    : undefined

  // Body scroll must not run behind the full-screen overlay.
  useEffect(() => {
    if (!fullscreen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [fullscreen])

  const showGraph = view === 'graph' || view === 'split' || fullscreen
  const showMap = !fullscreen && (view === 'map' || view === 'split')
  const showTimeline = !fullscreen && (view === 'timeline' || view === 'split')

  const sideContent = (
    <>
      <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
        <SideTab active={sidePanel === 'entity'} onClick={() => setSidePanel('entity')}>Details</SideTab>
        <SideTab active={sidePanel === 'insights'} onClick={() => setSidePanel('insights')}>
          Insights
        </SideTab>
        <SideTab active={sidePanel === 'workspace'} onClick={() => setSidePanel('workspace')}>
          Workspace{workspace.length > 0 ? ` (${workspace.length})` : ''}
        </SideTab>
      </div>

      <div className="min-h-0 flex-1">
        {sidePanel === 'entity' && (
          selectedId ? (
            <EntityPanel
              nodeId={selectedId}
              filters={filters}
              refreshKey={entityRefresh}
              inWorkspace={workspaceIds.has(selectedId)}
              onClose={() => setSelectedId(null)}
              onAction={handleNodeAction}
              onNavigate={id => {
                if (graph.nodes.some(n => n.id === id)) selectNode(id)
                else void loadGraph(id, INITIAL_DEPTH, filters)
              }}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-6">
              <p className="text-center text-xs text-slate-500">
                Select any node, map marker or timeline entry to inspect it.
              </p>
            </div>
          )
        )}
        {sidePanel === 'insights' && (
          <InsightsPanel
            correlations={graph.correlations}
            nodes={graph.nodes}
            edges={graph.edges}
            geo={visibleGeo}
            subjectId={subjectId}
            proximityKm={proximityKm}
            onFocus={focusInsight}
            onSelectNode={selectNode}
          />
        )}
        {sidePanel === 'workspace' && (
          <WorkspacePanel
            items={workspace}
            notes={notes}
            subjectId={subjectId}
            selectedNode={selectedNode}
            onOpenEntity={id => {
              if (graph.nodes.some(n => n.id === id)) selectNode(id)
              else void loadGraph(id, INITIAL_DEPTH, filters)
            }}
          />
        )}
      </div>
    </>
  )

  return (
    <div
      className={clsx(
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col gap-0 bg-slate-950'
          : 'space-y-4 py-4'
      )}
    >
      {/* Heading */}
      <div className={clsx('flex flex-wrap items-end justify-between gap-3', fullscreen && 'hidden')}>
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold text-white">
            <Network className="h-5 w-5 text-accent-400" />
            {t('intel.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('intel.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* The register of reports already produced. Always reachable — it is
              the reason the workspace no longer needs a sidebar of its own. */}
          <Link
            href="/intel/reports"
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:text-white"
          >
            <FileSearch className="h-3.5 w-3.5" />
            {t('intel.savedReports')}
          </Link>
          {subject && (
            <button
              onClick={() => setShowReport(true)}
              className="on-accent flex items-center gap-1.5 rounded-lg bg-accent-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-accent-600"
            >
              <FileText className="h-3.5 w-3.5" />
              {t('intel.generateReport')}
            </button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className={clsx(fullscreen && 'hidden')}>
        <SearchPanel
          query={query}
          onQueryChange={setQuery}
          onSubmit={() => void runSearch(query, filters)}
          hits={hits}
          kinds={kinds}
          loading={searching}
          total={searchTotal}
          restrictedCount={searchRestricted}
          filters={filters}
          onFiltersChange={setFilters}
          onSelectHit={onSelectHit}
          selectedId={subjectId}
        />
      </div>

      {/* Filters */}
      <div className={clsx((fullscreen || !subject) && 'hidden')}>
        <InvestigationFilters
          filters={filters}
          onFiltersChange={setFilters}
          timePreset={timePreset}
          onTimePresetChange={setTimePreset}
          proximityKm={proximityKm}
          onProximityChange={setProximityKm}
          mappedCount={visibleGeo.length}
        />
      </div>

      {/* Empty / loading states */}
      {!subject && !graphLoading && !fullscreen && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 py-14 text-center">
          <SearchIcon className="mx-auto h-8 w-8 text-slate-700" />
          <p className="mt-3 text-sm font-medium text-slate-400">
            {t('intel.searchPrompt')}
          </p>
          <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-600">
            The graph opens on the subject&apos;s immediate relationships. Expand from there when you
            need to go deeper — connections the system infers rather than confirms are always
            labelled as such.
          </p>
        </div>
      )}

      {graphLoading && !subject && !fullscreen && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900 py-14 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('intel.building')}
        </div>
      )}

      {/* Entity summary */}
      <div className={clsx((fullscreen || !subject) && 'hidden')}>
        {subject && (
          <EntitySummary
            subject={subject}
            graph={graph}
            depth={depth}
            loading={graphLoading}
            onExpandAll={expandAll}
            onCollapse={() => subjectId && void loadGraph(subjectId, Math.max(1, depth - 1), filters)}
          />
        )}
        {/* The same graph, stated in sentences. Placed above the canvas on
            purpose: an officer who does not read node-link diagrams should get
            the answer before being shown the picture, not after giving up on it. */}
        {subject && (
          <CaseBrief
            subject={subject}
            graph={graph}
            depth={depth}
            onExpand={expandAll}
            // Every row in the brief names a node that is already on the canvas, so
            // reading the brief and driving the workspace are the same gesture.
            onSelectNode={selectNode}
          />
        )}
      </div>

      {/* View switcher */}
      <div className={clsx('flex flex-wrap items-center gap-2', (fullscreen || !subject) && 'hidden')}>
        <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
          <ViewTab active={view === 'split'} onClick={() => setView('split')} icon={LayoutGrid}>{t('intel.viewWorkspace')}</ViewTab>
          <ViewTab active={view === 'graph'} onClick={() => setView('graph')} icon={Network}>{t('intel.viewGraph')}</ViewTab>
          <ViewTab active={view === 'map'} onClick={() => setView('map')} icon={MapPin}>{t('intel.viewMap')}</ViewTab>
          <ViewTab active={view === 'timeline'} onClick={() => setView('timeline')} icon={Clock}>{t('intel.viewTimeline')}</ViewTab>
        </div>

        {/* Export the picture on screen. Labelled by what the officer gets, not
            by the file format — "SVG" and "PNG" tell a reader nothing about which
            one to press. The format stays in the tooltip for anyone who cares. */}
        <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
          {/* Rendering a large graph to an image takes long enough to look like
              nothing happened, so the promise is returned rather than discarded
              with `void` — that is what puts the spinner on the button. */}
          <AsyncButton onClick={() => exportGraph('png')} title="Save as a PNG image"
            busyLabel="Saving the picture…"
            className="flex items-center gap-1 rounded px-2 py-1 text-[13px] font-medium text-slate-300 transition hover:bg-slate-800">
            <Download className="h-3 w-3" /> Save picture
          </AsyncButton>
          <AsyncButton onClick={() => exportGraph('svg')} title="Save as an SVG vector file — stays sharp at any size when printed"
            busyLabel="Preparing the file…"
            className="flex items-center gap-1 rounded px-2 py-1 text-[13px] font-medium text-slate-300 transition hover:bg-slate-800">
            <Download className="h-3 w-3" /> For printing
          </AsyncButton>
        </div>

        {highlighted.size > 0 && (
          <button
            onClick={() => setHighlighted(new Set())}
            className="rounded-lg border border-amber-800 bg-amber-950/40 px-2.5 py-1.5 text-[13px] font-medium text-amber-300"
          >
            {highlighted.size} highlighted ✕
          </button>
        )}
        {graph.restricted_count > 0 && (
          <span className="flex items-center gap-1.5 rounded-lg border border-amber-900/60 bg-amber-950/30 px-2.5 py-1.5 text-[13px] text-amber-300/90">
            <Lock className="h-3 w-3" />
            {graph.restricted_count} restricted
          </span>
        )}
        {graph.truncated && (
          <span className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[13px] text-slate-400">
            <AlertTriangle className="h-3 w-3" /> Size limit — expand nodes individually
          </span>
        )}
      </div>

      {/* ── Analytical views ────────────────────────────────────────────── */}
      {/* Never conditionally rendered: hiding with CSS is what preserves the
          graph layout, the map viewport and the timeline filters across every
          view switch and full-screen toggle. */}
      <div
        className={clsx(
          fullscreen
            ? 'flex min-h-0 flex-1'
            : clsx('grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]', !subject && 'hidden')
        )}
      >
        <div className={clsx(fullscreen ? 'min-w-0 flex-1' : 'space-y-4')}>
          <div className={clsx('relative', fullscreen ? 'h-full' : showGraph ? '' : 'hidden')}>
            {/* Node details, over the canvas — see NodeDetailCard for why this
                is a floating white card rather than another drawer. */}
            {cardNodeId && (
              <NodeDetailCard
                nodeId={cardNodeId}
                filters={filters}
                refreshKey={entityRefresh}
                inWorkspace={workspaceIds.has(cardNodeId)}
                onClose={() => setCardNodeId(null)}
                onAction={handleNodeAction}
                onNavigate={selectNode}
                onOpenFull={() => { setSidePanel('entity'); setDrawerOpen(true); setCardNodeId(null) }}
              />
            )}
            <IntelGraph
              ref={graphRef}
              nodes={graph.nodes}
              edges={graph.edges}
              subjectId={subjectId}
              selectedId={selectedId}
              onSelect={selectNode}
              onAction={handleNodeAction}
              expanding={expanding}
              highlighted={highlighted}
              workspaceIds={workspaceIds}
              noteCounts={noteCounts}
              geoByNode={geoByNode}
              fullscreen={fullscreen}
              onToggleFullscreen={() => setFullscreen(v => !v)}
              onExpandAll={expandAll}
              expandingAll={graphLoading}
              depth={depth}
              onShortcut={k => {
                if (fullscreen) setFullscreen(false)
                setView(k === 'map' ? 'map' : 'timeline')
              }}
              height={view === 'graph' ? 700 : 520}
              caption={graphCaption}
            />
          </div>

          <div className={clsx(showMap ? '' : 'hidden')}>
            <IntelMap
              ref={mapRef}
              points={visibleGeo}
              selectedNodeId={selectedId}
              onSelectPoint={onSelectMapPoint}
              height={view === 'map' ? 700 : 420}
              caption={graphCaption}
            />
          </div>

          <div className={clsx(showTimeline ? '' : 'hidden')}>
            <IntelTimeline
              events={graph.timeline}
              selectedNodeId={selectedId}
              onSelectEvent={e => selectNode(e.node_id)}
              height={view === 'timeline' ? 700 : 420}
            />
          </div>
        </div>

        {/* Side panel — a drawer in full screen, a column otherwise */}
        {fullscreen ? (
          <>
            {/* Edge tab, vertically centred: the top-right corner belongs to
                the graph's own zoom and filter controls, and the bottom to its
                status strip. */}
            {/* Edge tab, vertically centred: the top-right corner belongs to
                the graph's own zoom and filter controls, and the bottom to its
                status strip. The offsets mirror the drawer widths below. */}
            <button
              onClick={() => setDrawerOpen(v => !v)}
              className={clsx(
                'absolute top-1/2 z-30 flex -translate-y-1/2 items-center rounded-l-lg border border-r-0 border-slate-700 bg-slate-900/95 px-1 py-3 text-slate-300 backdrop-blur transition hover:border-slate-600 hover:text-white',
                drawerOpen ? 'right-[280px] sm:right-[320px] lg:right-[360px]' : 'right-0'
              )}
              title={drawerOpen ? 'Hide panel' : 'Show panel'}
            >
              {drawerOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
            </button>
            <div className={clsx(
              'flex min-h-0 shrink-0 flex-col gap-2 border-l border-slate-800 bg-slate-950 p-2 transition-all',
              drawerOpen
                ? 'w-[280px] sm:w-[320px] lg:w-[360px]'
                : 'w-0 overflow-hidden border-l-0 p-0'
            )}>
              {drawerOpen && sideContent}
            </div>
          </>
        ) : (
          <div className="flex min-h-[520px] flex-col gap-2">{sideContent}</div>
        )}
      </div>

      {showReport && subject && (
        <ReportBuilder
          subject={subject}
          graph={graph}
          filters={filters}
          depth={depth}
          captureGraph={captureGraph}
          captureMap={captureMap}
          onClose={() => setShowReport(false)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function EntitySummary({ subject, graph, depth, loading, onExpandAll, onCollapse }: {
  subject: GraphNode
  graph: IntelGraphResponse
  depth: number
  loading: boolean
  onExpandAll: () => void
  onCollapse: () => void
}) {
  const counts = useMemo(() => {
    const m = new Map<EntityType, number>()
    for (const n of graph.nodes) {
      if (n.id === subject.id) continue
      m.set(n.type, (m.get(n.type) ?? 0) + 1)
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [graph.nodes, subject.id])

  const institutions = useMemo(() => {
    const s = new Set<string>()
    for (const n of graph.nodes) for (const i of n.institutions) s.add(i)
    return [...s]
  }, [graph.nodes])

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex flex-wrap items-start gap-4">
        <span
          className="on-accent flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-lg font-bold text-slate-950"
          style={{ background: ENTITY_COLOR[subject.type] }}
        >
          {ENTITY_LABEL[subject.type][0]}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-white">{subject.label}</h2>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-slate-400">
              {ENTITY_LABEL[subject.type]}
            </span>
            {subject.classification && (
              <span className={clsx('rounded px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide',
                CLASSIFICATION_CLS[subject.classification] ?? 'bg-slate-800 text-slate-400')}>
                {subject.classification.replace(/_/g, ' ')}
              </span>
            )}
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" />}
          </div>
          {subject.sublabel && (
            <p className="mt-0.5 font-mono text-[13px] text-slate-500">{subject.sublabel}</p>
          )}

          <div className="mt-2 flex flex-wrap gap-1.5">
            {counts.map(([type, count]) => (
              <span key={type} className="flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[12px] text-slate-300">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: ENTITY_COLOR[type] }} />
                {count} {pluralType(type, count)}
              </span>
            ))}
          </div>

          {institutions.length > 1 && (
            <p className="mt-2 text-[13px] text-slate-500">
              Records held by <span className="font-medium text-slate-300">{institutions.join(', ')}</span> —
              filed independently and shown together here.
            </p>
          )}
        </div>

        {/* Progressive disclosure control (spec §4) */}
        <div className="shrink-0">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            How far to look
          </p>
          <div className="flex items-center gap-1">
            <button
              onClick={onCollapse}
              disabled={loading || depth <= 1}
              className="h-7 rounded-lg bg-slate-800 px-2 text-[13px] font-bold text-slate-400 transition hover:bg-slate-700 disabled:opacity-40"
              title="Show fewer levels"
            >
              −
            </button>
            <span className="w-8 text-center text-sm font-bold text-white">{depth}</span>
            <button
              onClick={onExpandAll}
              disabled={loading || depth >= MAX_DEPTH}
              className="h-7 rounded-lg bg-sky-600 px-2 text-[13px] font-bold text-white transition hover:bg-sky-500 disabled:opacity-40"
              title="Expand relationships one more level"
            >
              +
            </button>
          </div>
          <p className="mt-1 max-w-[140px] text-[11px] leading-snug text-slate-600">
            {depth === 1
              ? 'Only what is linked straight to this subject'
              : `Also things linked through ${depth - 1} other ${depth - 1 === 1 ? 'record' : 'records'}`}
          </p>
        </div>
      </div>
    </div>
  )
}

function ViewTab({ active, onClick, icon: Icon, children }: {
  active: boolean; onClick: () => void
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[13px] font-medium transition',
        active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {children}
    </button>
  )
}

function SideTab({ active, onClick, children }: {
  active: boolean; onClick: () => void; children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex-1 rounded px-2 py-1.5 text-[13px] font-medium transition',
        active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-800/60'
      )}
    >
      {children}
    </button>
  )
}

function MapSkeleton() {
  return (
    <div className="flex h-[420px] items-center justify-center rounded-xl border border-slate-800 bg-slate-950">
      <p className="flex items-center gap-2 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading map…
      </p>
    </div>
  )
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  a.click()
}
