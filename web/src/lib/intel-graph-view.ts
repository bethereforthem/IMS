import type { GraphNode, GraphEdge, EntityType, GeoPoint } from '@/lib/intel-client'

// ---------------------------------------------------------------------------
// Graph view model — everything that turns the raw intelligence graph into
// something an investigator can read at a glance.
//
// This is deliberately a pure module: no React, no network, no side effects.
// The API returns the complete, honest picture; this file decides what to put
// in front of the investigator *first*, how to name it in plain language, and
// how to arrange it. Those are presentation decisions and they must never
// change what the data says — nothing here drops a relationship from the
// underlying result, it only controls what is drawn.
// ---------------------------------------------------------------------------

// ── Relationship vocabulary (spec §7) ──────────────────────────────────────

export type RelationPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'

export interface RelationMeta {
  /** Full plain-language label, e.g. "Suspect in Case". No database terms. */
  label: string
  /** Short form drawn on the edge when space is tight. */
  short: string
  /** Grouping used by the relationship filter. */
  group: 'Case involvement' | 'Identity' | 'Contact' | 'Places' | 'Property' | 'Custody & legal' | 'People' | 'Records'
  priority: RelationPriority
}

/**
 * Human vocabulary for every relationship the backend emits.
 *
 * An investigator should never see `PERSON_IN_CASE_SUSPECT` or
 * `person_location_reference`. Anything not listed here falls back to a
 * generic prettifier, so a new backend relationship degrades to readable
 * English rather than to a raw identifier.
 */
