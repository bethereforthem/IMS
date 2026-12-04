'use client'

import {
  useCallback, useEffect, useImperativeHandle, useMemo, useReducer, useRef, useState,
  forwardRef,
} from 'react'
import {
  ENTITY_COLOR, ENTITY_LABEL, type GraphNode, type GraphEdge, type EntityType,
} from '@/lib/intel-client'
import {
  relationMeta, nodeSummary, truncate, scoreRelevance, RELEVANCE_THRESHOLD,
  buildClusters, computeLayout, LAYOUTS, pluralType,
  type LayoutKind, type ClusterNode, type Point,
} from '@/lib/intel-graph-view'
import { NodeMenu, type NodeAction } from './NodeMenu'
import {
  Maximize2, Minimize2, Search, Crosshair, RotateCcw, Plus, Minus,
  Sliders, Network, ChevronDown, Keyboard, Loader2,
} from 'lucide-react'
import clsx from 'clsx'
import { useGraphTheme } from '@/lib/chart-theme'

// ---------------------------------------------------------------------------
// Interactive relationship graph.
//
// The design rule throughout: show what matters now, keep everything else one
// deliberate action away. Concretely that means the canvas starts at the
// subject's immediate relationships, repetitive fan-out collapses into "8
// Cases", low-signal entities hide behind one toggle, and every node carries at
// most three short lines. Nothing is deleted from the data — filters, clusters
// and relevance only control what is drawn.
//
// Rendering: SVG with a hand-written force simulation. Positions live in a ref
// and the component re-renders on an animation frame while the layout settles,
// so React never reconciles per-node props each frame. Non-force layouts
// compute fixed coordinates and switch the simulation off entirely.
// ---------------------------------------------------------------------------

export interface IntelGraphHandle {
  toSVG(): string
  toPNG(scale?: number): Promise<string>
  restart(): void
  fit(): void
  focusNode(id: string): void
  /**
   * Narrow the canvas to a set of entity types, answering questions like
   * "show me only this person's cases" without the investigator hunting
   * through the filter panel. Pass null to clear.
   */
  showOnlyTypes(types: EntityType[] | null): void
}

interface Props {
  nodes: GraphNode[]
  edges: GraphEdge[]
  subjectId: string | null
  selectedId: string | null
  onSelect: (id: string | null) => void
  onAction: (action: NodeAction, nodeId: string) => void
  /** Node ids currently being expanded server-side. */
  expanding?: Set<string>
  /** Ids to flag, e.g. the entities named by a selected insight. */
  highlighted?: Set<string>
  /** Node ids collected into the investigation workspace. */
  workspaceIds?: Set<string>
  /** Node id → number of private notes attached. */
  noteCounts?: Map<string, number>
  /** First recorded coordinate per node, for the geographic layout. */
  geoByNode?: Map<string, { lat: number; lng: number }>

  fullscreen: boolean
  onToggleFullscreen: () => void
  /** Pull in the next relationship level for the whole graph. */
  onExpandAll?: () => void
  expandingAll?: boolean
  depth?: number
  /** Bubbled keyboard shortcuts the page owns (map / timeline views). */
  onShortcut?: (key: 'map' | 'timeline') => void

  height?: number
  caption?: string
}

interface Vec { x: number; y: number; vx: number; vy: number; pinned: boolean }

const NODE_R: Record<EntityType, number> = {
  person: 21, case: 19, crime: 18, location: 16, phone: 14, email: 13,
  nid: 13, vehicle: 15, organization: 16, document: 12, officer: 14, event: 15,
}

const NODE_GLYPH: Record<EntityType, string> = {
  person: 'P', case: 'C', crime: '!', location: 'L', phone: 'T', email: '@',
  nid: '#', vehicle: 'V', organization: 'O', document: 'D', officer: 'B', event: 'E',
}

/** Above this many drawn nodes, labels are limited to the ones that matter. */
const LABEL_BUDGET = 90

type Drawable =
  | { kind: 'node'; node: GraphNode; dim: boolean; score: number }
  | { kind: 'cluster'; cluster: ClusterNode; dim: boolean }

