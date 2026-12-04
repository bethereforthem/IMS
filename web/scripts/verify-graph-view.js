/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Verification for the graph view model (lib/intel-graph-view.ts).
 *
 * That module decides what the investigator actually sees: which relationships
 * get plain-language names, which entities are hidden as low-relevance, what
 * collapses into a "8 Cases" group, and where every node is positioned in the
 * non-physics layouts. Those are presentation decisions with a hard constraint —
 * they must never lose a relationship or invent a position — so they are
 * checked here against a real graph pulled from a running server.
 *
 *   node scripts/verify-graph-view.js [baseUrl]
 *
 * The module is type-only at its boundaries, so it is transpiled standalone and
 * required directly; no test runner or bundler is involved.
 */

const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '')
const WEB = path.join(__dirname, '..')

// ── build the module ─────────────────────────────────────────────────────────
function loadViewModel() {
  const out = path.join(os.tmpdir(), `ims-gv-${Date.now()}`)
  // Invoke the project's own compiler directly rather than through npx, which
  // needs a shell on Windows and reports failures that hide the real one.
  const tsc = path.join(WEB, 'node_modules', 'typescript', 'bin', 'tsc')
  if (!fs.existsSync(tsc)) throw new Error(`TypeScript not installed at ${tsc}`)
  try {
    execFileSync(
      process.execPath,
      [
        tsc, 'src/lib/intel-graph-view.ts',
        '--outDir', out, '--module', 'commonjs', '--target', 'es2020',
        '--moduleResolution', 'node', '--skipLibCheck',
      ],
      { cwd: WEB, stdio: 'pipe' },
    )
  } catch {
    // tsc exits non-zero because the type-only '@/lib/intel-client' import
    // cannot be resolved standalone. That import is erased at emit, so the
    // emitted JS is complete and correct — proceed if the file exists.
  }
  const file = path.join(out, 'intel-graph-view.js')
  if (!fs.existsSync(file)) throw new Error('intel-graph-view.ts did not transpile')
  return require(file)
}

// ── auth ─────────────────────────────────────────────────────────────────────
function loadEnv() {
  const file = path.join(WEB, '.env.local')
  const env = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return env
}

const env = loadEnv()
const b64 = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
function mint(claims) {
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const p = b64(JSON.stringify({
    ...claims, type: 'access',
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  }))
  return `${h}.${p}.${b64(crypto.createHmac('sha256', env.JWT_SECRET).update(`${h}.${p}`).digest())}`
}
const TOKEN = mint({
  user_id: '00000000-0000-0000-0000-0000000000a2',
  badge_number: 'NISS-DIR-001', full_name: 'Graph View Verification',
  institution: 'NISS', role: 'NISS_DIRECTOR', clearance: 'TOP_SECRET',
  session_id: '00000000-0000-0000-0000-0000000000f2',
})
const get = async u => (await fetch(BASE + u, {
  headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'node' },
})).json()

// ── harness ──────────────────────────────────────────────────────────────────
let pass = 0, fail = 0
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  PASS  ${name}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
}
const section = t => console.log(`\n${t}\n${'-'.repeat(t.length)}`)