export const RELATION_META: Record<string, RelationMeta> = {
  // Case involvement — the spine of any investigation
  PERSON_IN_CASE_SUSPECT:  { label: 'Suspect in Case',   short: 'suspect',   group: 'Case involvement', priority: 'CRITICAL' },
  PERSON_IN_CASE_VICTIM:   { label: 'Victim in Case',    short: 'victim',    group: 'Case involvement', priority: 'CRITICAL' },
  PERSON_IN_CASE_WITNESS:  { label: 'Witness in Case',   short: 'witness',   group: 'Case involvement', priority: 'CRITICAL' },
  PERSON_IN_CASE_COMPLAINANT: { label: 'Complainant in Case', short: 'complainant', group: 'Case involvement', priority: 'CRITICAL' },
  REPORT_ROLE_SUSPECT:     { label: 'Named as Suspect',  short: 'suspect',   group: 'Case involvement', priority: 'CRITICAL' },
  REPORT_ROLE_VICTIM:      { label: 'Named as Victim',   short: 'victim',    group: 'Case involvement', priority: 'CRITICAL' },
  REPORT_ROLE_WITNESS:     { label: 'Named as Witness',  short: 'witness',   group: 'Case involvement', priority: 'CRITICAL' },
  CASE_CONCERNS_CRIME:     { label: 'Concerns Offence',  short: 'offence',   group: 'Case involvement', priority: 'CRITICAL' },

  // Identity
  HAS_NATIONAL_ID: { label: 'National ID',     short: 'NID',      group: 'Identity', priority: 'MEDIUM' },
  HAS_PASSPORT:    { label: 'Passport',        short: 'passport', group: 'Identity', priority: 'LOW' },

  // Contact
  USES_PHONE:         { label: 'Telephone',            short: 'phone',     group: 'Contact', priority: 'HIGH' },
  ALT_CONTACT_PHONE:  { label: 'Alternative Contact',  short: 'alt phone', group: 'Contact', priority: 'MEDIUM' },
  ASSOCIATED_PHONE:   { label: 'Associated Telephone', short: 'phone',     group: 'Contact', priority: 'MEDIUM' },
  USES_EMAIL:         { label: 'Email Address',        short: 'email',     group: 'Contact', priority: 'MEDIUM' },

  // Places
  RESIDES_AT:       { label: 'Recorded Address',   short: 'address',  group: 'Places', priority: 'HIGH' },
  OCCURRED_AT:      { label: 'Occurred At',        short: 'at',       group: 'Places', priority: 'HIGH' },
  CRIME_SCENE:      { label: 'Crime Scene',        short: 'scene',    group: 'Places', priority: 'CRITICAL' },
  CASE_AT_LOCATION: { label: 'Associated Location', short: 'location', group: 'Places', priority: 'HIGH' },

  // Property
  ASSOCIATED_VEHICLE: { label: 'Associated Vehicle',  short: 'vehicle', group: 'Property', priority: 'HIGH' },
  VEHICLE_IN_CASE:    { label: 'Vehicle in Case',     short: 'vehicle', group: 'Property', priority: 'HIGH' },

  // Custody & legal
  SUBJECT_OF_WARRANT: { label: 'Subject of Warrant', short: 'warrant',  group: 'Custody & legal', priority: 'CRITICAL' },
  HELD_AT:            { label: 'Held in Custody At', short: 'held at',  group: 'Custody & legal', priority: 'HIGH' },
  CUSTODY_FOR_CASE:   { label: 'Held for Case',      short: 'held for', group: 'Custody & legal', priority: 'HIGH' },
  CUSTODY_AT:         { label: 'Custody Facility',   short: 'custody',  group: 'Custody & legal', priority: 'MEDIUM' },
  TRIED_BY:           { label: 'Tried By Court',     short: 'court',    group: 'Custody & legal', priority: 'MEDIUM' },
  ISSUED_BY_COURT:    { label: 'Issued By Court',    short: 'court',    group: 'Custody & legal', priority: 'LOW' },

  // People / institutions
  LEAD_OFFICER:     { label: 'Lead Investigator',   short: 'lead',       group: 'People', priority: 'LOW' },
  ASSIGNED_OFFICER: { label: 'Assigned Officer',    short: 'assigned',   group: 'People', priority: 'LOW' },
  INVESTIGATED_BY:  { label: 'Investigated By',     short: 'by',         group: 'People', priority: 'LOW' },
  REPORTED_BY:      { label: 'Reported By',         short: 'reported',   group: 'People', priority: 'LOW' },
  RECORDED_BY:      { label: 'Recorded By',         short: 'recorded',   group: 'People', priority: 'LOW' },
  LED_BY:           { label: 'Led By',              short: 'led by',     group: 'People', priority: 'LOW' },

  // Records
  SEEN_IN_EVENT:      { label: 'Recorded in Event',  short: 'event',    group: 'Records', priority: 'HIGH' },
  SUBJECT_OF_REPORT:  { label: 'Subject of Report',  short: 'reported', group: 'Records', priority: 'HIGH' },
  HAS_EXHIBIT:        { label: 'Exhibit',            short: 'exhibit',  group: 'Records', priority: 'LOW' },
  HAS_DOCUMENT:       { label: 'Document',           short: 'document', group: 'Records', priority: 'LOW' },
}

const PRIORITY_RANK: Record<RelationPriority, number> = {
  CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3,
}

/** Plain-language metadata for any edge, including ones not in the table. */
export function relationMeta(type: string): RelationMeta {
  const known = RELATION_META[type]
  if (known) return known

  // Graceful fallback: PERSON_IN_CASE_ACCOMPLICE → "Accomplice in Case".
  for (const prefix of ['PERSON_IN_CASE_', 'REPORT_ROLE_']) {
    if (type.startsWith(prefix)) {
      const role = titleCase(type.slice(prefix.length))
      return {
        label: prefix === 'REPORT_ROLE_' ? `Named as ${role}` : `${role} in Case`,
        short: role.toLowerCase(),
        group: 'Case involvement',
        priority: 'CRITICAL',
      }
    }
  }
  const label = titleCase(type)
  return { label, short: label.toLowerCase(), group: 'Records', priority: 'MEDIUM' }
}

function titleCase(raw: string): string {
  return raw.toLowerCase().replace(/_/g, ' ').replace(/(^|\s)\w/g, c => c.toUpperCase())
}

// ── Node summary lines (spec §8) ───────────────────────────────────────────

export interface NodeSummary {
  /** Line 1 — the name. Truncated for the canvas. */
  title: string
  /** Line 2 — what kind of thing this is, in context (e.g. "Homicide"). */
  subtitle: string | null
  /** Line 3 — the one identifier that matters most for this type. */
  detail: string | null
}

const MAX_TITLE = 24

