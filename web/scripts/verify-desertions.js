#!/usr/bin/env node
/**
 * verify-desertions.js — P03 acceptance harness.
 *
 *   node web/scripts/verify-desertions.js          offline structure + role matrix
 *   node web/scripts/verify-desertions.js --live   also probe the live register
 *
 * The role matrix below is the part worth having. The register's whole integrity
 * rests on two asymmetric rules — NISS and RNP READ everything, but NOBODY writes
 * for another institution — and those are easy to state and easy to get subtly
 * wrong. This asserts them for all 13 roles rather than for a sampled one.
 *
 * On vacuous greens: a check that lands on an empty collection passes without
 * testing anything. A 38/38 green run in this repo once hid a bug that broke
 * every case with a populated roster, so the live section asserts over the whole
 * corpus and reports what it actually examined.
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

// ---------------------------------------------------------------------------
// 1. The API surface
// ---------------------------------------------------------------------------

const controllerPath = path.join(JAVA, 'web', 'DesertionController.java')
const servicePath = path.join(JAVA, 'service', 'DesertionService.java')
const accessPath = path.join(JAVA, 'security', 'DesertionAccess.java')

check('DesertionController exists', exists(controllerPath))
check('DesertionService exists', exists(servicePath))
check('DesertionAccess exists', exists(accessPath))

if (exists(controllerPath)) {
  const src = read(controllerPath)
  for (const [verb, mapping] of [
    ['list', '@GetMapping\n'],
    ['stats', '@GetMapping("/stats")'],
    ['get by id', '@GetMapping("/{id}")'],
    ['create', '@PostMapping\n'],
    ['patch', '@PatchMapping("/{id}")'],
    ['resolve', '@PostMapping("/{id}/resolve")'],
  ]) {
    check(`endpoint: ${verb}`, src.includes(mapping))
  }
  check('reads gated on desertion:read',
    (src.match(/hasAuthority\('desertion:read'\)/g) || []).length >= 3)
  check('writes gated on desertion:write',
    (src.match(/hasAuthority\('desertion:write'\)/g) || []).length >= 3)
  check('base path is /api/v1/desertions', src.includes('"/api/v1/desertions"'))
}

// ---------------------------------------------------------------------------
// 2. The two asymmetric access rules
// ---------------------------------------------------------------------------

if (exists(accessPath)) {
  const src = read(accessPath)
  check('read visibility mirrors the case rule',
    src.includes('CaseAccess.CROSS_INSTITUTION'),
    'the two rules must not drift apart')
  check('write is own-institution only',
    src.includes('assertMayWriteFor') && src.includes('may only record its own desertions'))
  check('write has NO cross-institution exception',
    !/CROSS_INSTITUTION[\s\S]{0,200}assertMayWriteFor/.test(src)
    && !/assertMayWriteFor[\s\S]{0,400}CROSS_INSTITUTION/.test(src),
    'NISS reading everything must not extend to declaring another service\'s officer a deserter')
  check('recording institutions enumerated',
    ['RNP', 'RIB', 'RDF', 'NISS', 'RCS'].every(i => src.includes(`"${i}"`)))
}

if (exists(servicePath)) {
  const src = read(servicePath)

  check('list applies an unwidenable institution scope',
    src.includes('CROSS_INSTITUTION.contains(user.institution())'))
  check('clearance filtering happens in SQL, not after the fetch',
    src.includes('clearanceFilter(user)') && src.includes('desertions.search('))
  check('the total uses the same predicates as the rows',
    src.includes('countMatching('),
    'a total that disagrees with the rows discloses a hidden record')
  check('denied by-id reads are audited as DESERTION_READ_DENIED',
    src.includes('DESERTION_READ_DENIED'))
  check('creation resolves the person through the shared resolver',
    src.includes('persons.resolve('),
    'otherwise a deserter already known to the register gets a second file')
  check('a firearm outstanding escalates the alert to CRITICAL',
    src.includes('armed ? "CRITICAL" : "HIGH"'))
  check('the alert targets NISS and RNP',
    src.includes('List.of("NISS", "RNP")'))
  check('resolving lifts the WANTED flag',
    src.includes('clearWanted'),
    'a returned officer left WANTED is detained at the next checkpoint')
  check('PATCH cannot set status',
    src.includes('Use POST /desertions/{id}/resolve'),
    'a status change must carry a reason')
  check('a desertion is never UNCLASSIFIED',
    src.includes('VALID_CLEARANCES') && !/"UNCLASSIFIED"/.test(src))
  check('classifying above your own clearance is refused',
    src.includes('cannot classify a record above your own clearance'))
  check('the register listing has a deterministic tiebreaker',
    read(path.join(JAVA, 'repository', 'ServiceDesertionRepository.java')).includes('d.id'),
    'without it a row appears on two pages or on none')
}

// ---------------------------------------------------------------------------
// 3. Role matrix — all 13 roles, both rules
// ---------------------------------------------------------------------------

const tsRbac = read(path.join(WEB, 'lib', 'rbac.ts'))
const javaRbac = read(path.join(JAVA, 'security', 'Rbac.java'))

function parseRoles(src, blockRe, permRe) {
  const roles = {}
  for (const m of src.matchAll(blockRe)) {
    roles[m[1]] = new Set([...m[2].matchAll(permRe)].map(x => x[1]))
  }
  return roles
}

const roles = parseRoles(tsRbac, /(\w+): new Set\(\[([\s\S]*?)\]\),/g, /'([a-z_]+:[a-z_:]+)'/g)
const javaRoles = parseRoles(javaRbac, /m\.put\("(\w+)", perms\(([\s\S]*?)\)\);/g, /"([a-z_]+:[a-z_:]+)"/g)

// Assert a floor before comparing. `0 === 0` is true, so a regex that stopped
// matching would make every permission assertion below pass by touching nothing
// — the precise false green this file is meant to catch elsewhere.
const ROLE_COUNT = 15   // +INTERPOL_OFFICER (2026-09-01)
check('the RBAC matrix parsed', Object.keys(roles).length === ROLE_COUNT,
  `parsed ${Object.keys(roles).length} roles, expected ${ROLE_COUNT}`)
check('the Java RBAC matrix parsed', Object.keys(javaRoles).length === ROLE_COUNT,
  `parsed ${Object.keys(javaRoles).length} roles, expected ${ROLE_COUNT}`)
check('both RBAC matrices define the same roles',
  Object.keys(roles).length === Object.keys(javaRoles).length)
notes.push(`roles examined: ${Object.keys(roles).length}`)
notes.push(`desertion:write held by: ${
  Object.keys(roles).filter(r => roles[r].has('desertion:write')).join(', ')}`)
for (const role of Object.keys(roles)) {
  const ts = roles[role] ?? new Set()
  const jv = javaRoles[role] ?? new Set()
  for (const perm of ['desertion:read', 'desertion:write']) {
    check(`${role}: ${perm} agrees across both matrices`, ts.has(perm) === jv.has(perm))
  }
}

/** Every institution that can lose people must be able to record that. */
const MUST_WRITE = ['NISS_DIRECTOR', 'RNP_COMMANDER', 'RIB_INVESTIGATOR',
  'RDF_COMMANDER', 'RCS_SUPERINTENDENT']
