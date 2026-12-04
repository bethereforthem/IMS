import type { GraphNode, GraphEdge, GeoPoint, TimelineEvent, Correlation, Provenance } from './types'
import { parseNodeId } from './types'

// ---------------------------------------------------------------------------
// Correlation layer — spec §13.
//
// This surfaces *leads*, never conclusions. Every headline states what the
// records show and stops there: "this number appears in 4 records associated
// with 3 individuals" is a fact about the data; "these people are conspiring"
// is not, and nothing here will ever say it.
//
// Correlations are computed over the graph that was already built for the
// subject, so they cost no extra queries and can never surface a record the
// caller was not allowed to see — restricted nodes are excluded outright rather
// than counted, because "3 people share this phone" would itself leak the
// existence and count of records the caller was denied.
// ---------------------------------------------------------------------------

interface CorrelationInput {
  nodes: GraphNode[]
  edges: GraphEdge[]
  geo: GeoPoint[]
  timeline: TimelineEvent[]
  subjectId: string | null
}

/** Edge types that mean "this person is attached to this case". */
const CASE_ROLE_PREFIXES = ['PERSON_IN_CASE_', 'REPORT_ROLE_']

function isCaseRole(type: string): boolean {
  return CASE_ROLE_PREFIXES.some(p => type.startsWith(p))
}

function roleOf(type: string): string {
  for (const p of CASE_ROLE_PREFIXES) {
    if (type.startsWith(p)) return type.slice(p.length)
  }
  return type
}