/**
 * The two or three lines a node shows on the canvas.
 *
 * Everything else moves to the detail panel. A node carrying a paragraph is
 * unreadable at any zoom and forces the graph to spread out, which is what
 * makes link charts turn into hairballs.
 */
export function nodeSummary(node: GraphNode): NodeSummary {
  const p = node.properties
  const s = (v: unknown): string | null => {
    if (v === null || v === undefined) return null
    const t = String(v).trim()
    return t.length ? t : null
  }

  if (node.restricted) {
    return { title: node.label, subtitle: 'Access restricted', detail: null }
  }

  switch (node.type) {
    case 'person':
      return {
        title: node.label,
        subtitle: s(p.status) ? titleCase(String(p.status)) : 'Person',
        // Registry reference is the identifier investigators actually quote.
        detail: s(p.ims_reference) ?? (s(p.registry_status) ? 'Not in registry' : null),
      }
    case 'case':
      return {
        title: s(p.case_reference) ?? node.label,
        subtitle: s(p.category) ? titleCase(String(p.category)) : 'Case',
        detail: s(p.incident_date)?.slice(0, 10) ?? s(p.status)?.replace(/_/g, ' ') ?? null,
      }
    case 'crime':
      return {
        title: s(p.crime_type) ? titleCase(String(p.crime_type)) : node.label,
        subtitle: 'Offence',
        detail: s(p.date)?.slice(0, 10) ?? s(p.case_reference),
      }
    case 'location':
      return {
        title: s(p.village) ?? s(p.cell) ?? s(p.sector) ?? node.label,
        subtitle: s(p.district) ?? s(p.province) ?? 'Location',
        detail: s(p.latitude) && s(p.longitude) ? 'GPS recorded' : null,
      }
    case 'phone':
      return { title: node.label, subtitle: 'Telephone', detail: null }
    case 'email':
      return { title: node.label, subtitle: 'Email', detail: null }
    case 'nid':
      return { title: node.label, subtitle: s(p.passport) ? 'Passport' : 'National ID', detail: null }
    case 'vehicle':
      return { title: node.label, subtitle: 'Vehicle', detail: s(p.owner) }
    case 'organization':
      return { title: node.label, subtitle: s(p.kind) ?? 'Organization', detail: null }
    case 'document':
      return { title: node.label, subtitle: s(p.document_type) ?? 'Document', detail: s(p.case_reference) }
    case 'officer':
      return { title: node.label, subtitle: s(p.rank) ?? s(p.role)?.replace(/_/g, ' ') ?? 'Officer', detail: s(p.badge_number) }
    case 'event':
      return {
        title: node.label,
        subtitle: s(p.source_tag)?.replace(/_/g, ' ') ?? 'Event',
        detail: s(p.recorded_at)?.slice(0, 10) ?? null,
      }
    default:
      return { title: node.label, subtitle: node.sublabel ?? null, detail: null }
  }
}

export function truncate(text: string, max = MAX_TITLE): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// ── Relevance (spec §10, §22) ──────────────────────────────────────────────

/** Entity types ranked by how often they carry the investigative thread. */
const TYPE_WEIGHT: Record<EntityType, number> = {
  person: 10, case: 9, crime: 9, location: 6, vehicle: 6, phone: 5,
  event: 5, nid: 3, email: 3, document: 2, organization: 2, officer: 1,
}

export interface RelevanceInput {
  nodes: GraphNode[]
  edges: GraphEdge[]
  subjectId: string | null
}

/**
 * Score every node 0–100 for "how likely is this to matter right now".
 *
 * Signals, in rough order of weight: closeness to the subject, what kind of
 * thing it is, how strongly it is connected, and whether the connection is
 * confirmed rather than inferred. The subject itself always scores 100.
 *
 * This drives the "Relevant information" toggle, which HIDES low scorers from
 * the canvas — it never removes them from the result, the detail panel, the
 * correlations or the report.
 */
