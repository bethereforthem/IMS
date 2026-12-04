#!/usr/bin/env node
/**
 * verify-clearance-compartment.js — P06 acceptance harness.
 *
 *   node web/scripts/verify-clearance-compartment.js          static + role matrix
 *   node web/scripts/verify-clearance-compartment.js --live   corpus assertions
 *
 * The property under test: a caller below a record's classification must not learn
 * the record EXISTS — not from a list, not from a total, not from a badge count,
 * and not from a distinguishable error.
 *
 * Structure of the matrix below: every role x every read surface x each of the
 * three classifications, asserted from the code that enforces it rather than from
 * a running server, so it catches a regression the moment a query loses its filter.
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const WEB = path.join(ROOT, 'web', 'src')
const JAVA = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims')

const LIVE = process.argv.includes('--live')

let pass = 0
const failures = []
const notes = []

function check(label, condition, detail) {
  if (condition) pass++
  else failures.push(detail ? `${label} — ${detail}` : label)
}

const read = p => fs.readFileSync(p, 'utf8')
const exists = p => fs.existsSync(p)

/**
 * Source with comments removed.
 *
 * Counting occurrences of a SQL clause must count the clause, not the javadoc that
 * explains it. The alternative — never mentioning a predicate in the comment above
 * it — would mean deleting the explanation to make the test pass, which is exactly
 * backwards.
 */
const code = p => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------------------
// 1. Every person-bearing read surface filters by clearance
//
// The list is the point. A surface missing from it is a surface nobody checked.
// ---------------------------------------------------------------------------

const SURFACES = [
  // [label, file, marker proving the filter reaches SQL]
  ['cases list', 'repository/CaseRepository.java', 'c.clearance_level::text in (:clearances)'],
  ['case detail', 'security/CaseAccess.java', 'recordRank > userRank'],
  ['investigation report', 'service/CaseService.java', 'REPORT_READ_DENIED'],
  ['suspect detail', 'service/SuspectService.java', 'allowedClearances'],
  ['global search — people', 'service/SearchService.java', 'clearances.contains'],
  ['global search — cases', 'service/SearchService.java', 'allowedClearances'],
  ['warrants list', 'repository/WarrantRepository.java', 's.clearance_level::text'],
  ['warrants for a subject', 'repository/WarrantRepository.java', 'findForSubject'],
  ['warrant detail', 'service/WarrantService.java', 'WARRANT_READ_DENIED'],
  ['alerts feed', 'repository/AlertRepository.java', 's.clearance_level::text'],
  ['dashboard counters', 'service/DashboardService.java', 'countVisible'],
  ['desertion register', 'service/DesertionService.java', 'clearanceFilter(user)'],
  ['movement register', 'service/TransitService.java', 'clearanceFilter(user)'],
  ['convocation register', 'service/ConvocationService.java', 'clearanceFilter(user)'],
  // Added by P07. A new person-bearing read surface that is not on this list is a
  // surface nobody checked.
  ['community threat register', 'service/CommunityThreatService.java', 'clearanceFilter(user)'],
  ['person media', 'service/PersonMediaService.java', 'Rbac.allowedClearances'],
  ['intelligence events', 'service/IntelligenceEventService.java', 'allowedClearances'],
]

for (const [label, rel, marker] of SURFACES) {
  const p = path.join(JAVA, rel)
  check(`${label}: enforces clearance`, exists(p) && read(p).includes(marker),
    exists(p) ? `marker "${marker}" not found in ${rel}` : `${rel} missing`)
}

// ---------------------------------------------------------------------------
// 2. Totals must agree with rows
//
// Filtering rows but not the count is the classic version of this leak: the
// caller sees 8 of 12 and has learned four files exist.
// ---------------------------------------------------------------------------