for (const role of MUST_WRITE) {
  check(`${role} can record its own desertions`, roles[role]?.has('desertion:write'))
}

/** Roles that must NOT be able to declare anyone a deserter. */
const MUST_NOT_WRITE = ['RNP_PATROL', 'RDF_BORDER_OFFICER', 'RCS_OFFICER',
  'VILLAGE_LEADER', 'SIEM_ANALYST', 'SYSTEM_ADMIN', 'RIB_ANALYST']
for (const role of MUST_NOT_WRITE) {
  check(`${role} cannot record a desertion`, !roles[role]?.has('desertion:write'))
}

/** The register is not open reading either. */
const MUST_NOT_READ = ['VILLAGE_LEADER', 'RNP_PATROL', 'RDF_BORDER_OFFICER',
  'RCS_OFFICER', 'SYSTEM_ADMIN']
for (const role of MUST_NOT_READ) {
  check(`${role} cannot read the register`, !roles[role]?.has('desertion:read'))
}

// A write permission without the matching read would produce a page the holder
// can post to but cannot see.
for (const [role, perms] of Object.entries(roles)) {
  if (perms.has('desertion:write')) {
    check(`${role} holding desertion:write also holds desertion:read`, perms.has('desertion:read'))
  }
}

// ---------------------------------------------------------------------------
// 4. UI — one component, five routes, permission-gated nav
// ---------------------------------------------------------------------------

const INSTITUTIONS = ['rnp', 'rdf', 'rib', 'rcs', 'niss']

check('DesertionRegister component exists',
  exists(path.join(WEB, 'components', 'shared', 'DesertionRegister.tsx')))
check('AddDesertionModal exists',
  exists(path.join(WEB, 'components', 'shared', 'AddDesertionModal.tsx')))

for (const inst of INSTITUTIONS) {
  const page = path.join(WEB, 'app', '(dashboard)', inst, 'desertions', 'page.tsx')
  check(`${inst}/desertions page exists`, exists(page))
  if (exists(page)) {
    check(`${inst} renders the shared register`, read(page).includes('<DesertionRegister'),
      'five copies of a list is five places to fix a bug and four to forget')
  }

  const layout = path.join(WEB, 'app', '(dashboard)', inst, 'layout.tsx')
  if (exists(layout)) {
    const src = read(layout)
    // The per-register nav helpers were replaced by one builder in lib/nav.ts,
    // so the gate is asserted there rather than in each layout.
    check(`${inst} layout builds its nav from lib/nav`, src.includes('buildNav'))
    check(`${inst} nav points at its own route`, src.includes(`'/${inst}'`))
  }
}