export function scoreRelevance({ nodes, edges, subjectId }: RelevanceInput): Map<string, number> {
  const degreeCount = new Map<string, number>()
  const bestPriority = new Map<string, number>()
  const directCount = new Map<string, number>()

  for (const e of edges) {
    for (const id of [e.source, e.target]) {
      degreeCount.set(id, (degreeCount.get(id) ?? 0) + 1)
      if (e.confidence === 'DIRECT') directCount.set(id, (directCount.get(id) ?? 0) + 1)
      const rank = PRIORITY_RANK[relationMeta(e.type).priority]
      const prev = bestPriority.get(id)
      if (prev === undefined || rank < prev) bestPriority.set(id, rank)
    }
  }

  const scores = new Map<string, number>()
  for (const n of nodes) {
    if (n.id === subjectId) { scores.set(n.id, 100); continue }

    // Hop distance dominates: a third-degree contact is rarely the thing to
    // look at before the subject's own case file.
    const hops = n.degree ?? 2
    let score = Math.max(0, 60 - hops * 18)

    score += (TYPE_WEIGHT[n.type] ?? 2) * 1.6

    const priorityRank = bestPriority.get(n.id) ?? PRIORITY_RANK.LOW
    score += (3 - priorityRank) * 6

    const degree = degreeCount.get(n.id) ?? 0
    score += Math.min(12, degree * 2.5)

    // A node reached only through inferred links is a lead, not a finding.
    if ((directCount.get(n.id) ?? 0) === 0) score -= 8
    // Restricted stubs stay visible — the investigator needs to know the
    // connection exists — but they never crowd out readable content.
    if (n.restricted) score -= 10

    scores.set(n.id, Math.max(0, Math.min(100, Math.round(score))))
  }
  return scores
}

/** Score threshold below which a node is hidden in "Relevant information" mode. */
export const RELEVANCE_THRESHOLD = 42

// ── Clustering (spec §14) ──────────────────────────────────────────────────

export interface ClusterNode {
  id: string
  parentId: string
  edgeType: string
  childType: EntityType
  memberIds: string[]
  label: string
  degree: number
}

export const CLUSTER_MIN = 4

/**
 * Collapse repetitive fan-out into one "8 Cases" node.
 *
 * Only leaves are clustered — a node with edges to anything other than the
 * cluster parent stays on the canvas, because collapsing it would hide a path
 * the graph is asserting. That restriction is what makes clustering purely
 * cosmetic: no relationship becomes unreachable, only tidier.
 */
export function buildClusters(
  nodes: GraphNode[],
  edges: GraphEdge[],
  opts: { expanded: Set<string>; subjectId: string | null; minSize?: number },
): { clusters: ClusterNode[]; clusteredNodeIds: Set<string> } {
  const min = opts.minSize ?? CLUSTER_MIN
  const byId = new Map(nodes.map(n => [n.id, n]))

  const edgeCount = new Map<string, number>()
  for (const e of edges) {
    edgeCount.set(e.source, (edgeCount.get(e.source) ?? 0) + 1)
    edgeCount.set(e.target, (edgeCount.get(e.target) ?? 0) + 1)
  }

  // group key → member ids
  const groups = new Map<string, { parentId: string; edgeType: string; childType: EntityType; members: string[] }>()

  for (const e of edges) {
    for (const [parentId, childId] of [[e.source, e.target], [e.target, e.source]] as const) {
      const child = byId.get(childId)
      if (!child) continue
      if (childId === opts.subjectId) continue
      // Leaves only.
      if ((edgeCount.get(childId) ?? 0) !== 1) continue

      const key = `${parentId}|${e.type}|${child.type}`
      const g = groups.get(key)
      if (g) { if (!g.members.includes(childId)) g.members.push(childId) }
      else groups.set(key, { parentId, edgeType: e.type, childType: child.type, members: [childId] })
    }
  }

  const clusters: ClusterNode[] = []
  const clusteredNodeIds = new Set<string>()

  for (const [key, g] of groups) {
    if (g.members.length < min) continue
    const id = `cluster:${key}`
    if (opts.expanded.has(id)) continue

    const parent = byId.get(g.parentId)
    clusters.push({
      id,
      parentId: g.parentId,
      edgeType: g.edgeType,
      childType: g.childType,
      memberIds: g.members,
      label: `${g.members.length} ${pluralType(g.childType, g.members.length)}`,
      degree: (parent?.degree ?? 0) + 1,
    })
    for (const m of g.members) clusteredNodeIds.add(m)
  }

  return { clusters, clusteredNodeIds }
}