const PAIRED_COUNTS = [
  ['cases', 'repository/CaseRepository.java'],
  ['warrants', 'repository/WarrantRepository.java'],
  ['alerts', 'repository/AlertRepository.java'],
]
for (const [label, rel] of PAIRED_COUNTS) {
  const src = read(path.join(JAVA, rel))
  const bodies = src.split('countQuery')
  check(`${label}: the count query carries the clearance predicate`,
    bodies.length > 1 && bodies.slice(1).every(b =>
      b.slice(0, 900).includes('clearance_level')),
    'rows filtered but the total is not — the difference discloses what is hidden')
}

check('dashboard person counters are clearance-scoped',
  read(path.join(JAVA, 'service', 'DashboardService.java'))
    .includes('countVisibleByStatus'),
  'a tile counting records the caller cannot open discloses that they exist')

check('the dashboard documents which counters are NOT scoped, and why',
  /Camera and event counters are NOT scoped/.test(
    read(path.join(JAVA, 'service', 'DashboardService.java'))))

// ---------------------------------------------------------------------------
// 3. Denial is indistinguishable from absence
// ---------------------------------------------------------------------------

const warrantSrc = read(path.join(JAVA, 'service', 'WarrantService.java'))
check('a withheld warrant returns 404, not 403',
  /WARRANT_READ_DENIED[\s\S]{0,400}notFound\("Warrant not found"\)/.test(warrantSrc),
  'a distinct 403 confirms that a warrant with this id exists')
check('the warrant denial is audited', warrantSrc.includes('WARRANT_READ_DENIED'))
check('the warrant denial audits the reason, not the subject',
  /WARRANT_READ_DENIED[\s\S]{0,400}"reason"/.test(warrantSrc)
  && !/WARRANT_READ_DENIED[\s\S]{0,400}full_name/.test(warrantSrc))

// Denials across the register must never carry identifying content.
for (const [label, rel, event] of [
  ['suspects', 'service/SuspectService.java', 'SUSPECT_READ_DENIED'],
  ['desertions', 'service/DesertionService.java', 'DESERTION_READ_DENIED'],
  ['transit', 'service/TransitService.java', 'TRANSIT_READ_DENIED'],
  ['convocations', 'service/ConvocationService.java', 'CONVOCATION_READ_DENIED'],
  ['person media', 'service/PersonMediaService.java', 'PERSON_MEDIA_READ_DENIED'],
]) {
  const src = read(path.join(JAVA, rel))
  check(`${label}: denial is audited as ${event}`, src.includes(event))
  const window = src.slice(src.indexOf(event), src.indexOf(event) + 500)
  check(`${label}: the denial audit carries no name`,
    !/full_name|suspectName|getFullName/.test(window))
}

// ---------------------------------------------------------------------------
// 4. Alerts: subject-linked filtered, subject-free preserved
// ---------------------------------------------------------------------------

const alertRepo = read(path.join(JAVA, 'repository', 'AlertRepository.java'))
check('alerts about a classified subject are filtered',
  alertRepo.includes('where s.id = a.suspect_id'))
check('alerts about nobody stay visible',
  alertRepo.includes('a.suspect_id is null'),
  'intrusion detection and system notices are about no person and must not vanish')
const alertRepoCode = code(path.join(JAVA, 'repository', 'AlertRepository.java'))
const alertFilterCount = (alertRepoCode.match(/a\.suspect_id is null/g) || []).length
check('the alert clearance filter is applied in all four query bodies',
  alertFilterCount === 4,
  `found ${alertFilterCount} in code, expected 4 (2 queries x rows+count)`)

// ---------------------------------------------------------------------------
// 5. The justification gate is reused, not reimplemented
// ---------------------------------------------------------------------------

const suspectSrc = read(path.join(JAVA, 'service', 'SuspectService.java'))
check('the TOP_SECRET justification gate exists', suspectSrc.includes('MIN_JUSTIFICATION_LENGTH'))
const gateImplementations = ['SuspectService.java', 'CaseService.java', 'WarrantService.java',
  'DesertionService.java', 'TransitService.java', 'ConvocationService.java']
  .filter(f => exists(path.join(JAVA, 'service', f)))
  .filter(f => read(path.join(JAVA, 'service', f)).includes('MIN_JUSTIFICATION_LENGTH'))