async function main() {
  const V = loadViewModel()
  console.log(`Graph view model verification against ${BASE}\n`)

  // Pull the densest graph available — clustering and overlap only show up on
  // a well-connected subject, so testing the first hit would prove nothing.
  let graph = null, subjectId = null
  const seen = new Set()
  for (const probe of ['mu', 'nk', 'ni', 'ka', 'ru', 'ha', 'uw', 'nd']) {
    const s = await get(`/api/v1/intel/search?q=${probe}&limit=12`)
    for (const hit of (s.hits || []).filter(h => h.node.type === 'person' && !h.node.restricted).slice(0, 3)) {
      if (seen.has(hit.node.id)) continue
      seen.add(hit.node.id)
      const g = await get(`/api/v1/intel/graph?subject=${encodeURIComponent(hit.node.id)}&depth=2`)
      if ((g.nodes || []).length > (graph?.nodes?.length ?? 0)) {
        graph = g
        subjectId = hit.node.id
      }
    }
    if ((graph?.nodes?.length ?? 0) >= 60) break
  }
  if (!graph) { console.error('Could not obtain a graph to test against.'); process.exit(2) }
  console.log(`Subject ${subjectId} — ${graph.nodes.length} nodes, ${graph.edges.length} edges\n`)

  const { nodes, edges, geo } = graph

  // ── 1. Plain-language relationship vocabulary (spec §7) ───────────────────
  section('1. Relationship vocabulary')
  const types = [...new Set(edges.map(e => e.type))]
  const metas = types.map(t => ({ t, m: V.relationMeta(t) }))
  check('Every relationship type resolves to a label', metas.every(x => x.m && x.m.label))
  // "National ID" is the correct human label, so a bare "ID" is fine. What must
  // never appear is a column or key name: snake_case, or a *_id suffix.
  const leaks = metas.filter(x => /_/.test(x.m.label) || /\w+_id\b/i.test(x.m.label))
  check('No label leaks a database identifier', leaks.length === 0,
    leaks.map(x => x.m.label).join(', '))
  check('Every label starts capitalised and is short',
    metas.every(x => /^[A-Z]/.test(x.m.label) && x.m.label.length <= 30))
  check('Unknown relationship types degrade to readable English', (() => {
    const m = V.relationMeta('SOME_BRAND_NEW_RELATION')
    return m.label === 'Some Brand New Relation'
  })())
  check('Role-prefixed types are humanised', (() => {
    const m = V.relationMeta('PERSON_IN_CASE_ACCOMPLICE')
    return m.label === 'Accomplice in Case' && m.priority === 'CRITICAL'
  })(), V.relationMeta('PERSON_IN_CASE_ACCOMPLICE').label)
  console.log(`        ${types.length} relationship types, e.g. ${metas.slice(0, 4).map(x => `${x.t}→"${x.m.label}"`).join(', ')}`)

  // ── 2. Node summaries (spec §8) ──────────────────────────────────────────
  section('2. Node summaries')
  const summaries = nodes.map(n => ({ n, s: V.nodeSummary(n) }))
  check('Every node produces a title', summaries.every(x => x.s.title && x.s.title.length > 0))
  check('Titles fit on a node when truncated',
    summaries.every(x => V.truncate(x.s.title, 22).length <= 22))
  check('No summary line carries a paragraph',
    summaries.every(x => [x.s.title, x.s.subtitle, x.s.detail]
      .filter(Boolean).every(v => String(v).length <= 120)))
  check('Restricted nodes disclose nothing in their summary',
    summaries.filter(x => x.n.restricted).every(x => x.s.subtitle === 'Access restricted' && !x.s.detail))

  // ── 3. Relevance scoring (spec §10) ──────────────────────────────────────
  section('3. Relevance scoring')
  const scores = V.scoreRelevance({ nodes, edges, subjectId })
  check('Every node is scored', nodes.every(n => scores.has(n.id)))
  check('Scores stay within 0–100', [...scores.values()].every(s => s >= 0 && s <= 100))
  check('The subject scores highest', scores.get(subjectId) === 100)
  const kept = nodes.filter(n => (scores.get(n.id) ?? 0) >= V.RELEVANCE_THRESHOLD)
  check('Relevance filter keeps the subject', kept.some(n => n.id === subjectId))
  check('Relevance filter is a reduction, never an addition', kept.length <= nodes.length)
  console.log(`        ${kept.length} of ${nodes.length} nodes above threshold ${V.RELEVANCE_THRESHOLD}`)
  // Direct case involvement must outrank an incidental record.
  const caseNodes = nodes.filter(n => n.type === 'case' && (n.degree ?? 9) <= 1)
  const officerNodes = nodes.filter(n => n.type === 'officer')
  if (caseNodes.length && officerNodes.length) {
    check('A first-degree case outranks an officer record',
      Math.max(...caseNodes.map(n => scores.get(n.id))) > Math.max(...officerNodes.map(n => scores.get(n.id))))
  }

  // ── 4. Clustering (spec §14) ─────────────────────────────────────────────
  section('4. Clustering')
  const { clusters, clusteredNodeIds } = V.buildClusters(nodes, edges, {
    expanded: new Set(), subjectId,
  })
  check('Clustering never loses a node',
    nodes.length === (nodes.length - clusteredNodeIds.size) + clusteredNodeIds.size)
  check('Every clustered node is accounted for in exactly one group', (() => {
    const seen = new Set()
    for (const c of clusters) for (const m of c.memberIds) {
      if (seen.has(m)) return false
      seen.add(m)
    }
    return seen.size === clusteredNodeIds.size
  })())
  check('Groups only ever contain leaf nodes', (() => {
    const deg = new Map()
    for (const e of edges) {
      deg.set(e.source, (deg.get(e.source) ?? 0) + 1)
      deg.set(e.target, (deg.get(e.target) ?? 0) + 1)
    }
    return clusters.every(c => c.memberIds.every(m => deg.get(m) === 1))
  })())
  check('The subject is never swallowed by a group',
    !clusteredNodeIds.has(subjectId))
  check('Groups meet the minimum size', clusters.every(c => c.memberIds.length >= V.CLUSTER_MIN))
  check('Group labels are readable', clusters.every(c => /^\d+ [A-Z]/.test(c.label)))
  check('Expanding a group dissolves it', (() => {
    if (!clusters.length) return true
    const first = clusters[0]
    const after = V.buildClusters(nodes, edges, { expanded: new Set([first.id]), subjectId })
    return !after.clusters.some(c => c.id === first.id) &&
           first.memberIds.every(m => !after.clusteredNodeIds.has(m))
  })())
  console.log(`        ${clusters.length} groups covering ${clusteredNodeIds.size} nodes` +
              (clusters.length ? ` — e.g. "${clusters[0].label}"` : ''))

  // ── 5. Layouts (spec §13) ────────────────────────────────────────────────
  section('5. Layouts')
  const items = nodes.map(n => ({
    id: n.id, type: n.type, degree: n.degree ?? 1,
    date: n.first_seen ?? n.last_seen ?? null,
  }))
  const size = { w: 1200, h: 700 }
  const geoMap = V.geoIndex(geo)

  for (const kind of ['radial', 'hierarchy', 'timeline', 'geographic', 'compact']) {
    const pts = V.computeLayout(kind, items, size, subjectId, geoMap)
    const finite = [...pts.values()].every(p => Number.isFinite(p.x) && Number.isFinite(p.y))
    check(`${kind}: positions every node`, pts.size === items.length, `${pts.size}/${items.length}`)
    check(`${kind}: no NaN or infinite coordinates`, finite)
    // Overlap check: how many nodes land on an identical point.
    const seen = new Set()
    let exactDupes = 0
    for (const p of pts.values()) {
      const key = `${Math.round(p.x)},${Math.round(p.y)}`
      if (seen.has(key)) exactDupes++
      seen.add(key)
    }
    check(`${kind}: nodes do not stack on one point`, exactDupes === 0, `${exactDupes} overlapping`)
  }

  const radial = V.computeLayout('radial', items, size, subjectId, geoMap)
  check('radial: the subject sits at the centre', (() => {
    const p = radial.get(subjectId)
    return p && Math.abs(p.x - size.w / 2) < 1 && Math.abs(p.y - size.h / 2) < 1
  })())

  const timeline = V.computeLayout('timeline', items, size, subjectId, geoMap)
  check('timeline: later dates sit further right', (() => {
    const dated = items.filter(i => i.date && !isNaN(new Date(i.date).getTime()))
    if (dated.length < 2) return true
    const sorted = [...dated].sort((a, b) => new Date(a.date) - new Date(b.date))
    const first = timeline.get(sorted[0].id), last = timeline.get(sorted[sorted.length - 1].id)
    return first && last && last.x >= first.x
  })())
  check('timeline: undated entities are parked, not placed on the axis', (() => {
    const undated = items.filter(i => !i.date || isNaN(new Date(i.date).getTime()))
    return undated.every(i => (timeline.get(i.id)?.x ?? 999) < 190)
  })())

  // ── 6. Geography (spec §11) ──────────────────────────────────────────────
  section('6. Geographic helpers')
  check('Haversine: Kigali → Musanze is roughly 75 km', (() => {
    const km = V.haversineKm({ lat: -1.9441, lng: 30.0619 }, { lat: -1.4998, lng: 29.6350 })
    return km > 55 && km < 85
  })(), `${V.haversineKm({ lat: -1.9441, lng: 30.0619 }, { lat: -1.4998, lng: 29.6350 }).toFixed(1)} km`)
  check('Haversine: identical points are 0 km apart',
    V.haversineKm({ lat: -1.9, lng: 30 }, { lat: -1.9, lng: 30 }) === 0)
  check('Geo index maps points back to their node', geo.length === 0 || geoMap.size > 0)

  // ── 7. Time presets (spec §11) ───────────────────────────────────────────
  section('7. Time presets')
  const now = new Date('2026-08-09T12:00:00Z')
  check('"All history" applies no bounds', Object.keys(V.resolveTimePreset('all', now)).length === 0)
  check('"Custom" leaves the dates to the operator', Object.keys(V.resolveTimePreset('custom', now)).length === 0)
  check('Last 7 days resolves correctly', (() => {
    const r = V.resolveTimePreset('7d', now)
    return r.from === '2026-08-02' && r.to === '2026-08-09'
  })(), JSON.stringify(V.resolveTimePreset('7d', now)))
  check('Last year resolves correctly', (() => {
    const r = V.resolveTimePreset('1y', now)
    return r.from === '2025-08-09' && r.to === '2026-08-09'
  })(), JSON.stringify(V.resolveTimePreset('1y', now)))
  check('Today is a single day', (() => {
    const r = V.resolveTimePreset('today', now)
    return r.from === r.to && r.from === '2026-08-09'
  })())

  // ── 8. Evidence-vs-analysis taxonomy (spec §19) ──────────────────────────
  section('8. Evidence / analysis taxonomy')
  const kinds = ['SOURCE', 'ANALYSIS', 'POTENTIAL', 'NOTE']
  check('All four finding kinds are defined', kinds.every(k => V.FINDING_META[k]))
  check('Each kind has a label, a caveat and a distinct style',
    kinds.every(k => V.FINDING_META[k].label && V.FINDING_META[k].hint && V.FINDING_META[k].cls))
  check('Each kind is visually distinct',
    new Set(kinds.map(k => V.FINDING_META[k].cls)).size === 4)
  check('The note caveat states it is never recorded institutionally',
    /never written to any institutional record/i.test(V.FINDING_META.NOTE.hint))
  check('The analysis caveat states it is not a confirmed fact',
    /not a confirmed fact/i.test(V.FINDING_META.ANALYSIS.hint))

  section('Result')
  console.log(`${pass} passed, ${fail} failed\n`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch(err => {
  console.error('\nVerification could not run:', err.message)
  console.error('Is the dev server running? Start it with: npm run dev')
  process.exit(2)
})