const TYPE_PLURAL: Record<EntityType, [string, string]> = {
  person: ['Person', 'Persons'],
  case: ['Case', 'Cases'],
  crime: ['Offence', 'Offences'],
  location: ['Location', 'Locations'],
  phone: ['Telephone', 'Telephones'],
  email: ['Email', 'Emails'],
  nid: ['Identity', 'Identities'],
  vehicle: ['Vehicle', 'Vehicles'],
  organization: ['Organization', 'Organizations'],
  document: ['Document', 'Documents'],
  officer: ['Officer', 'Officers'],
  event: ['Event', 'Events'],
}

export function pluralType(type: EntityType, count: number): string {
  const pair = TYPE_PLURAL[type] ?? ['Record', 'Records']
  return count === 1 ? pair[0] : pair[1]
}

// ── Layouts (spec §13) ─────────────────────────────────────────────────────

export type LayoutKind = 'force' | 'radial' | 'hierarchy' | 'timeline' | 'geographic' | 'compact'

// Named for what an officer would ask for, not for the algorithm that does it.
// "Force" is the name of a physics simulation and told the reader nothing about
// when to pick it; "Radial" and "Hierarchy" describe the drawing rather than the
// question. Each label now says what the arrangement is FOR.
export const LAYOUTS: { kind: LayoutKind; label: string; hint: string }[] = [
  { kind: 'force',      label: 'Automatic',        hint: 'Groups things that belong together. Start here.' },
  { kind: 'radial',     label: 'Around the person', hint: 'Subject in the middle, closest connections nearest to them' },
  { kind: 'hierarchy',  label: 'By closeness',     hint: 'In rows: direct connections first, then one step further out' },
  { kind: 'timeline',   label: 'By date',          hint: 'Left to right in the order things happened' },
  { kind: 'geographic', label: 'By place',         hint: 'Positioned where each record was recorded' },
  { kind: 'compact',    label: 'Grouped by kind',  hint: 'People with people, telephones with telephones' },
]

export interface LayoutItem { id: string; type: EntityType; degree: number; date: string | null }
export interface Point { x: number; y: number }

/**
 * Deterministic positions for the non-physics layouts.
 *
 * Force layout is handled by the simulation in the component; everything here
 * returns fixed coordinates so the arrangement is stable and repeatable — an
 * investigator who arranges a chart, exports it, and comes back expects the
 * same picture.
 */