export const IntelGraph = forwardRef<IntelGraphHandle, Props>(function IntelGraph({
  nodes, edges, subjectId, selectedId, onSelect, onAction,
  expanding, highlighted, workspaceIds, noteCounts, geoByNode,
  fullscreen, onToggleFullscreen, onExpandAll, expandingAll, depth,
  onShortcut, height = 560, caption,
}, ref) {
  // SVG presentation attributes do not resolve CSS variables, so every colour
  // the graph paints is selected here instead of in the stylesheet.
  const gt = useGraphTheme()
  const svgRef = useRef<SVGSVGElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const posRef = useRef<Map<string, Vec>>(new Map())
  const alphaRef = useRef(1)
  const rafRef = useRef<number | null>(null)
  const sizeRef = useRef({ w: 900, h: height })

  const [, tick] = useReducer((x: number) => x + 1, 0)
  const [transform, setTransform] = useState({ k: 1, x: 0, y: 0 })

  // View controls
  const [layout, setLayout] = useState<LayoutKind>('force')
  const [relevantOnly, setRelevantOnly] = useState(true)
  const [showInferred, setShowInferred] = useState(true)
  const [hiddenTypes, setHiddenTypes] = useState<Set<EntityType>>(new Set())
  const [hiddenRelations, setHiddenRelations] = useState<Set<string>>(new Set())
  const [hiddenNodes, setHiddenNodes] = useState<Set<string>>(new Set())
  const [expandedClusters, setExpandedClusters] = useState<Set<string>>(new Set())
  const [focusId, setFocusId] = useState<string | null>(null)
  const [graphQuery, setGraphQuery] = useState('')
  const [panelOpen, setPanelOpen] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [hoverEdge, setHoverEdge] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null)

  const dragRef = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null)
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null)

  // ── Relevance ───────────────────────────────────────────────────────────
  const relevance = useMemo(
    () => scoreRelevance({ nodes, edges, subjectId }),
    [nodes, edges, subjectId],
  )

  // ── Build the drawn graph ───────────────────────────────────────────────
  const {
    drawables, visibleEdges, clusters, hiddenCount, labelBudgetActive, nodeById,
  } = useMemo(() => {
    const byId = new Map(nodes.map(n => [n.id, n]))

    const edgeAllowed = (e: GraphEdge) =>
      !hiddenRelations.has(e.type) && (showInferred || e.confidence === 'DIRECT')

    // 1. Node-level filters. The subject and the current selection are never
    //    filtered out — losing the thing you are looking at to a filter is
    //    disorienting and always reads as a bug.
    const protectedIds = new Set<string>([subjectId, selectedId].filter(Boolean) as string[])
    const keep = (n: GraphNode): boolean => {
      if (protectedIds.has(n.id)) return true
      if (hiddenNodes.has(n.id)) return false
      if (hiddenTypes.has(n.type)) return false
      if (workspaceIds?.has(n.id)) return true
      if (relevantOnly && (relevance.get(n.id) ?? 0) < RELEVANCE_THRESHOLD) return false
      return true
    }

    let survivors = nodes.filter(keep)
    let survivorIds = new Set(survivors.map(n => n.id))
    let liveEdges = edges.filter(e => edgeAllowed(e) && survivorIds.has(e.source) && survivorIds.has(e.target))

    // 2. Focus mode — the selected entity plus what it touches directly.
    if (focusId && survivorIds.has(focusId)) {
      const near = new Set<string>([focusId])
      for (const e of liveEdges) {
        if (e.source === focusId) near.add(e.target)
        if (e.target === focusId) near.add(e.source)
      }
      survivors = survivors.filter(n => near.has(n.id))
      survivorIds = new Set(survivors.map(n => n.id))
      liveEdges = liveEdges.filter(e => survivorIds.has(e.source) && survivorIds.has(e.target))
    }

    // 3. Cluster repetitive leaves.
    const { clusters: built, clusteredNodeIds } = buildClusters(survivors, liveEdges, {
      expanded: expandedClusters,
      subjectId,
    })

    const finalNodes = survivors.filter(n => !clusteredNodeIds.has(n.id))
    const finalIds = new Set(finalNodes.map(n => n.id))

    // Edges among the nodes that stayed, plus one edge per cluster.
    const keptEdges = liveEdges.filter(e => finalIds.has(e.source) && finalIds.has(e.target))
    const clusterEdges: GraphEdge[] = built
      .filter(c => finalIds.has(c.parentId))
      .map(c => {
        const sample = liveEdges.find(
          e => (e.source === c.parentId || e.target === c.parentId) &&
               c.memberIds.includes(e.source === c.parentId ? e.target : e.source) &&
               e.type === c.edgeType
        )
        return {
          id: `edge:${c.id}`,
          source: c.parentId,
          target: c.id,
          type: c.edgeType,
          label: relationMeta(c.edgeType).short,
          confidence: sample?.confidence ?? 'DIRECT',
          basis: `${c.memberIds.length} ${pluralType(c.childType, c.memberIds.length).toLowerCase()} grouped for readability — open the group to see each one`,
          provenance: sample?.provenance ?? {
            source_table: '', source_id: '', record_type: 'Grouped relationships',
          },
        } as GraphEdge
      })

    // 4. Search inside the graph dims rather than removes, so context survives.
    const q = graphQuery.trim().toLowerCase()
    const matches = (n: GraphNode) =>
      !q ||
      n.label.toLowerCase().includes(q) ||
      (n.sublabel ?? '').toLowerCase().includes(q) ||
      Object.values(n.properties).some(v => v !== null && String(v).toLowerCase().includes(q))

    const items: Drawable[] = [
      ...finalNodes.map(node => ({
        kind: 'node' as const, node, dim: !!q && !matches(node), score: relevance.get(node.id) ?? 0,
      })),
      ...built.filter(c => finalIds.has(c.parentId)).map(cluster => ({
        kind: 'cluster' as const, cluster, dim: !!q,
      })),
    ]

    return {
      drawables: items,
      visibleEdges: [...keptEdges, ...clusterEdges],
      clusters: built,
      hiddenCount: nodes.length - finalNodes.length,
      labelBudgetActive: items.length > LABEL_BUDGET,
      nodeById: byId,
    }
  }, [
    nodes, edges, hiddenTypes, hiddenRelations, hiddenNodes, showInferred,
    relevantOnly, relevance, focusId, expandedClusters, subjectId, selectedId,
    graphQuery, workspaceIds,
  ])

  const drawableIds = useMemo(
    () => drawables.map(d => (d.kind === 'node' ? d.node.id : d.cluster.id)),
    [drawables],
  )
  const drawableKey = useMemo(() => drawableIds.join('|'), [drawableIds])

  // ── Legend data ─────────────────────────────────────────────────────────
  const relationGroups = useMemo(() => {
    const map = new Map<string, { type: string; label: string; count: number; confidence: string }>()
    for (const e of edges) {
      const prev = map.get(e.type)
      if (prev) prev.count++
      else map.set(e.type, {
        type: e.type, label: relationMeta(e.type).label, count: 1, confidence: e.confidence,
      })
    }
    return [...map.values()].sort((a, b) => b.count - a.count)
  }, [edges])

  const presentTypes = useMemo(() => {
    const counts = new Map<EntityType, number>()
    for (const n of nodes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [nodes])

  // ── Seeding + fixed layouts ─────────────────────────────────────────────
  const applyFixedLayout = useCallback((kind: Exclude<LayoutKind, 'force'>) => {
    const { w, h } = sizeRef.current
    const items = drawables.map(d => d.kind === 'node'
      ? {
          id: d.node.id, type: d.node.type, degree: d.node.degree ?? 1,
          date: d.node.first_seen ?? d.node.last_seen ?? null,
        }
      : {
          id: d.cluster.id, type: d.cluster.childType, degree: d.cluster.degree, date: null,
        })
    const points = computeLayout(kind, items, { w, h }, subjectId, geoByNode)
    const pos = posRef.current
    for (const [id, p] of points) {
      const existing = pos.get(id)
      if (existing) { existing.x = p.x; existing.y = p.y; existing.vx = 0; existing.vy = 0; existing.pinned = true }
      else pos.set(id, { x: p.x, y: p.y, vx: 0, vy: 0, pinned: true })
    }
    tick()
  }, [drawables, subjectId, geoByNode])

  useEffect(() => {
    const pos = posRef.current
    const { w, h } = sizeRef.current

    // Drop positions for entities no longer drawn so a new search starts clean.
    const live = new Set(drawableIds)
    for (const id of [...pos.keys()]) if (!live.has(id)) pos.delete(id)

    if (layout !== 'force') { applyFixedLayout(layout); return }

    let seeded = false
    const count = drawables.length || 1
    drawables.forEach((d, i) => {
      const id = d.kind === 'node' ? d.node.id : d.cluster.id
      if (pos.has(id)) return
      seeded = true
      if (id === subjectId) { pos.set(id, { x: w / 2, y: h / 2, vx: 0, vy: 0, pinned: false }); return }
      // Seed on a ring whose radius grows with hop distance, so the very first
      // frame already reads as "subject in the middle" rather than a hairball.
      const deg = d.kind === 'node' ? (d.node.degree ?? 1) : d.cluster.degree
      const radius = Math.min(w, h) * 0.17 * (deg + 1)
      const angle = (i / count) * Math.PI * 2 + deg * 0.7
      pos.set(id, {
        x: w / 2 + Math.cos(angle) * radius,
        y: h / 2 + Math.sin(angle) * radius,
        vx: 0, vy: 0, pinned: false,
      })
    })
    if (seeded) { alphaRef.current = 1; startLoop() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawableKey, layout])

  // ── Force simulation ────────────────────────────────────────────────────
  const step = useCallback(() => {
    if (layout !== 'force') return 0
    const pos = posRef.current
    const { w, h } = sizeRef.current
    const alpha = alphaRef.current
    if (drawables.length === 0) return 0

    const ids = drawableIds
    const cx = w / 2, cy = h / 2

    // Repulsion. O(n²) is acceptable at the node counts this view draws (the
    // API caps the graph and clustering cuts it further); a quadtree would add
    // complexity for no perceptible gain here.
    for (let i = 0; i < ids.length; i++) {
      const a = pos.get(ids[i])
      if (!a) continue
      for (let j = i + 1; j < ids.length; j++) {
        const b = pos.get(ids[j])
        if (!b) continue
        let dx = b.x - a.x, dy = b.y - a.y
        let d2 = dx * dx + dy * dy
        if (d2 === 0) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 0.25 }
        if (d2 > 90000) continue
        const d = Math.sqrt(d2)
        const force = (5600 * alpha) / d2
        const fx = (dx / d) * force, fy = (dy / d) * force
        a.vx -= fx; a.vy -= fy
        b.vx += fx; b.vy += fy
      }
    }

    for (const e of visibleEdges) {
      const a = pos.get(e.source), b = pos.get(e.target)
      if (!a || !b) continue
      const dx = b.x - a.x, dy = b.y - a.y
      const d = Math.sqrt(dx * dx + dy * dy) || 1
      const rest = e.confidence === 'DIRECT' ? 120 : 152
      const k = (e.confidence === 'DIRECT' ? 0.045 : 0.03) * alpha
      const force = (d - rest) * k
      const fx = (dx / d) * force, fy = (dy / d) * force
      a.vx += fx; a.vy += fy
      b.vx -= fx; b.vy -= fy
    }

    for (const id of ids) {
      const p = pos.get(id)
      if (!p) continue
      const g = id === subjectId ? 0.06 : 0.012
      p.vx += (cx - p.x) * g * alpha
      p.vy += (cy - p.y) * g * alpha
    }

    let motion = 0
    for (const id of ids) {
      const p = pos.get(id)
      if (!p || p.pinned) continue
      p.vx *= 0.82; p.vy *= 0.82
      p.x += p.vx; p.y += p.vy
      motion += Math.abs(p.vx) + Math.abs(p.vy)
    }

    alphaRef.current = Math.max(0, alpha * 0.985)
    return motion
  }, [layout, drawables.length, drawableIds, visibleEdges, subjectId])

  const startLoop = useCallback(() => {
    if (rafRef.current !== null) return
    const loop = () => {
      const motion = step()
      tick()
      if (layout === 'force' && (alphaRef.current > 0.004 || motion > 0.6 || dragRef.current)) {
        rafRef.current = requestAnimationFrame(loop)
      } else if (dragRef.current) {
        rafRef.current = requestAnimationFrame(loop)
      } else {
        rafRef.current = null
      }
    }
    rafRef.current = requestAnimationFrame(loop)
  }, [step, layout])

  useEffect(() => {
    startLoop()
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [startLoop])

  // ── Size tracking ───────────────────────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect
      if (!r || r.width === 0) return
      const prev = sizeRef.current
      sizeRef.current = { w: r.width, h: r.height }
      // Entering or leaving full screen changes the canvas dramatically —
      // re-settle the layout so the graph uses the space it now has.
      if (Math.abs(prev.w - r.width) > 80 || Math.abs(prev.h - r.height) > 80) {
        if (layout === 'force') { alphaRef.current = Math.max(alphaRef.current, 0.35); startLoop() }
        else applyFixedLayout(layout)
      }
    })
    ro.observe(el)
    const rect = el.getBoundingClientRect()
    if (rect.width) sizeRef.current = { w: rect.width, h: rect.height }
    return () => ro.disconnect()
  }, [layout, startLoop, applyFixedLayout])

  // ── Zoom / fit / pan ────────────────────────────────────────────────────
  const fit = useCallback(() => {
    const pos = posRef.current
    if (drawableIds.length === 0) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const id of drawableIds) {
      const p = pos.get(id)
      if (!p) continue
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    }
    if (!isFinite(minX)) return
    // Generous padding so labels below the outermost nodes are not clipped.
    const pad = 90
    const { w, h } = sizeRef.current
    const k = Math.min(2.2, Math.max(0.12, Math.min(
      w / Math.max(1, maxX - minX + pad * 2),
      h / Math.max(1, maxY - minY + pad * 2),
    )))
    setTransform({
      k,
      x: w / 2 - ((minX + maxX) / 2) * k,
      y: h / 2 - ((minY + maxY) / 2) * k,
    })
  }, [drawableIds])

  const zoomBy = useCallback((factor: number) => {
    setTransform(t => {
      const { w, h } = sizeRef.current
      const k = Math.min(4, Math.max(0.1, t.k * factor))
      return { k, x: w / 2 - ((w / 2 - t.x) / t.k) * k, y: h / 2 - ((h / 2 - t.y) / t.k) * k }
    })
  }, [])

  const centreOn = useCallback((id: string, zoom?: number) => {
    const p = posRef.current.get(id)
    if (!p) return
    const { w, h } = sizeRef.current
    setTransform(t => {
      const k = zoom ?? Math.max(t.k, 0.9)
      return { k, x: w / 2 - p.x * k, y: h / 2 - p.y * k }
    })
  }, [])

  const resetView = useCallback(() => {
    setFocusId(null)
    setGraphQuery('')
    setHiddenNodes(new Set())
    setHiddenTypes(new Set())
    setHiddenRelations(new Set())
    setExpandedClusters(new Set())
    setShowInferred(true)
    for (const p of posRef.current.values()) p.pinned = false
    if (layout === 'force') { alphaRef.current = 1; startLoop() }
    else applyFixedLayout(layout)
    setTimeout(fit, 60)
  }, [layout, startLoop, applyFixedLayout, fit])

  const onWheel = useCallback((e: React.WheelEvent) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const mx = e.clientX - rect.left, my = e.clientY - rect.top
    setTransform(t => {
      const k = Math.min(4, Math.max(0.1, t.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)))
      return { k, x: mx - ((mx - t.x) / t.k) * k, y: my - ((my - t.y) / t.k) * k }
    })
  }, [])

  // ── Pointer interaction ─────────────────────────────────────────────────
  const toGraphCoords = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return {
      x: (clientX - rect.left - transform.x) / transform.k,
      y: (clientY - rect.top - transform.y) / transform.k,
    }
  }

  const onNodePointerDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    const p = posRef.current.get(id)
    if (!p) return
    const g = toGraphCoords(e.clientX, e.clientY)
    dragRef.current = { id, dx: p.x - g.x, dy: p.y - g.y, moved: false }
    p.pinned = true
    if (layout === 'force') alphaRef.current = Math.max(alphaRef.current, 0.3)
    startLoop()
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (dragRef.current) {
      const { id, dx, dy } = dragRef.current
      const p = posRef.current.get(id)
      if (p) {
        const g = toGraphCoords(e.clientX, e.clientY)
        if (Math.abs(p.x - (g.x + dx)) > 1 || Math.abs(p.y - (g.y + dy)) > 1) dragRef.current.moved = true
        p.x = g.x + dx; p.y = g.y + dy; p.vx = 0; p.vy = 0
      }
      tick()
      return
    }
    if (panRef.current) {
      const { x, y, tx, ty } = panRef.current
      setTransform(t => ({ ...t, x: tx + (e.clientX - x), y: ty + (e.clientY - y) }))
    }
  }

  const endPointer = () => {
    // Released nodes stay put — investigators arrange a chart deliberately and
    // a spring that snaps it back is actively unhelpful.
    dragRef.current = null
    panRef.current = null
  }

  const openMenuFor = (id: string, clientX: number, clientY: number) => {
    const rect = wrapRef.current?.getBoundingClientRect()
    setMenu({
      nodeId: id,
      x: clientX - (rect?.left ?? 0),
      y: clientY - (rect?.top ?? 0),
    })
  }

  const handleNodeClick = (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (dragRef.current?.moved) return
    onSelect(id)
    openMenuFor(id, e.clientX, e.clientY)
  }

  const toggleSet = <T,>(setter: React.Dispatch<React.SetStateAction<Set<T>>>, value: T) => {
    setter(prev => {
      const next = new Set(prev)
      if (next.has(value)) next.delete(value)
      else next.add(value)
      return next
    })
  }

  // ── Node menu actions handled locally ───────────────────────────────────
  const handleAction = (action: NodeAction, nodeId: string) => {
    setMenu(null)
    switch (action) {
      case 'focus':
        setFocusId(nodeId)
        setTimeout(() => { centreOn(nodeId, 1); fit() }, 30)
        return
      case 'hide':
        setHiddenNodes(prev => new Set(prev).add(nodeId))
        if (selectedId === nodeId) onSelect(null)
        return
      case 'centre':
        centreOn(nodeId)
        return
      default:
        onAction(action, nodeId)
    }
  }

  // ── Search within the graph (spec §15) ──────────────────────────────────
  const runGraphSearch = useCallback(() => {
    const q = graphQuery.trim().toLowerCase()
    if (!q) return
    const hit = drawables.find(d => {
      if (d.kind !== 'node') return false
      return d.node.label.toLowerCase().includes(q) ||
        (d.node.sublabel ?? '').toLowerCase().includes(q)
    })
    if (hit && hit.kind === 'node') {
      onSelect(hit.node.id)
      centreOn(hit.node.id, Math.max(transform.k, 1))
    }
  }, [graphQuery, drawables, onSelect, centreOn, transform.k])

  // ── Keyboard shortcuts (spec §23) ───────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Never hijack typing. Shortcuts are for the canvas, not for the fields.
      const target = e.target as HTMLElement | null
      const typing = !!target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable
      )

      if (e.key === 'Escape') {
        if (menu) { setMenu(null); return }
        if (typing) { (target as HTMLInputElement).blur(); return }
        if (focusId) { setFocusId(null); return }
        if (fullscreen) { onToggleFullscreen(); return }
        onSelect(null)
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return

      switch (e.key.toLowerCase()) {
        case 'f': e.preventDefault(); onToggleFullscreen(); break
        case 'g': e.preventDefault(); fit(); break
        case '+': case '=': e.preventDefault(); zoomBy(1.25); break
        case '-': case '_': e.preventDefault(); zoomBy(1 / 1.25); break
        case 'r': e.preventDefault(); resetView(); break
        case 's': case '/': e.preventDefault(); setPanelOpen(true); setTimeout(() => searchRef.current?.focus(), 30); break
        case 'm': onShortcut?.('map'); break
        case 't': onShortcut?.('timeline'); break
        case 'enter': if (selectedId) onAction('details', selectedId); break
        case '?': setShowShortcuts(v => !v); break
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [
    fullscreen, onToggleFullscreen, fit, zoomBy, resetView, focusId, menu,
    selectedId, onAction, onSelect, onShortcut,
  ])

  // ── Export ──────────────────────────────────────────────────────────────
  const buildStandaloneSVG = useCallback((): string => {
    const svg = svgRef.current
    if (!svg) return ''
    const clone = svg.cloneNode(true) as SVGSVGElement
    const { w, h } = sizeRef.current
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(Math.round(w)))
    clone.setAttribute('height', String(Math.round(h)))
    clone.setAttribute('viewBox', `0 0 ${Math.round(w)} ${Math.round(h)}`)
    // The live SVG is transparent over a Tailwind background; an exported file
    // has no page behind it, so paint one in.
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('width', '100%')
    bg.setAttribute('height', '100%')
    bg.setAttribute('fill', gt.bg)
    clone.insertBefore(bg, clone.firstChild)
    return new XMLSerializer().serializeToString(clone)
  }, [gt])

  useImperativeHandle(ref, () => ({
    toSVG: buildStandaloneSVG,
    async toPNG(scale = 2) {
      const source = buildStandaloneSVG()
      if (!source) return ''
      const { w, h } = sizeRef.current
      const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image()
          i.onload = () => resolve(i)
          i.onerror = () => reject(new Error('Could not rasterise the graph'))
          i.src = url
        })
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(w * scale)
        canvas.height = Math.round(h * scale)
        const g = canvas.getContext('2d')
        if (!g) return ''
        g.fillStyle = gt.bg
        g.fillRect(0, 0, canvas.width, canvas.height)
        g.drawImage(img, 0, 0, canvas.width, canvas.height)
        return canvas.toDataURL('image/png')
      } finally {
        URL.revokeObjectURL(url)
      }
    },
    restart() {
      for (const p of posRef.current.values()) p.pinned = false
      if (layout === 'force') { alphaRef.current = 1; startLoop() } else applyFixedLayout(layout)
    },
    fit,
    focusNode(id: string) { onSelect(id); centreOn(id, 1) },
    showOnlyTypes(types: EntityType[] | null) {
      if (!types) { setHiddenTypes(new Set()); return }
      const keep = new Set(types)
      setHiddenTypes(new Set(
        (Object.keys(NODE_R) as EntityType[]).filter(t => !keep.has(t))
      ))
    },
  }), [buildStandaloneSVG, fit, startLoop, layout, applyFixedLayout, centreOn, onSelect, gt])

  // ── Render helpers ──────────────────────────────────────────────────────
  const pos = posRef.current
  const neighbourIds = useMemo(() => {
    if (!selectedId) return null
    const s = new Set<string>([selectedId])
    for (const e of visibleEdges) {
      if (e.source === selectedId) s.add(e.target)
      if (e.target === selectedId) s.add(e.source)
    }
    return s
  }, [selectedId, visibleEdges])

  const menuNode = menu ? nodeById.get(menu.nodeId) ?? null : null

  const showLabel = (id: string, score: number): boolean => {
    if (!labelBudgetActive) return transform.k > 0.42
    if (transform.k > 1.1) return true
    return id === subjectId || id === selectedId || score >= 55
  }

  return (
    <div
      ref={wrapRef}
      className={clsx(
        'relative overflow-hidden border border-slate-800 bg-slate-950',
        fullscreen ? 'h-full w-full rounded-none' : 'w-full rounded-xl',
      )}
      style={fullscreen ? undefined : { height }}
    >
      {/* ── Top bar ───────────────────────────────────────────────────── */}
      <div className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 bg-slate-900/90 px-2 py-1.5 backdrop-blur">
        <button
          onClick={onToggleFullscreen}
          className={clsx(
            'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition',
            fullscreen
              ? 'bg-slate-700 text-white hover:bg-slate-600'
              : 'bg-sky-600 text-white hover:bg-sky-500'
          )}
          title={fullscreen ? 'Exit full screen (Esc)' : 'Full screen (F)'}
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {fullscreen ? 'Exit Full Screen' : 'Full Screen'}
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-slate-500" />
          <input
            ref={searchRef}
            value={graphQuery}
            onChange={e => setGraphQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') runGraphSearch() }}
            placeholder="Find in graph…"
            className="w-40 rounded-lg border border-slate-700 bg-slate-800 py-1 pl-7 pr-2 text-[13px] text-slate-200 placeholder-slate-500 outline-none focus:border-sky-600 sm:w-48"
          />
        </div>

        <button
          onClick={() => setRelevantOnly(v => !v)}
          className={clsx(
            'rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition',
            relevantOnly
              ? 'border-sky-700 bg-sky-950 text-sky-300'
              : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600'
          )}
          title="Switch between the connections most likely to matter and every connection on file"
        >
          {/* "Relevant only / Everything" named a setting; these name what you
              are looking at, which is what the reader needs to know. */}
          {relevantOnly ? 'Most important' : 'Showing everything'}
        </button>

        <LayoutPicker value={layout} onChange={setLayout} />

        <button
          onClick={() => setPanelOpen(v => !v)}
          className={clsx(
            'flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition',
            panelOpen || hiddenTypes.size || hiddenRelations.size
              ? 'border-sky-700 bg-sky-950 text-sky-300'
              : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600'
          )}
        >
          <Sliders className="h-3 w-3" /> Filters
          {(hiddenTypes.size + hiddenRelations.size) > 0 && (
            <span className="rounded bg-sky-800 px-1 text-[11px] font-bold text-white">
              {hiddenTypes.size + hiddenRelations.size}
            </span>
          )}
        </button>

        {onExpandAll && (
          <button
            onClick={onExpandAll}
            disabled={expandingAll}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[13px] font-medium text-slate-300 transition hover:border-slate-600 disabled:opacity-50"
            title="Pull in the next level of relationships"
          >
            {expandingAll
              ? <Loader2 className="h-3 w-3 animate-spin" />
              : <Network className="h-3 w-3" />}
            Expand Relationships
            {depth !== undefined && <span className="text-slate-500">· L{depth}</span>}
          </button>
        )}

        {focusId && (
          <button
            onClick={() => setFocusId(null)}
            className="rounded-lg border border-amber-700 bg-amber-950/80 px-2.5 py-1.5 text-[13px] font-medium text-amber-300"
          >
            Focused: {truncate(nodeById.get(focusId)?.label ?? 'entity', 18)} ✕
          </button>
        )}

        <div className="ml-auto flex items-center gap-1">
          <IconBtn onClick={() => zoomBy(1.25)} title="Zoom in (+)"><Plus className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn onClick={() => zoomBy(1 / 1.25)} title="Zoom out (−)"><Minus className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn onClick={fit} title="Fit graph (G)"><Crosshair className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn onClick={resetView} title="Reset view (R)"><RotateCcw className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn onClick={() => setShowShortcuts(v => !v)} title="Keyboard shortcuts (?)">
            <Keyboard className="h-3.5 w-3.5" />
          </IconBtn>
        </div>
      </div>

      {/* ── Filter panel ──────────────────────────────────────────────── */}
      {panelOpen && (
        <div className="absolute right-2 top-12 z-20 max-h-[calc(100%-5rem)] w-60 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900/95 p-2.5 backdrop-blur">
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Entity types</p>
          <div className="mb-3 space-y-0.5">
            {presentTypes.map(([type, count]) => (
              <button
                key={type}
                onClick={() => toggleSet(setHiddenTypes, type)}
                className={clsx(
                  'flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12px] transition hover:bg-slate-800',
                  hiddenTypes.has(type) && 'opacity-35'
                )}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: ENTITY_COLOR[type] }} />
                <span className="flex-1 truncate text-slate-300">{ENTITY_LABEL[type]}</span>
                <span className="font-mono text-slate-500">{count}</span>
              </button>
            ))}
          </div>

          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Relationships</p>
          <div className="space-y-0.5">
            {relationGroups.map(r => (
              <div key={r.type} className="flex items-center gap-1">
                <button
                  onClick={() => toggleSet(setHiddenRelations, r.type)}
                  className={clsx(
                    'flex flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12px] transition hover:bg-slate-800',
                    hiddenRelations.has(r.type) && 'opacity-35'
                  )}
                >
                  <span className={clsx(
                    'h-0 w-3 shrink-0 border-t',
                    r.confidence === 'DIRECT' ? 'border-slate-400' : 'border-dashed border-amber-500'
                  )} />
                  <span className="flex-1 truncate text-slate-300">{r.label}</span>
                  <span className="font-mono text-slate-500">{r.count}</span>
                </button>
              </div>
            ))}
          </div>

          <label className="mt-3 flex items-center gap-2 border-t border-slate-800 pt-2 text-[12px] text-slate-300">
            <input
              type="checkbox"
              checked={showInferred}
              onChange={e => setShowInferred(e.target.checked)}
              className="h-3 w-3 accent-amber-500"
            />
            Show potential relationships
          </label>

          <div className="mt-2 space-y-1 border-t border-slate-800 pt-2 text-[11px] text-slate-500">
            <p className="flex items-center gap-1.5"><span className="h-0 w-4 border-t border-slate-400" /> Confirmed by a record</p>
            <p className="flex items-center gap-1.5"><span className="h-0 w-4 border-t border-dashed border-amber-500" /> Potential — needs verification</p>
            <p className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full border border-dashed border-slate-500" /> Access restricted</p>
          </div>
        </div>
      )}

      {/* ── Shortcuts card ────────────────────────────────────────────── */}
      {showShortcuts && (
        <div className="absolute left-1/2 top-16 z-30 w-72 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900/97 p-3 backdrop-blur">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[13px] font-bold text-white">Keyboard shortcuts</p>
            <button onClick={() => setShowShortcuts(false)} className="text-slate-500 hover:text-white">✕</button>
          </div>
          <dl className="space-y-1 text-[12px]">
            {[
              ['F', 'Full screen / exit'], ['Esc', 'Exit full screen, focus or menu'],
              ['+ / −', 'Zoom in / out'], ['G', 'Fit graph'], ['R', 'Reset view'],
              ['S or /', 'Search in graph'], ['M', 'Map view'], ['T', 'Timeline view'],
              ['Enter', 'Open selected entity'], ['?', 'This card'],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center gap-2">
                <dt className="w-16 shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-center font-mono text-slate-300">{k}</dt>
                <dd className="text-slate-400">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 border-t border-slate-800 pt-2 text-[11px] text-slate-600">
            Shortcuts are ignored while typing in any field.
          </p>
        </div>
      )}

      {/* ── Canvas ────────────────────────────────────────────────────── */}
      <svg
        ref={svgRef}
        className="h-full w-full touch-none select-none"
        style={{ cursor: panRef.current ? 'grabbing' : 'grab' }}
        onWheel={onWheel}
        onPointerDown={e => { panRef.current = { x: e.clientX, y: e.clientY, tx: transform.x, ty: transform.y } }}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerLeave={endPointer}
        onClick={e => { if (e.target === svgRef.current) { onSelect(null); setMenu(null) } }}
      >
        <defs>
          <marker id="ig-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={gt.arrow} />
          </marker>
          <marker id="ig-arrow-inferred" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#b45309" />
          </marker>
        </defs>

        <g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
          {/* Edges */}
          {visibleEdges.map(e => {
            const a = pos.get(e.source), b = pos.get(e.target)
            if (!a || !b) return null
            const active = hoverEdge === e.id ||
              (neighbourIds !== null && (e.source === selectedId || e.target === selectedId))
            const inferred = e.confidence === 'INFERRED'
            const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
            const meta = relationMeta(e.type)
            return (
              <g key={e.id}>
                <line
                  x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  stroke={active ? (inferred ? gt.edgeInferredActive : gt.edgeActive) : (inferred ? gt.edgeInferred : gt.edge)}
                  strokeWidth={active ? 2 : 1.2}
                  strokeDasharray={inferred ? '5 4' : undefined}
                  markerEnd={inferred ? 'url(#ig-arrow-inferred)' : 'url(#ig-arrow)'}
                  opacity={neighbourIds !== null && !active ? 0.22 : 0.8}
                />
                <line
                  x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  stroke="transparent" strokeWidth={14}
                  onPointerEnter={() => setHoverEdge(e.id)}
                  onPointerLeave={() => setHoverEdge(h => h === e.id ? null : h)}
                  style={{ cursor: 'help' }}
                />
                {active && transform.k > 0.45 && (
                  <text
                    x={mx} y={my - 5} textAnchor="middle" className="pointer-events-none"
                    fontSize={10} fill={inferred ? gt.edgeLabelInferred : gt.edgeLabel}
                    stroke={gt.bg} strokeWidth={3} paintOrder="stroke"
                  >
                    {meta.label}{inferred ? ' (potential)' : ''}
                  </text>
                )}
              </g>
            )
          })}

          {/* Cluster nodes */}
          {drawables.map(d => {
            if (d.kind !== 'cluster') return null
            const c = d.cluster
            const p = pos.get(c.id)
            if (!p) return null
            const color = ENTITY_COLOR[c.childType] ?? '#94a3b8'
            return (
              <g
                key={c.id}
                transform={`translate(${p.x},${p.y})`}
                opacity={d.dim ? 0.3 : 1}
                style={{ cursor: 'pointer' }}
                onPointerDown={e => onNodePointerDown(e, c.id)}
                onClick={e => {
                  e.stopPropagation()
                  if (dragRef.current?.moved) return
                  setExpandedClusters(prev => new Set(prev).add(c.id))
                }}
              >
                {/* Stacked outline reads as "several records" at a glance */}
                <rect x={-30} y={-17} width={60} height={34} rx={9}
                  fill={gt.nodeOutline} stroke={color} strokeWidth={1} opacity={0.5} transform="translate(5,5)" />
                <rect x={-30} y={-17} width={60} height={34} rx={9}
                  fill={gt.nodeOutline} stroke={color} strokeWidth={1.6} opacity={0.8} transform="translate(2.5,2.5)" />
                <rect x={-30} y={-17} width={60} height={34} rx={9} fill={color} fillOpacity={0.9} stroke={gt.nodeOutline} strokeWidth={2} />
                <text textAnchor="middle" dy={-1} fontSize={13} fontWeight={800} fill={gt.onNode} className="pointer-events-none">
                  {c.memberIds.length}
                </text>
                <text textAnchor="middle" dy={10} fontSize={7.5} fontWeight={700} fill={gt.onNode} className="pointer-events-none">
                  {pluralType(c.childType, c.memberIds.length).toUpperCase()}
                </text>
                {transform.k > 0.45 && (
                  <text textAnchor="middle" y={30} fontSize={9} fill={gt.labelFaint}
                    stroke={gt.bg} strokeWidth={2.5} paintOrder="stroke" className="pointer-events-none">
                    click to open
                  </text>
                )}
              </g>
            )
          })}

          {/* Entity nodes */}
          {drawables.map(d => {
            if (d.kind !== 'node') return null
            const node = d.node
            const p = pos.get(node.id)
            if (!p) return null
            const r = NODE_R[node.type] ?? 16
            const isSubject = node.id === subjectId
            const isSelected = node.id === selectedId
            const isHighlighted = highlighted?.has(node.id)
            const inWorkspace = workspaceIds?.has(node.id)
            const notes = noteCounts?.get(node.id) ?? 0
            const faded = d.dim || (neighbourIds !== null && !neighbourIds.has(node.id))
            const color = ENTITY_COLOR[node.type] ?? '#94a3b8'
            const busy = expanding?.has(node.id)
            const summary = nodeSummary(node)
            const labelled = showLabel(node.id, d.score)

            return (
              <g
                key={node.id}
                transform={`translate(${p.x},${p.y})`}
                opacity={faded ? 0.2 : 1}
                style={{ cursor: 'pointer' }}
                onPointerDown={e => onNodePointerDown(e, node.id)}
                onClick={e => handleNodeClick(e, node.id)}
                onContextMenu={e => { e.preventDefault(); onSelect(node.id); openMenuFor(node.id, e.clientX, e.clientY) }}
                onDoubleClick={e => { e.stopPropagation(); onAction('expand', node.id) }}
              >
                {(isSelected || isHighlighted) && (
                  <circle r={r + 7} fill="none" stroke={isSelected ? gt.selectRing : '#fbbf24'} strokeWidth={2} opacity={0.85} />
                )}
                {isSubject && <circle r={r + 4} fill="none" stroke="#ffffff" strokeWidth={2.5} opacity={0.9} />}

                <circle
                  r={r}
                  fill={node.restricted ? gt.restrictedFill : color}
                  fillOpacity={node.restricted ? 0.65 : 0.92}
                  stroke={node.restricted ? gt.restrictedStroke : gt.nodeOutline}
                  strokeWidth={node.restricted ? 1.5 : 2}
                  strokeDasharray={node.restricted ? '4 3' : undefined}
                />
                <text
                  textAnchor="middle" dy={4.5} fontSize={r * 0.75} fontWeight={700}
                  fill={node.restricted ? gt.restrictedFg : gt.onNode} className="pointer-events-none"
                >
                  {node.restricted ? '🔒' : NODE_GLYPH[node.type]}
                </text>

                {inWorkspace && (
                  <circle cx={r - 3} cy={-r + 3} r={4.5} fill="#22c55e" stroke="#052e16" strokeWidth={1.2} />
                )}
                {notes > 0 && (
                  <circle cx={-r + 3} cy={-r + 3} r={4.5} fill="#a78bfa" stroke="#2e1065" strokeWidth={1.2} />
                )}

                {busy && (
                  <circle r={r + 10} fill="none" stroke="#38bdf8" strokeWidth={2} strokeDasharray="6 6" opacity={0.9}>
                    <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1.1s" repeatCount="indefinite" />
                  </circle>
                )}

                {/* At most three short lines — detail belongs in the panel */}
                {labelled && (
                  <>
                    <text
                      textAnchor="middle" y={r + 13} fontSize={11} fontWeight={600} fill={gt.label}
                      stroke={gt.bg} strokeWidth={3} paintOrder="stroke" className="pointer-events-none"
                    >
                      {truncate(summary.title, 22)}
                    </text>
                    {summary.subtitle && transform.k > 0.7 && (
                      <text
                        textAnchor="middle" y={r + 24} fontSize={9} fill={gt.labelSub}
                        stroke={gt.bg} strokeWidth={2.5} paintOrder="stroke" className="pointer-events-none"
                      >
                        {truncate(summary.subtitle, 24)}
                      </text>
                    )}
                    {summary.detail && transform.k > 1.05 && (
                      <text
                        textAnchor="middle" y={r + 34} fontSize={8.5} fill={gt.labelFaint}
                        stroke={gt.bg} strokeWidth={2.5} paintOrder="stroke" className="pointer-events-none"
                      >
                        {truncate(summary.detail, 26)}
                      </text>
                    )}
                  </>
                )}
              </g>
            )
          })}
        </g>

        {caption && (
          <text x={12} y={sizeRef.current.h - 12} fontSize={10} fill={gt.arrow}>{caption}</text>
        )}
      </svg>

      {/* ── Node action menu ──────────────────────────────────────────── */}
      {menu && menuNode && (
        <NodeMenu
          node={menuNode}
          x={menu.x}
          y={menu.y}
          bounds={sizeRef.current}
          inWorkspace={!!workspaceIds?.has(menu.nodeId)}
          noteCount={noteCounts?.get(menu.nodeId) ?? 0}
          focused={focusId === menu.nodeId}
          onAction={handleAction}
          onClose={() => setMenu(null)}
        />
      )}

      {/* ── Status strip ──────────────────────────────────────────────── */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-2 bg-gradient-to-t from-slate-950 to-transparent px-3 py-2 text-[12px] text-slate-500">
        <span className="rounded bg-slate-900/85 px-2 py-1">
          {drawables.length} shown · {visibleEdges.length} relationships
          {hiddenCount > 0 && ` · ${hiddenCount} hidden`}
          {clusters.length > 0 && ` · ${clusters.length} grouped`}
        </span>
        {relevantOnly && hiddenCount > 0 && (
          <button
            onClick={() => setRelevantOnly(false)}
            className="pointer-events-auto rounded bg-slate-900/85 px-2 py-1 font-medium text-sky-400 transition hover:text-sky-300"
          >
            Show all {nodes.length} entities
          </button>
        )}
        <span className="hidden rounded bg-slate-900/85 px-2 py-1 sm:inline">
          Click to inspect · double-click to expand · drag to arrange
        </span>
      </div>

      {drawables.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center">
            <p className="text-xs text-slate-500">Nothing matches the current graph filters.</p>
            <button onClick={resetView} className="mt-2 text-[13px] font-medium text-sky-400 hover:text-sky-300">
              Reset view
            </button>
          </div>
        </div>
      )}
    </div>
  )
})

function IconBtn({ onClick, title, children }: {
  onClick: () => void; title: string; children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
    >
      {children}
    </button>
  )
}

function LayoutPicker({ value, onChange }: { value: LayoutKind; onChange: (v: LayoutKind) => void }) {
  const [open, setOpen] = useState(false)
  const active = LAYOUTS.find(l => l.kind === value)
  return (
    <div className="relative">
      <button
        onClick={() => setOpen(v => !v)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[13px] font-medium text-slate-300 transition hover:border-slate-600"
      >
        {active?.label ?? 'Layout'}
        <ChevronDown className="h-3 w-3" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-lg border border-slate-700 bg-slate-900 shadow-xl">
          {LAYOUTS.map(l => (
            <button
              key={l.kind}
              onMouseDown={e => { e.preventDefault(); onChange(l.kind); setOpen(false) }}
              className={clsx(
                'block w-full px-2.5 py-1.5 text-left transition hover:bg-slate-800',
                value === l.kind && 'bg-slate-800'
              )}
            >
              <span className="block text-[13px] font-medium text-slate-200">{l.label}</span>
              <span className="block text-[11px] leading-snug text-slate-500">{l.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