const navHelper = path.join(WEB, 'lib', 'nav.ts')
check('the shared nav builder exists', exists(navHelper))
if (exists(navHelper)) {
  const nav = read(navHelper)
  check('the desertion entry is gated on desertion:read', nav.includes("'desertion:read'"),
    'an ungated entry shows a link that 403s the moment it is clicked')
  check('every institution that runs the register has an entry',
    (nav.match(/path: '\/desertions'/g) || []).length >= 5)
}
// ---------------------------------------------------------------------------
// 5. Discoverability — a deserter must be findable
// ---------------------------------------------------------------------------

const searchPath = path.join(JAVA, 'service', 'SearchService.java')
if (exists(searchPath)) {
  const src = read(searchPath)
  check('global search matches by name', src.includes('quickSearch'))
  check('global search matches by National ID hash', src.includes('findByNationalIdHash'))
  check('global search matches by telephone', src.includes('findByTelephoneDigits'))
  check('a phone hit still has to clear the caller\'s clearance',
    /findByTelephoneDigits[\s\S]{0,600}clearances\.contains/.test(src))
  check('telephone search degrades when person_profiles is absent',
    /findByTelephoneDigits[\s\S]{0,600}catch \(RuntimeException/.test(src))
}

const modalPath = path.join(WEB, 'components', 'shared', 'SuspectDetailModal.tsx')
if (exists(modalPath)) {
  const src = read(modalPath)
  check('360° profile shows the service record',
    src.includes('Service Record — Desertion'))
  check('profile fetch failure hides the section rather than breaking the page',
    /desertionsApi\.forSuspect[\s\S]{0,300}catch/.test(src))
}

// ---------------------------------------------------------------------------
// 6. Live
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

  const res = await db('service_desertions?select=id,institution,status,weapon_taken,clearance_level,suspect_id')
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    notes.push(`live: service_desertions unreachable (${body.code || res.status})`)
    check('live: register table reachable', false, body.message || String(res.status))
    return
  }

  const rows = await res.json()
  notes.push(`live: ${rows.length} desertion record(s) in the register`)

  if (rows.length === 0) {
    // Say so loudly. Every assertion below would otherwise pass by touching
    // nothing, which is exactly the false green this harness exists to avoid.
    notes.push('live: register is EMPTY — the corpus assertions below proved nothing.')
    notes.push('      Record one desertion per institution, then re-run with --live.')
    return
  }

  const VALID_INST = new Set(['RNP', 'RIB', 'RDF', 'NISS', 'RCS'])
  const VALID_STATUS = new Set(['DESERTED', 'RETURNED', 'APPREHENDED', 'DECEASED', 'CLEARED'])

  check('live: every record belongs to a recording institution',
    rows.every(r => VALID_INST.has(r.institution)),
    [...new Set(rows.map(r => r.institution))].join(','))
  check('live: every status is a member of the enum',
    rows.every(r => VALID_STATUS.has(r.status)))
  check('live: no record is UNCLASSIFIED',
    rows.every(r => r.clearance_level !== 'UNCLASSIFIED'),
    'the fact a named officer absconded is not public information')
  check('live: every record links to a registry person',
    rows.every(r => !!r.suspect_id))

  const armed = rows.filter(r => r.weapon_taken && r.status === 'DESERTED')
  notes.push(`live: ${armed.length} armed and outstanding`)
  notes.push(`live: institutions represented — ${[...new Set(rows.map(r => r.institution))].join(', ')}`)

  // Each armed, outstanding record should have produced a CRITICAL alert.
  if (armed.length) {
    const alertRes = await db('alerts?select=severity,suspect_id,title&title=like.*DESERTION*')
    if (alertRes.ok) {
      const alerts = await alertRes.json()
      const armedWithAlert = armed.filter(r =>
        alerts.some(a => a.suspect_id === r.suspect_id && a.severity === 'CRITICAL'))
      check('live: every armed outstanding deserter raised a CRITICAL alert',
        armedWithAlert.length === armed.length,
        `${armedWithAlert.length}/${armed.length}`)
    }
  }
}

// ---------------------------------------------------------------------------

;(async () => {
  if (LIVE) {
    try { await live() } catch (e) { notes.push(`--live error: ${e.message}`) }
  }

  console.log(`\nverify-desertions — P03 national desertion register\n${'='.repeat(52)}`)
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