export function computeLayout(
  kind: Exclude<LayoutKind, 'force'>,
  items: LayoutItem[],
  size: { w: number; h: number },
  subjectId: string | null,
  geoByNode?: Map<string, { lat: number; lng: number }>,
): Map<string, Point> {
  const out = new Map<string, Point>()
  if (items.length === 0) return out
  const { w, h } = size
  const cx = w / 2, cy = h / 2

  if (kind === 'radial') {
    const byDegree = groupBy(items, i => String(i.degree))
    const rings = [...byDegree.keys()].sort((a, b) => Number(a) - Number(b))
    const maxR = Math.min(w, h) / 2 - 70
    rings.forEach((ring, ringIndex) => {
      const members = byDegree.get(ring)!
      const radius = rings.length === 1 ? maxR * 0.5 : (maxR * (ringIndex + 1)) / rings.length
      members.forEach((item, i) => {
        if (item.id === subjectId) { out.set(item.id, { x: cx, y: cy }); return }
        const angle = (i / members.length) * Math.PI * 2 - Math.PI / 2
        out.set(item.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius })
      })
    })
    if (subjectId) out.set(subjectId, { x: cx, y: cy })
    return out
  }

  if (kind === 'hierarchy') {
    const byDegree = groupBy(items, i => String(i.degree))
    const levels = [...byDegree.keys()].sort((a, b) => Number(a) - Number(b))
    const rowGap = Math.max(110, Math.min(190, (h - 120) / Math.max(1, levels.length)))
    levels.forEach((level, li) => {
      const members = byDegree.get(level)!
      const y = 80 + li * rowGap
      const colGap = Math.min(190, (w - 120) / Math.max(1, members.length))
      const startX = cx - ((members.length - 1) * colGap) / 2
      members.forEach((item, i) => out.set(item.id, { x: startX + i * colGap, y }))
    })
    return out
  }

  if (kind === 'timeline') {
    const dated = items.filter(i => i.date)
    const times = dated.map(i => new Date(i.date!).getTime()).filter(t => !isNaN(t))
    const min = times.length ? Math.min(...times) : 0
    const max = times.length ? Math.max(...times) : 1
    const span = Math.max(1, max - min)

    // One horizontal lane per entity type keeps same-date nodes from stacking.
    const lanes = [...new Set(items.map(i => i.type))]
    const laneH = Math.max(70, (h - 120) / Math.max(1, lanes.length))

    // Undated entities get a dedicated column on the left, labelled by the
    // component — inventing a position on the time axis for them would be a
    // lie about the record.
    const undatedPerLane = new Map<EntityType, number>()

    for (const item of items) {
      const laneIndex = lanes.indexOf(item.type)
      const y = 80 + laneIndex * laneH
      const t = item.date ? new Date(item.date).getTime() : NaN
      if (isNaN(t)) {
        const n = undatedPerLane.get(item.type) ?? 0
        undatedPerLane.set(item.type, n + 1)
        out.set(item.id, { x: 60 + (n % 3) * 34, y: y + Math.floor(n / 3) * 26 })
      } else {
        out.set(item.id, { x: 190 + ((t - min) / span) * (w - 260), y })
      }
    }
    // Entities recorded on the same date in the same lane land identically.
    return spreadCoincident(out, 18)
  }

  if (kind === 'geographic') {
    const located = items.filter(i => geoByNode?.has(i.id))
    if (located.length === 0) return computeLayout('compact', items, size, subjectId)

    const coords = located.map(i => geoByNode!.get(i.id)!)
    const lats = coords.map(c => c.lat), lngs = coords.map(c => c.lng)
    const minLat = Math.min(...lats), maxLat = Math.max(...lats)
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
    const latSpan = Math.max(1e-4, maxLat - minLat)
    const lngSpan = Math.max(1e-4, maxLng - minLng)

    for (const item of located) {
      const c = geoByNode!.get(item.id)!
      out.set(item.id, {
        x: 240 + ((c.lng - minLng) / lngSpan) * (w - 320),
        y: h - 90 - ((c.lat - minLat) / latSpan) * (h - 180),
      })
    }
    // Entities with no coordinates are parked in a column rather than dropped.
    const unlocated = items.filter(i => !geoByNode?.has(i.id))
    unlocated.forEach((item, i) => {
      out.set(item.id, { x: 70 + (i % 3) * 46, y: 80 + Math.floor(i / 3) * 52 })
    })
    // Several entities routinely share one coordinate — a crime scene and the
    // case it belongs to, or two records at the same address. Left alone they
    // draw exactly on top of each other and read as a single node.
    return spreadCoincident(out)
  }

  // compact — grid grouped by type
  const byType = groupBy(items, i => i.type)
  const types = [...byType.keys()]
  let y = 90
  for (const type of types) {
    const members = byType.get(type)!
    const perRow = Math.max(1, Math.floor((w - 140) / 130))
    members.forEach((item, i) => {
      out.set(item.id, {
        x: 90 + (i % perRow) * 130,
        y: y + Math.floor(i / perRow) * 96,
      })
    })
    y += Math.ceil(members.length / perRow) * 96 + 46
  }
  return out
}

/**
 * Fan out nodes that resolved to the same point.
 *
 * Only exact collisions are moved, and they are placed on a small ring around
 * the shared point in a fixed order — so the arrangement stays deterministic
 * and the displaced nodes still read as belonging to that location rather than
 * being scattered somewhere misleading.
 */