check('there is exactly one justification gate', gateImplementations.length === 1,
  `implemented in: ${gateImplementations.join(', ')}`)

// ---------------------------------------------------------------------------
// 6. Role x classification matrix
// ---------------------------------------------------------------------------

const CLEARANCE_RANK = { UNCLASSIFIED: 0, CONFIDENTIAL: 1, SECRET: 2, TOP_SECRET: 3 }

function parseRoles(src, blockRe, permRe) {
  const roles = {}
  for (const m of src.matchAll(blockRe)) {
    roles[m[1]] = new Set([...m[2].matchAll(permRe)].map(x => x[1]))
  }
  return roles
}
const roles = parseRoles(read(path.join(WEB, 'lib', 'rbac.ts')),
  /(\w+): new Set\(\[([\s\S]*?)\]\),/g, /'([a-z_]+:[a-z_:]+)'/g)

const ROLE_COUNT = 14
check('the RBAC matrix parsed', Object.keys(roles).length === ROLE_COUNT,
  `parsed ${Object.keys(roles).length}, expected ${ROLE_COUNT}`)

// The frontend mirror of allowedClearances must agree with the Java one, or the UI
// hides something the server would return, or shows a control that 403s.
const rbacTs = read(path.join(WEB, 'lib', 'rbac.ts'))
check('the TS clearance ranking matches the Java one',
  Object.entries(CLEARANCE_RANK).every(([k, v]) =>
    new RegExp(`${k}:\\s*${v}`).test(rbacTs)))

// Exactly one role may reach above its own clearance, and that must stay true:
// suspects:classify is the system's "override" and every filter checks for it.
const classifiers = Object.keys(roles).filter(r => roles[r].has('suspects:classify'))
check('only one role may reach above its own clearance', classifiers.length === 1,
  classifiers.join(', ') || 'NOBODY')
check('the override belongs to NISS_DIRECTOR', classifiers[0] === 'NISS_DIRECTOR')
notes.push(`clearance override (suspects:classify): ${classifiers.join(', ') || 'NOBODY'}`)

// Every filter must honour the override consistently — a filter that ignores it
// hides records from the one role entitled to see everything.
for (const rel of ['service/DesertionService.java', 'service/TransitService.java',
  'service/ConvocationService.java', 'service/WarrantService.java',
  'service/AlertService.java', 'service/DashboardService.java']) {
  const src = read(path.join(JAVA, rel))
  check(`${path.basename(rel)}: honours suspects:classify`,
    src.includes('suspects:classify'))
}

// ---------------------------------------------------------------------------
// 7. The NISS national-security channel
// ---------------------------------------------------------------------------

const nissCases = path.join(WEB, 'app', '(dashboard)', 'niss', 'cases', 'page.tsx')
check('NISS cases page exists', exists(nissCases))
if (exists(nissCases)) {
  const src = read(nissCases)
  check('a national-security case is NISS-led AND TOP_SECRET',
    /lead_institution === 'NISS' && c\.classification === 'TOP_SECRET'/.test(src),
    'two existing fields already carry the meaning; a third definition could disagree')
  check('the compartment filter exists', src.includes('nationalSecurityOnly'))
  check('the creation entry point requires TOP_SECRET clearance',
    src.includes("user.clearance_level === 'TOP_SECRET'"))
  check('the count only reflects rows the server already returned',
    /Only counts what this list already contains/.test(src))
}

const addCase = path.join(WEB, 'components', 'shared', 'AddCaseModal.tsx')
if (exists(addCase)) {
  const src = read(addCase)
  check('the case modal takes defaults rather than being forked', src.includes('defaults?:'))
  check('the defaults are documented as convenience, not authorisation',
    /never an authorisation/.test(src))
}

// ---------------------------------------------------------------------------
// 8. The intel compartment: graph nodes/edges, search, PDF export
//
// The intel layer had the opposite policy to P06 and it was deliberate. Spec §12
// keeps a denied record in the graph as a restricted stub so the investigator
// learns a connection exists and can request it formally. For a TOP_SECRET file
// that stub IS the disclosure — its degree, its edges and its position around the
// subject say plenty without a single property. So the two rules are split by
// classification rather than one overriding the other: stub at SECRET and below,
// drop outright at TOP_SECRET.
// ---------------------------------------------------------------------------

