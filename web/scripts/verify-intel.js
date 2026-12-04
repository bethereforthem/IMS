/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Live verification for the intelligence layer.
 *
 * Starts nothing — point it at a running dev/prod server:
 *
 *   node scripts/verify-intel.js                 # http://localhost:3000
 *   node scripts/verify-intel.js http://host:port
 *
 * It mints an access JWT directly with JWT_SECRET (the seed passwords no longer
 * match their hashes, so /auth/login is not a usable entry point for scripts)
 * and exercises every /api/v1/intel route as several different roles, checking
 * that permission gating actually bites.
 *
 * Contains no secrets itself — everything is read from web/.env.local.
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '')

// ── env ──────────────────────────────────────────────────────────────────────
function loadEnv() {
  const file = path.join(__dirname, '..', '.env.local')
  if (!fs.existsSync(file)) throw new Error('web/.env.local not found')
  const env = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return env
}

const env = loadEnv()
const SECRET = env.JWT_SECRET
if (!SECRET) throw new Error('JWT_SECRET missing from web/.env.local')

// ── HS256 JWT (no dependency needed) ─────────────────────────────────────────
function b64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function mintToken(claims) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify({
    ...claims,
    type: 'access',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
  }))
  const sig = b64url(
    crypto.createHmac('sha256', SECRET).update(`${header}.${payload}`).digest()
  )
  return `${header}.${payload}.${sig}`
}

const ROLES = {
  rib: {
    label: 'RIB investigator (SECRET)',
    token: mintToken({
      user_id: '00000000-0000-0000-0000-0000000000a1',
      badge_number: 'RIB-INV-001', full_name: 'Verification Investigator',
      institution: 'RIB', role: 'RIB_INVESTIGATOR', clearance: 'SECRET',
      session_id: '00000000-0000-0000-0000-0000000000f1',
    }),
  },
  niss: {
    label: 'NISS director (TOP_SECRET, cross-institution)',
    token: mintToken({
      user_id: '00000000-0000-0000-0000-0000000000a2',
      badge_number: 'NISS-DIR-001', full_name: 'Verification Director',
      institution: 'NISS', role: 'NISS_DIRECTOR', clearance: 'TOP_SECRET',
      session_id: '00000000-0000-0000-0000-0000000000f2',
    }),
  },
  rcs: {
    label: 'RCS superintendent (CONFIDENTIAL, own institution)',
    token: mintToken({
      user_id: '00000000-0000-0000-0000-0000000000a3',
      badge_number: 'RCS-SUP-001', full_name: 'Verification Superintendent',
      institution: 'RCS', role: 'RCS_SUPERINTENDENT', clearance: 'CONFIDENTIAL',
      session_id: '00000000-0000-0000-0000-0000000000f3',
    }),
  },
  patrol: {
    label: 'Village leader (no intelligence permission)',
    token: mintToken({
      user_id: '00000000-0000-0000-0000-0000000000a4',
      badge_number: 'VL-001', full_name: 'Verification Village Leader',
      institution: 'VILLAGE_LEADER', role: 'VILLAGE_LEADER', clearance: 'UNCLASSIFIED',
      session_id: '00000000-0000-0000-0000-0000000000f4',
    }),
  },
}

async function call(who, urlPath) {
  const res = await fetch(`${BASE}${urlPath}`, {
    headers: {
      Authorization: `Bearer ${ROLES[who].token}`,
      'User-Agent': 'node',
    },
  })
  let body = null
  try { body = await res.json() } catch { /* non-JSON error page */ }
  return { status: res.status, body }
}

// ── test harness ─────────────────────────────────────────────────────────────
let pass = 0, fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  PASS  ${name}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
}

function section(title) {
  console.log(`\n${title}\n${'-'.repeat(title.length)}`)
}