function spreadCoincident(points: Map<string, Point>, radius = 26): Map<string, Point> {
  const buckets = new Map<string, string[]>()
  for (const [id, p] of points) {
    const key = `${Math.round(p.x)},${Math.round(p.y)}`
    const list = buckets.get(key)
    if (list) list.push(id)
    else buckets.set(key, [id])
  }

  for (const ids of buckets.values()) {
    if (ids.length < 2) continue
    const base = points.get(ids[0])!
    const centre = { x: base.x, y: base.y }
    // Grow the ring for larger pile-ups so the spacing stays legible.
    const r = radius * Math.max(1, Math.sqrt(ids.length / 4))
    ids.forEach((id, i) => {
      const angle = (i / ids.length) * Math.PI * 2
      points.set(id, { x: centre.x + Math.cos(angle) * r, y: centre.y + Math.sin(angle) * r })
    })
  }
  return points
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>()
  for (const item of items) {
    const k = key(item)
    const list = map.get(k)
    if (list) list.push(item)
    else map.set(k, [item])
  }
  return map
}

// ── Geographic helpers (spec §11 distance filter) ──────────────────────────

const EARTH_RADIUS_KM = 6371

/** Great-circle distance in kilometres. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat), lat2 = toRad(b.lat)
  const x = Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(x))
}

/** The first mapped coordinate for each node, used by the geographic layout. */
export function geoIndex(points: GeoPoint[]): Map<string, { lat: number; lng: number }> {
  const map = new Map<string, { lat: number; lng: number }>()
  for (const p of points) {
    if (!map.has(p.node_id)) map.set(p.node_id, { lat: p.lat, lng: p.lng })
    if (p.subject_node_id && !map.has(p.subject_node_id)) {
      map.set(p.subject_node_id, { lat: p.lat, lng: p.lng })
    }
  }
  return map
}

// ── Time filter presets (spec §11) ─────────────────────────────────────────

export type TimePreset = 'all' | 'today' | '7d' | '30d' | '1y' | 'custom'

export const TIME_PRESETS: { key: TimePreset; label: string }[] = [
  { key: 'all',    label: 'All history' },
  { key: 'today',  label: 'Today' },
  { key: '7d',     label: 'Last 7 days' },
  { key: '30d',    label: 'Last 30 days' },
  { key: '1y',     label: 'Last year' },
  { key: 'custom', label: 'Custom range' },
]

/** Resolve a preset to a from/to pair the API filters understand. */
export function resolveTimePreset(preset: TimePreset, now = new Date()): { from?: string; to?: string } {
  if (preset === 'all' || preset === 'custom') return {}
  const to = now.toISOString().slice(0, 10)
  const start = new Date(now)
  if (preset === 'today') { /* same day */ }
  else if (preset === '7d') start.setDate(start.getDate() - 7)
  else if (preset === '30d') start.setDate(start.getDate() - 30)
  else if (preset === '1y') start.setFullYear(start.getFullYear() - 1)
  return { from: start.toISOString().slice(0, 10), to }
}

export const DISTANCE_OPTIONS: { km: number | null; label: string }[] = [
  { km: null, label: 'Any distance' },
  { km: 1,    label: 'Within 1 km' },
  { km: 5,    label: 'Within 5 km' },
  { km: 10,   label: 'Within 10 km' },
  { km: 25,   label: 'Within 25 km' },
]

// ── Evidence / analysis taxonomy (spec §19) ────────────────────────────────

export type FindingKind = 'SOURCE' | 'ANALYSIS' | 'POTENTIAL' | 'NOTE'

export const FINDING_META: Record<FindingKind, { label: string; hint: string; cls: string }> = {
  SOURCE: {
    label: 'Source record',
    hint: 'Taken directly from an institutional record.',
    cls: 'bg-sky-950 text-sky-300 border-sky-800',
  },
  ANALYSIS: {
    label: 'Analytical finding',
    hint: 'A pattern the system detected across records. Not a confirmed fact.',
    cls: 'bg-amber-950 text-amber-300 border-amber-800',
  },
  POTENTIAL: {
    label: 'Potential relationship',
    hint: 'Records share an identifier or a name. Identity is not confirmed — verify before relying on it.',
    cls: 'bg-orange-950 text-orange-300 border-orange-800',
  },
  NOTE: {
    label: 'Investigator note',
    hint: 'Your own working note. Private to you and never written to any institutional record.',
    cls: 'bg-violet-950 text-violet-300 border-violet-800',
  },
}