export function detectCorrelations(input: CorrelationInput): Correlation[] {
  const { nodes, edges } = input
  const byId = new Map(nodes.map(n => [n.id, n]))
  const out: Correlation[] = []

  /** Only unrestricted nodes participate — see the file header. */
  const visible = (id: string): GraphNode | null => {
    const n = byId.get(id)
    return n && !n.restricted ? n : null
  }

  const label = (id: string): string => visible(id)?.label ?? 'a record'

  // ── 1. One telephone number, several people ─────────────────────────────
  for (const node of nodes) {
    if (node.type !== 'phone' || node.restricted) continue
    const users = new Set<string>()
    const records = new Set<string>()
    const provs: Provenance[] = []
    for (const e of edges) {
      if (e.target !== node.id && e.source !== node.id) continue
      const other = e.source === node.id ? e.target : e.source
      const p = visible(other)
      if (!p || p.type !== 'person') continue
      users.add(other)
      records.add(`${e.provenance.source_table}:${e.provenance.source_id}`)
      provs.push(e.provenance)
    }
    if (users.size >= 2) {
      const caseRefs = new Set(provs.map(p => p.reference).filter(Boolean) as string[])
      out.push({
        id: `corr:phone:${node.id}`,
        kind: 'SHARED_PHONE',
        headline: `This telephone number appears in ${records.size} record${records.size === 1 ? '' : 's'} associated with ${users.size} individuals${caseRefs.size ? ` across ${caseRefs.size} case${caseRefs.size === 1 ? '' : 's'}` : ''}.`,
        detail: `${node.label} is recorded against: ${[...users].map(label).join(', ')}. A shared number can mean a shared household, a shared handset, a reused contact field, or a genuine association — it is a lead to verify, not a finding.`,
        strength: users.size >= 3 ? 'HIGH' : 'MEDIUM',
        node_ids: [node.id, ...users],
        provenance: dedupeProv(provs),
      })
    }
  }

  // ── 2. One person, several cases ────────────────────────────────────────
  for (const node of nodes) {
    if (node.type !== 'person' || node.restricted) continue
    const caseIds = new Set<string>()
    const roles = new Map<string, Set<string>>()
    const provs: Provenance[] = []
    for (const e of edges) {
      if (!isCaseRole(e.type)) continue
      const isSource = e.source === node.id
      if (!isSource && e.target !== node.id) continue
      const other = isSource ? e.target : e.source
      const c = visible(other)
      if (!c || c.type !== 'case') continue
      caseIds.add(other)
      const r = roleOf(e.type)
      const set = roles.get(r) ?? new Set<string>()
      set.add(other)
      roles.set(r, set)
      provs.push(e.provenance)
    }

    if (caseIds.size >= 2) {
      const institutions = new Set<string>()
      for (const cid of caseIds) for (const i of visible(cid)?.institutions ?? []) institutions.add(i)
      out.push({
        id: `corr:multicase:${node.id}`,
        kind: 'MULTIPLE_CASES',
        headline: `${node.label} appears in ${caseIds.size} separate case files${institutions.size > 1 ? ` held by ${institutions.size} institutions` : ''}.`,
        detail: `Cases: ${[...caseIds].map(label).join('; ')}.${institutions.size > 1 ? ` Recorded independently by ${[...institutions].join(', ')} — the connection between these files may not have been visible to either institution on its own.` : ''}`,
        strength: caseIds.size >= 4 ? 'HIGH' : caseIds.size >= 3 ? 'MEDIUM' : 'LOW',
        node_ids: [node.id, ...caseIds],
        provenance: dedupeProv(provs),
      })
    }

    // ── 3. Same person recorded in conflicting roles ──────────────────────
    if (roles.size >= 2) {
      const names = [...roles.keys()].map(r => r.toLowerCase().replace(/_/g, ' '))
      out.push({
        id: `corr:roles:${node.id}`,
        kind: 'MULTIPLE_ROLES',
        headline: `${node.label} is recorded in ${roles.size} different roles across case files: ${names.join(', ')}.`,
        detail: `A person appearing as ${names.join(' and ')} in different investigations is a common and often innocent pattern — recurring victims and recurring witnesses both exist. It is flagged so the investigator can decide whether the pattern is meaningful.`,
        strength: roles.size >= 3 ? 'MEDIUM' : 'LOW',
        node_ids: [node.id, ...[...roles.values()].flatMap(s => [...s])],
        provenance: dedupeProv(provs),
      })
    }
  }

  // ── 4. One location, several cases ──────────────────────────────────────
  for (const node of nodes) {
    if (node.type !== 'location' || node.restricted) continue
    const caseIds = new Set<string>()
    const provs: Provenance[] = []
    for (const e of edges) {
      if (e.source !== node.id && e.target !== node.id) continue
      const other = e.source === node.id ? e.target : e.source
      const c = visible(other)
      if (!c) continue
      if (c.type === 'case' || c.type === 'crime') {
        caseIds.add(other)
        provs.push(e.provenance)
      }
    }
    if (caseIds.size >= 2) {
      out.push({
        id: `corr:location:${node.id}`,
        kind: 'RECURRING_LOCATION',
        headline: `${caseIds.size} case records are linked to ${node.label}.`,
        detail: `Linked records: ${[...caseIds].map(label).join('; ')}. Recurring locations often reflect population density or a station's catchment area as much as anything else — check the administrative level before reading it as a hotspot.`,
        strength: caseIds.size >= 4 ? 'HIGH' : 'MEDIUM',
        node_ids: [node.id, ...caseIds],
        provenance: dedupeProv(provs),
      })
    }
  }

  // ── 5. One vehicle across several records ───────────────────────────────
  for (const node of nodes) {
    if (node.type !== 'vehicle' || node.restricted) continue
    const linked = new Set<string>()
    const provs: Provenance[] = []
    for (const e of edges) {
      if (e.source !== node.id && e.target !== node.id) continue
      const other = e.source === node.id ? e.target : e.source
      if (visible(other)) { linked.add(other); provs.push(e.provenance) }
    }
    if (linked.size >= 2) {
      out.push({
        id: `corr:vehicle:${node.id}`,
        kind: 'RECURRING_VEHICLE',
        headline: `Vehicle ${node.label} appears in ${linked.size} separate records.`,
        detail: `Linked to: ${[...linked].map(label).join(', ')}. Every vehicle association in this system is extracted from free-text fields and is unverified — confirm against the vehicle registry before acting on it.`,
        strength: linked.size >= 3 ? 'MEDIUM' : 'LOW',
        node_ids: [node.id, ...linked],
        provenance: dedupeProv(provs),
      })
    }
  }

  // ── 6. Shared address between people ────────────────────────────────────
  for (const node of nodes) {
    if (node.type !== 'location' || node.restricted) continue
    const residents = new Set<string>()
    const provs: Provenance[] = []
    for (const e of edges) {
      if (e.type !== 'RESIDES_AT') continue
      if (e.target !== node.id) continue
      if (visible(e.source)) { residents.add(e.source); provs.push(e.provenance) }
    }
    if (residents.size >= 2) {
      out.push({
        id: `corr:address:${node.id}`,
        kind: 'SHARED_ADDRESS',
        headline: `${residents.size} individuals are recorded at ${node.label}.`,
        detail: `Recorded residents: ${[...residents].map(label).join(', ')}. Shared addresses are usually families or neighbours; the connection is only investigative if the records were filed independently.`,
        strength: residents.size >= 3 ? 'MEDIUM' : 'LOW',
        node_ids: [node.id, ...residents],
        provenance: dedupeProv(provs),
      })
    }
  }

  // ── 7. Cross-institution convergence on the subject ─────────────────────
  if (input.subjectId) {
    const subject = visible(input.subjectId)
    if (subject) {
      const institutions = new Set<string>()
      const provs: Provenance[] = []
      for (const p of subject.provenance) {
        if (p.source_institution) institutions.add(p.source_institution)
      }
      for (const e of edges) {
        if (e.source !== subject.id && e.target !== subject.id) continue
        if (e.provenance.source_institution) {
          institutions.add(e.provenance.source_institution)
          provs.push(e.provenance)
        }
      }
      if (institutions.size >= 2) {
        out.push({
          id: `corr:crossinst:${subject.id}`,
          kind: 'CROSS_INSTITUTION',
          headline: `${institutions.size} institutions hold records on ${subject.label}: ${[...institutions].join(', ')}.`,
          detail: 'These records were created independently by each institution. This view is the first place they appear together — confirm the identity match with each owning institution before relying on the combined picture.',
          strength: institutions.size >= 3 ? 'HIGH' : 'MEDIUM',
          node_ids: [subject.id],
          provenance: dedupeProv(provs),
        })
      }
    }
  }

  // ── 8. Temporal clustering ──────────────────────────────────────────────
  const dated = input.timeline
    .filter(t => !byId.get(t.node_id)?.restricted)
    .slice()
    .sort((a, b) => a.at.localeCompare(b.at))
  if (dated.length >= 3) {
    const WINDOW_DAYS = 30
    let bestRun: TimelineEvent[] = []
    for (let i = 0; i < dated.length; i++) {
      const run: TimelineEvent[] = [dated[i]]
      const start = new Date(dated[i].at).getTime()
      for (let j = i + 1; j < dated.length; j++) {
        if ((new Date(dated[j].at).getTime() - start) / 86_400_000 > WINDOW_DAYS) break
        run.push(dated[j])
      }
      if (run.length > bestRun.length) bestRun = run
    }
    if (bestRun.length >= 3) {
      const from = bestRun[0].at.slice(0, 10)
      const to = bestRun[bestRun.length - 1].at.slice(0, 10)
      out.push({
        id: `corr:temporal:${from}`,
        kind: 'TEMPORAL_CLUSTER',
        headline: `${bestRun.length} recorded events fall within ${WINDOW_DAYS} days (${from} to ${to}).`,
        detail: bestRun.map(e => `${e.at.slice(0, 10)} — ${e.title}`).join('; ') + '. Clustering may reflect an actual burst of activity or simply a batch of records entered at the same time.',
        strength: bestRun.length >= 5 ? 'MEDIUM' : 'LOW',
        node_ids: [...new Set(bestRun.map(e => e.node_id))],
        provenance: dedupeProv(bestRun.map(e => e.provenance)),
      })
    }
  }

  // ── 9. Geographic clustering ────────────────────────────────────────────
  const districts = new Map<string, GeoPoint[]>()
  for (const g of input.geo) {
    if (byId.get(g.node_id)?.restricted) continue
    const key = g.district || g.province
    if (!key) continue
    const list = districts.get(key) ?? []
    list.push(g)
    districts.set(key, list)
  }
  for (const [district, points] of districts) {
    if (points.length < 3) continue
    const kinds = new Set(points.map(p => p.kind))
    out.push({
      id: `corr:geo:${district}`,
      kind: 'GEOGRAPHIC_CLUSTER',
      headline: `${points.length} mapped locations linked to this subject fall in ${district}.`,
      detail: `Location types present: ${[...kinds].map(k => k.toLowerCase().replace(/_/g, ' ')).join(', ')}. Concentration in one district frequently just reflects where the subject lives — compare against the subject's recorded address before treating it as an operating area.`,
      strength: points.length >= 5 ? 'MEDIUM' : 'LOW',
      node_ids: [...new Set(points.map(p => p.node_id))],
      provenance: dedupeProv(points.map(p => p.provenance)),
    })
  }

  // ── 10. Separate investigations joined by a shared entity ───────────────
  for (const node of nodes) {
    if (node.restricted) continue
    if (!['phone', 'email', 'nid', 'vehicle', 'location'].includes(node.type)) continue
    const caseInstitutions = new Map<string, Set<string>>()
    for (const e of edges) {
      if (e.source !== node.id && e.target !== node.id) continue
      const other = e.source === node.id ? e.target : e.source
      const n = visible(other)
      if (!n) continue
      // Walk one hop further: which cases does the neighbour belong to?
      for (const e2 of edges) {
        if (!isCaseRole(e2.type)) continue
        if (e2.source !== n.id && e2.target !== n.id) continue
        const cid = e2.source === n.id ? e2.target : e2.source
        const c = visible(cid)
        if (!c || c.type !== 'case') continue
        const set = caseInstitutions.get(cid) ?? new Set<string>()
        for (const i of c.institutions) set.add(i)
        caseInstitutions.set(cid, set)
      }
    }
    const institutionSet = new Set([...caseInstitutions.values()].flatMap(s => [...s]))
    if (caseInstitutions.size >= 2 && institutionSet.size >= 2) {
      out.push({
        id: `corr:bridge:${node.id}`,
        kind: 'INVESTIGATION_BRIDGE',
        headline: `${node.label} connects ${caseInstitutions.size} case files held by ${institutionSet.size} different institutions.`,
        detail: `Connected cases: ${[...caseInstitutions.keys()].map(label).join('; ')}. Neither institution's own case file shows this link — it exists only when the records are read together.`,
        strength: 'HIGH',
        node_ids: [node.id, ...caseInstitutions.keys()],
        provenance: node.provenance.slice(0, 4),
      })
    }
  }

  // Strongest first, then largest — the investigator reads top-down.
  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 }
  return out
    .sort((a, b) => rank[a.strength] - rank[b.strength] || b.node_ids.length - a.node_ids.length)
    .slice(0, 40)
}

function dedupeProv(list: Provenance[]): Provenance[] {
  const seen = new Set<string>()
  const out: Provenance[] = []
  for (const p of list) {
    const key = `${p.source_table}:${p.source_id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
    if (out.length >= 8) break
  }
  return out
}

/** Node types that are useful as graph "hubs" when laying out a large graph. */
export function hubScore(node: GraphNode, edges: GraphEdge[]): number {
  let degree = 0
  for (const e of edges) if (e.source === node.id || e.target === node.id) degree++
  return degree
}

export { parseNodeId }