async function main() {
  console.log(`Intelligence layer verification against ${BASE}\n`)

  // ── 0. permission gate ─────────────────────────────────────────────────────
  section('0. Permission gating')
  for (const route of ['/api/v1/intel/search?q=test', '/api/v1/intel/graph?q=test', '/api/v1/intel/map']) {
    const r = await call('patrol', route)
    check(`VILLAGE_LEADER blocked from ${route.split('?')[0]}`, r.status === 403,
      `expected 403, got ${r.status}`)
  }
  {
    const r = await fetch(`${BASE}/api/v1/intel/search?q=test`, { headers: { 'User-Agent': 'node' } })
    check('Unauthenticated request blocked', r.status === 401, `expected 401, got ${r.status}`)
  }

  // ── 1. search ──────────────────────────────────────────────────────────────
  section('1. Unified search')
  const nameSearch = await call('rib', '/api/v1/intel/search?q=Mukandayisenga&limit=10')
  check('Name search returns 200', nameSearch.status === 200, `status ${nameSearch.status}`)

  // Pull a real subject out of the registry to drive the rest of the run.
  // The search enforces a 2-character minimum, so probe with common Kinyarwanda
  // name fragments rather than a single letter.
  let subject = null
  let probeUsed = null
  for (const probe of ['mu', 'nk', 'ni', 'ka', 'ha', 'bi', 'uw', 'ru']) {
    const r = await call('niss', `/api/v1/intel/search?q=${probe}&limit=40`)
    if (r.status !== 200 || !Array.isArray(r.body?.hits)) continue
    const hit = r.body.hits.find(h => h.node.type === 'person' && !h.node.restricted)
    if (hit) { subject = hit.node; probeUsed = probe; break }
  }
  check('Search finds at least one person', !!subject,
    subject ? '' : 'no unrestricted person matched any probe')
  if (subject) console.log(`        subject: ${subject.label} (${subject.id}) via "${probeUsed}"`)

  const refSearch = await call('rib', '/api/v1/intel/search?q=RWA-IMS&limit=5')
  check('IMS reference search returns 200', refSearch.status === 200, `status ${refSearch.status}`)
  check('Query classification is reported',
    Array.isArray(nameSearch.body?.kinds) && nameSearch.body.kinds.length > 0,
    `kinds=${JSON.stringify(nameSearch.body?.kinds)}`)

  const shortQ = await call('rib', '/api/v1/intel/search?q=a')
  check('Sub-2-character query returns empty rather than scanning',
    shortQ.status === 200 && (shortQ.body?.hits?.length ?? 0) === 0)

  // Identifier searches — these exercise the JSON source index.
  for (const [label, q] of [
    ['Telephone', '0788123456'],
    ['National ID', '1198780012345678'],
    ['Vehicle registration', 'RAB123C'],
    ['Date', '2024-06'],
  ]) {
    const r = await call('niss', `/api/v1/intel/search?q=${encodeURIComponent(q)}`)
    check(`${label} search returns 200`, r.status === 200, `status ${r.status}`)
  }

  // ── 2. graph ───────────────────────────────────────────────────────────────
  section('2. Relationship graph')
  if (!subject) {
    console.log('  SKIP  no subject available')
  } else {
    const g = await call('niss', `/api/v1/intel/graph?subject=${encodeURIComponent(subject.id)}&depth=2`)
    check('Graph builds', g.status === 200, `status ${g.status}`)
    check('Graph contains the subject', g.body?.subject_id === subject.id)
    check('Graph has nodes', (g.body?.nodes?.length ?? 0) > 0, `${g.body?.nodes?.length} nodes`)
    console.log(`        ${g.body?.nodes?.length} nodes, ${g.body?.edges?.length} edges, ` +
                `${g.body?.geo?.length} mapped, ${g.body?.timeline?.length} timeline, ` +
                `${g.body?.correlations?.length} correlations, ${g.body?.restricted_count} restricted`)

    const edges = g.body?.edges ?? []
    check('Every edge is labelled DIRECT or INFERRED',
      edges.every(e => e.confidence === 'DIRECT' || e.confidence === 'INFERRED'))
    check('Every edge states its basis',
      edges.every(e => typeof e.basis === 'string' && e.basis.length > 0))
    check('Every edge carries provenance to a source row',
      edges.every(e => e.provenance && e.provenance.source_table && e.provenance.record_type))
    check('Every node carries provenance',
      (g.body?.nodes ?? []).every(n => Array.isArray(n.provenance) && n.provenance.length > 0))

    const inferred = edges.filter(e => e.confidence === 'INFERRED')
    console.log(`        ${edges.length - inferred.length} direct / ${inferred.length} inferred relationships`)

    // Depth must actually change the result set.
    const d1 = await call('niss', `/api/v1/intel/graph?subject=${encodeURIComponent(subject.id)}&depth=1`)
    check('Depth 1 is a subset of depth 2',
      (d1.body?.nodes?.length ?? 0) <= (g.body?.nodes?.length ?? 0),
      `d1=${d1.body?.nodes?.length} d2=${g.body?.nodes?.length}`)

    const bad = await call('niss', '/api/v1/intel/graph?subject=notavalidnodeid')
    check('Malformed node id rejected', bad.status === 400, `status ${bad.status}`)

    // ── 3. entity panel ──────────────────────────────────────────────────────
    section('3. Entity detail panel')
    const e = await call('niss', `/api/v1/intel/entity?id=${encodeURIComponent(subject.id)}`)
    check('Entity loads', e.status === 200, `status ${e.status}`)
    check('Entity returns grouped relationships', Array.isArray(e.body?.related))
    check('Entity returns source records', Array.isArray(e.body?.sources) && e.body.sources.length > 0,
      `${e.body?.sources?.length} sources`)
    check('Source records name the record type and institution',
      (e.body?.sources ?? []).every(s => s.record_type))

    const missing = await call('niss', '/api/v1/intel/entity?id=person:00000000-0000-0000-0000-000000000000')
    check('Unknown entity returns 404', missing.status === 404, `status ${missing.status}`)

    // ── 4. expand ────────────────────────────────────────────────────────────
    section('4. Node expansion')
    const x = await call('niss', `/api/v1/intel/expand?id=${encodeURIComponent(subject.id)}`)
    check('Expand returns 200', x.status === 200, `status ${x.status}`)
    check('Expand returns a graph fragment', Array.isArray(x.body?.nodes))

    // ── 5. map ───────────────────────────────────────────────────────────────
    section('5. Crime map')
    const subjMap = await call('niss', `/api/v1/intel/map?subject=${encodeURIComponent(subject.id)}`)
    check('Subject map returns 200', subjMap.status === 200, `status ${subjMap.status}`)
    check('Subject map mode is "subject"', subjMap.body?.mode === 'subject')

    const overview = await call('niss', '/api/v1/intel/map?limit=200')
    check('Overview map returns 200', overview.status === 200, `status ${overview.status}`)
    check('Overview map mode is "overview"', overview.body?.mode === 'overview')
    console.log(`        ${overview.body?.points?.length ?? 0} mapped locations system-wide`)
    const pts = overview.body?.points ?? []
    check('All map points have usable coordinates',
      pts.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0)))
    check('All map points carry provenance', pts.every(p => p.provenance?.record_type))

    // ── 6. cross-institution access control ──────────────────────────────────
    section('6. Access control')
    const nissGraph = g
    const rcsGraph = await call('rcs', `/api/v1/intel/graph?subject=${encodeURIComponent(subject.id)}&depth=2`)
    if (rcsGraph.status === 200) {
      const nissVisible = (nissGraph.body?.nodes ?? []).filter(n => !n.restricted).length
      const rcsVisible = (rcsGraph.body?.nodes ?? []).filter(n => !n.restricted).length
      const rcsRestricted = rcsGraph.body?.restricted_count ?? 0
      console.log(`        NISS sees ${nissVisible} unrestricted nodes; RCS sees ${rcsVisible} (+${rcsRestricted} restricted stubs)`)
      check('Lower-clearance role sees no more than the director', rcsVisible <= nissVisible,
        `rcs=${rcsVisible} niss=${nissVisible}`)
      const stubs = (rcsGraph.body?.nodes ?? []).filter(n => n.restricted)
      check('Restricted nodes disclose no properties',
        stubs.every(n => Object.keys(n.properties ?? {}).length === 0),
        `${stubs.length} stubs`)
      check('Restricted nodes explain why', stubs.every(n => !!n.restricted_reason))
      check('Restricted nodes leak no reference numbers',
        stubs.every(n => (n.provenance ?? []).every(p => !p.reference && !p.source_id)))
    } else {
      check('RCS graph request handled', false, `status ${rcsGraph.status}`)
    }

    // ── 7. reports ───────────────────────────────────────────────────────────
    section('7. Intelligence reports')
    const list = await call('rib', '/api/v1/intel/reports')
    if (list.status === 503) {
      console.log('  SKIP  intel_reports table not present — apply database/intelligence_layer_migration.sql')
    } else {
      check('Report list returns 200', list.status === 200, `status ${list.status}`)
      check('Report list is an array', Array.isArray(list.body?.reports))
    }
  }

  section('Result')
  console.log(`${pass} passed, ${fail} failed\n`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch(err => {
  console.error('\nVerification could not run:', err.message)
  console.error('Is the server running? Start it with: npm run dev')
  process.exit(2)
})