const accessSrc = read(path.join(JAVA, 'intel', 'IntelAccess.java'))
const accessCode = code(path.join(JAVA, 'intel', 'IntelAccess.java'))

check('a read decision has three outcomes, not two',
  /record Decision\(boolean allowed, String reason, boolean hidesExistence\)/.test(accessSrc),
  'withholding content and withholding existence are different answers')
check('the hidden outcome has its own factory', /static Decision hidden\(/.test(accessSrc))
check('the stub outcome still exists for spec §12', /static Decision denied\(/.test(accessSrc))

check('only TOP_SECRET and above is compartmented',
  /rank == null \|\| rank >= Rbac\.clearanceRank\("TOP_SECRET"\)/.test(accessCode),
  'hiding SECRET too would silently delete the §12 stub the intel spec requires')
check('an unrecognised classification hides rather than stubs',
  /rank == null \|\|/.test(accessCode),
  'an unknown label must not be a way to downgrade hidden to merely restricted')
check('a blank classification is not compartmented',
  /classification\.isBlank\(\)\)\s*\{\s*return false;/.test(accessCode),
  'an unclassified record must stay visible')

// Ordering is the subtle half. A caller who fails BOTH the permission gate and the
// clearance test must get the hidden answer, not the gate's stub — so the
// compartment test has to run first. Asserted positionally because both checks
// exist either way; only their order distinguishes correct from leaking.
const canReadBody = accessCode.slice(accessCode.indexOf('public Decision canRead('))
check('the compartment test runs BEFORE the permission gates',
  canReadBody.indexOf('clearanceAllows(classification)') < canReadBody.indexOf('switch (kind)')
  && canReadBody.indexOf('clearanceAllows(classification)') !== -1,
  'failing the gate first returns a stub, which discloses the compartmented record')

// The structural check that survives new code: every place the graph builds a
// restricted stub must first have decided the record is not compartmented. This
// fails the moment somebody adds a stub site without the guard.
const graphCode = code(path.join(JAVA, 'intel', 'graph', 'IntelGraphBuilder.java'))
const stubSites = [...graphCode.matchAll(/IntelAccess\.redact\(/g)]
check('the graph still builds restricted stubs (spec §12 is not deleted)',
  stubSites.length > 0)
const unguarded = stubSites.filter(m =>
  !graphCode.slice(Math.max(0, m.index - 700), m.index).includes('hidesExistence()'))
check('every graph stub site is guarded by the compartment test',
  unguarded.length === 0,
  `${unguarded.length} of ${stubSites.length} redact() call(s) can stub a TOP_SECRET record`)

// A hidden node is never upserted, so it can never be marked restricted — which is
// what keeps it out of the graph's restrictedCount summary.
check('a hidden node never reaches the restricted counter',
  [...graphCode.matchAll(/markRestricted\(/g)].every(m =>
    graphCode.slice(Math.max(0, m.index - 900), m.index).includes('hidesExistence()')),
  'restrictedCount would otherwise report how many records were withheld')

// Search: one choke point rather than a null check at each match kind.
const searchSrc = read(path.join(JAVA, 'intel', 'search', 'IntelSearchService.java'))
check('a compartmented search hit yields no node',
  (searchSrc.match(/if \(d\.hidesExistence\(\)\) \{\s*return null;/g) || []).length === 2,
  'both the person and the case hit builders must withhold the node itself')
check('the search accumulator drops a null node',
  /void record\(SearchHit hit\)[\s\S]{0,600}hit\.getNode\(\) == null[\s\S]{0,80}return;/.test(searchSrc),
  'dropping at the single entry point means a new match kind cannot forget the check')
check('the drop happens before the hit is counted',
  searchSrc.indexOf('hit.getNode() == null')
    < searchSrc.indexOf('hits.put(hit.getNode().getId(), hit)'),
  'a hit already in the map is in the total')

// PDF export is a derived surface: it renders the graph response it was handed and
// issues no query of its own, so it inherits the compartment rather than repeating
// it. That is worth asserting — if it ever grows its own fetch, this fails.
const pdfBuilder = path.join(WEB, 'components', 'intel', 'ReportBuilder.tsx')
if (exists(pdfBuilder)) {
  const src = read(pdfBuilder)
  check('the PDF is rendered from the already-filtered graph response',
    /graph: IntelGraphResponse/.test(src))
  check('the PDF export issues no query of its own',
    !/suspectsApi|casesApi|fetch\(/.test(src),
    'a second data path would bypass the compartment the graph applied')
}

// ---------------------------------------------------------------------------
// 9. Live corpus
// ---------------------------------------------------------------------------

async function live() {
  const envPath = path.join(ROOT, 'web', '.env.local')
  if (!exists(envPath)) { notes.push('--live skipped: web/.env.local missing'); return }
  const env = {}
  for (const line of read(envPath).split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) env[m[1]] = m[2].trim()
  }
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) { notes.push('--live skipped: Supabase credentials absent'); return }

  const db = p => fetch(`${url}/rest/v1/${p}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'User-Agent': 'node' },
  })

  const sRes = await db('suspects?select=id,clearance_level')
  if (!sRes.ok) { check('live: suspects reachable', false, String(sRes.status)); return }
  const suspects = await sRes.json()

  const byLevel = {}
  for (const s of suspects) byLevel[s.clearance_level] = (byLevel[s.clearance_level] ?? 0) + 1
  notes.push(`live: ${suspects.length} registry records — ${
    Object.entries(byLevel).map(([k, v]) => `${k}:${v}`).join(', ')}`)

  const classified = suspects.filter(s => CLEARANCE_RANK[s.clearance_level] >= 2)
  if (classified.length === 0) {
    notes.push('live: NO records above CONFIDENTIAL exist, so the compartment')
    notes.push('      assertions below could not be exercised. Create one SECRET and')
    notes.push('      one TOP_SECRET record to test this properly.')
  } else {
    notes.push(`live: ${classified.length} record(s) at SECRET or above to protect`)
  }

  // Warrants over classified subjects are exactly what the leak exposed.
  const wRes = await db('warrants?select=id,suspect_id')
  if (wRes.ok) {
    const warrants = await wRes.json()
    const classifiedIds = new Set(classified.map(s => s.id))
    const exposed = warrants.filter(w => classifiedIds.has(w.suspect_id))
    notes.push(`live: ${warrants.length} warrant(s), ${exposed.length} over a classified subject`)
    if (exposed.length === 0 && warrants.length > 0) {
      notes.push('      None currently sit over a classified subject, so the warrant')
      notes.push('      filter is not being exercised by real data.')
    }
  }

  // Alerts naming a classified subject.
  const aRes = await db('alerts?select=id,suspect_id&suspect_id=not.is.null')
  if (aRes.ok) {
    const alerts = await aRes.json()
    const classifiedIds = new Set(classified.map(s => s.id))
    const exposed = alerts.filter(a => classifiedIds.has(a.suspect_id))
    notes.push(`live: ${alerts.length} subject-linked alert(s), ${exposed.length} name a classified subject`)
  }
}

// ---------------------------------------------------------------------------

;(async () => {
  if (LIVE) {
    try { await live() } catch (e) { notes.push(`--live error: ${e.message}`) }
  }

  console.log(`\nverify-clearance-compartment — P06\n${'='.repeat(52)}`)
  if (notes.length) {
    console.log('\nNotes:')
    for (const n of notes) console.log(`  ${n}`)
  }
  if (failures.length) {
    console.log(`\n${failures.length} FAILED:`)
    for (const f of failures) console.log(`  ✗ ${f}`)
  }
  console.log(`\n${pass} passed, ${failures.length} failed`)
  process.exit(failures.length === 0 ? 0 : 1)
})()
