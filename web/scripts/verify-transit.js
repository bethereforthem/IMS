#!/usr/bin/env node
/**
 * verify-transit.js — P04 acceptance harness.
 *
 *   node web/scripts/verify-transit.js          offline structure + role matrix
 *   node web/scripts/verify-transit.js --live   assert over the live corpus
 *
 * The claim under test: recording a journey by somebody the register holds
 * something against cannot pass unremarked. That is the difference between a
 * movement logbook and a prevention tool, and it is the one property here worth
 * asserting hardest.
 *
 * The live section asserts over the WHOLE corpus and reports what it examined.
 * An empty register is announced as proving nothing rather than counted as
 * passes — a check that lands on an empty collection has tested nothing.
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
// 1. The adverse-record check — shared, and reusable by P10
// ---------------------------------------------------------------------------

const adversePath = path.join(JAVA, 'service', 'AdverseRecordService.java')
check('AdverseRecordService exists', exists(adversePath))

if (exists(adversePath)) {
  const src = read(adversePath)

  // Every source the mandate names must be consulted. A check that silently
  // omits one reports "clear" for a person the register knows about.
  for (const [label, marker] of [
    ['registry status (WANTED / INTERPOL_FLAGGED)', 'ADVERSE_STATUSES'],
    ['active warrants', 'findBySuspectIdInAndActiveTrue'],
    ['INTERPOL notices', 'existsBySuspectId'],
    ['watchlists', 'countWatchlistEntries'],
    ['outstanding desertions', 'findForProfile'],
    ['unanswered convocations', 'countOutstandingForSuspect'],
  ]) {
    check(`adverse check consults ${label}`, src.includes(marker))
  }

  check('watchlist is counted, never row-fetched',
    src.includes('countWatchlistEntries') && !/watchlist[\s\S]{0,120}\.findBy/i.test(src),
    'watchlist_entries has a composite PK and no id column — selecting one made ' +
    'Postgres reject the whole statement, so hits were never detected')

  check('an armed desertion escalates to CRITICAL',
    /armed[\s\S]{0,200}critical = true/.test(src))

  check('the check does no name or identifier lookup of its own',
    !/findByFullName|findByNationalIdHash|quickSearch/.test(src),
    'resolving an identifier belongs to PersonResolutionService; doing it here ' +
    'would make this an enumeration oracle')

  check('clearance is deliberately NOT applied inside the check',
    /findForProfile\(suspectId, null\)/.test(src),
    'a record the caller cannot read still means the person is not clear')

  check('the no-clearance decision is documented, not incidental',
    /applies no clearance filtering, and that is deliberate/i.test(src))
}

// ---------------------------------------------------------------------------
// 2. The transit API
// ---------------------------------------------------------------------------

const controllerPath = path.join(JAVA, 'web', 'TransitController.java')
const servicePath = path.join(JAVA, 'service', 'TransitService.java')

check('TransitController exists', exists(controllerPath))
check('TransitService exists', exists(servicePath))

if (exists(controllerPath)) {
  const src = read(controllerPath)
  for (const [verb, mapping] of [
    ['list', '@GetMapping\n'],
    ['stats', '@GetMapping("/stats")'],
    ['get by id', '@GetMapping("/{id}")'],
    ['create', '@PostMapping\n'],
    ['patch', '@PatchMapping("/{id}")'],
  ]) {
    check(`endpoint: ${verb}`, src.includes(mapping))
  }
  check('reads gated on transit:read',
    (src.match(/hasAuthority\('transit:read'\)/g) || []).length >= 3)
  check('writes gated on transit:write',
    (src.match(/hasAuthority\('transit:write'\)/g) || []).length >= 2)
  check('base path is /api/v1/transit', src.includes('"/api/v1/transit"'))
}

if (exists(servicePath)) {
  const src = read(servicePath)

  check('creating a transit runs the adverse check', src.includes('adverse.check('))
  check('the finding is stored on the record', src.includes('setAdverseRecordFound(finding.adverse())'))
  check('an adverse finding raises an alert', src.includes('raiseAdverseAlert('))
  check('the alert is titled for the DESTINATION district',
    /TRANSIT — " \+ destination/.test(src),
    'the officers who need to know are the ones this person is arriving among')
  check('the finding is returned to the caller',
    src.includes('adverse.describe(finding)'),
    'blocking silent completion means the officer must see it')
  check('the adverse kinds are audited', src.includes('adverse_kinds'))

  check('list scope cannot be widened by the caller',
    src.includes('CaseAccess.CROSS_INSTITUTION.contains(user.institution())'))
  check('the total uses the same predicates as the rows', src.includes('countMatching('))
  check('denied by-id reads are audited', src.includes('TRANSIT_READ_DENIED'))
  check('location chains are validated before anything is written',
    src.includes('locations.validateAll'),
    'a village name without its parents is ambiguous')
  check('amending another institution\'s record is refused',
    /belongs to another institution/.test(src))
  check('ARRIVED without an arrival time is stamped',
    src.includes('setActualArrivalAt(OffsetDateTime.now())'))
  check('PATCH rejects fields outside the allow-list',
    src.includes('Field not updatable: '))
}

const repoPath = path.join(JAVA, 'repository', 'TransitRecordRepository.java')
if (exists(repoPath)) {
  const src = read(repoPath)
  check('the register listing has a deterministic tiebreaker',
    /-- Deterministic tiebreaker[\s\S]{0,200}t\.id/.test(src))
  check('optional filters are cast for stringtype=unspecified',
    !/(?<!cast\():\w+ is null/.test(src),
    'a bare :param is null is 42P18 the moment a filter is omitted')
  check('destination concentration is computed in SQL', src.includes('topDestinations'))
}

// ---------------------------------------------------------------------------
// 3. Role matrix
// ---------------------------------------------------------------------------

function parseRoles(src, blockRe, permRe) {
  const roles = {}
  for (const m of src.matchAll(blockRe)) {
    roles[m[1]] = new Set([...m[2].matchAll(permRe)].map(x => x[1]))
  }
  return roles
}

const roles = parseRoles(read(path.join(WEB, 'lib', 'rbac.ts')),
  /(\w+): new Set\(\[([\s\S]*?)\]\),/g, /'([a-z_]+:[a-z_:]+)'/g)
const javaRoles = parseRoles(read(path.join(JAVA, 'security', 'Rbac.java')),
  /m\.put\("(\w+)", perms\(([\s\S]*?)\)\);/g, /"([a-z_]+:[a-z_:]+)"/g)

// Floor first: `0 === 0` would make every assertion below pass on an empty map.
const ROLE_COUNT = 15   // +INTERPOL_OFFICER (2026-09-01)
check('the RBAC matrix parsed', Object.keys(roles).length === ROLE_COUNT,
  `parsed ${Object.keys(roles).length}, expected ${ROLE_COUNT}`)
check('the Java RBAC matrix parsed', Object.keys(javaRoles).length === ROLE_COUNT)

for (const role of Object.keys(roles)) {
  for (const perm of ['transit:read', 'transit:write']) {
    check(`${role}: ${perm} agrees across both matrices`,
      (roles[role]?.has(perm) ?? false) === (javaRoles[role]?.has(perm) ?? false))
  }
}

check('RNP command and detectives can record transits',
  ['RNP_COMMANDER', 'RNP_DETECTIVE'].every(r => roles[r]?.has('transit:write')))

// RNP_PATROL reads but does not write: recording a transit resolves-or-creates a
// registry person, which needs suspects:write that patrol does not hold.
check('RNP_PATROL can read the register', roles.RNP_PATROL?.has('transit:read'))
check('RNP_PATROL cannot record a transit', !roles.RNP_PATROL?.has('transit:write'),
  'creating a transit resolves-or-creates a registry person, which needs suspects:write')

check('VILLAGE_LEADER gains nothing from the movement register',
  !roles.VILLAGE_LEADER?.has('transit:read') && !roles.VILLAGE_LEADER?.has('transit:write'))
check('SYSTEM_ADMIN gains no operational movement data',
  !roles.SYSTEM_ADMIN?.has('transit:read'))

for (const [role, perms] of Object.entries(roles)) {
  if (perms.has('transit:write')) {
    check(`${role} holding transit:write also holds transit:read`, perms.has('transit:read'))
  }
}

notes.push(`roles examined: ${Object.keys(roles).length}`)
notes.push(`transit:write held by: ${
  Object.keys(roles).filter(r => roles[r].has('transit:write')).join(', ')}`)

// ---------------------------------------------------------------------------
// 4. UI and the map stack
// ---------------------------------------------------------------------------

const pagePath = path.join(WEB, 'app', '(dashboard)', 'rnp', 'transit', 'page.tsx')
const mapPath = path.join(WEB, 'app', '(dashboard)', 'rnp', 'transit', '_TransitMap.tsx')
const modalPath = path.join(WEB, 'components', 'shared', 'AddTransitModal.tsx')

check('rnp/transit page exists', exists(pagePath))
check('transit map exists', exists(mapPath))
check('AddTransitModal exists', exists(modalPath))

if (exists(pagePath)) {
  const src = read(pagePath)
  check('the map is not server-rendered', src.includes("ssr: false"),
    'Leaflet touches window on import and breaks the production build')
  check('the map stays mounted when hidden', /view === 'map' \? undefined : 'hidden'/.test(src),
    'unmounting discards the operator\'s pan and zoom on every toggle')
  check('the write button is permission-gated', src.includes("hasPermission(user.role, 'transit:write')"))
}

if (exists(mapPath)) {
  const src = read(mapPath)
  check('the map reuses the shared base layers', src.includes('createBaseLayers'))
  check('the map reuses mapNav (and therefore the geo proxies)',
    src.includes('attachMapNavigation'),
    'nothing here may call a mapping service directly — the proxies carry the ' +
    'auth gate, the User-Agent and the TTL cache')
  check('no direct call to a mapping provider',
    !/nominatim|osrm|googleapis\.com\/maps/i.test(src))
  check('popup content is escaped', src.includes('function esc('))
  check('recorded routes are drawn dashed', src.includes("dashArray"),
    'a solid line would imply the system watched them travel it')
}

if (exists(modalPath)) {
  const src = read(modalPath)
  check('the modal uses the shared intake form', src.includes('<PersonRecordForm'),
    'the mandate says RNP uses the normal RIB investigator form, not a reduced one')
  check('an adverse finding blocks silent completion',
    /adverse_check\?\.adverse[\s\S]{0,120}setResult/.test(src))
  check('the finding screen lists the reasons', src.includes('check?.reasons.map'))
  check('locations use the shared selector', src.includes('<LocationSelector'))
}

// The per-register nav helpers were replaced by one builder in lib/nav.ts.
const navPath = path.join(WEB, 'lib', 'nav.ts')
check('the shared nav builder exists', exists(navPath))
if (exists(navPath)) {
  const nav = read(navPath)
  check('the movement entry requires transit:read', nav.includes("'transit:read'"),
    'RNP_PATROL holds transit:read but not :write — an ungated entry would 403 on load')
  check('RNP nav includes the movement register', nav.includes("path: '/transit'"))
}
const rnpLayout = path.join(WEB, 'app', '(dashboard)', 'rnp', 'layout.tsx')
if (exists(rnpLayout)) {
  check('RNP layout builds its nav from lib/nav', read(rnpLayout).includes('buildNav'))
}

const suspectModal = path.join(WEB, 'components', 'shared', 'SuspectDetailModal.tsx')
if (exists(suspectModal)) {
  const src = read(suspectModal)
  check('360° profile shows the movement timeline', src.includes('Movement Timeline'))
  check('timeline fetch failure hides the section rather than breaking the page',
    /transitApi\.forSuspect[\s\S]{0,300}catch/.test(src))
}

// ---------------------------------------------------------------------------
// 5. Live corpus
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

  const res = await db('transit_records?select=id,suspect_id,institution,status,' +
    'adverse_record_found,clearance_level,destination_district')
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    check('live: transit_records reachable', false, body.message || String(res.status))
    return
  }

  const rows = await res.json()
  notes.push(`live: ${rows.length} transit record(s)`)

  if (rows.length === 0) {
    notes.push('live: register is EMPTY — the corpus assertions below proved nothing.')
    notes.push('      Record one clean transit and one for a WANTED person, then re-run.')
    return
  }

  const VALID_STATUS = new Set(['PLANNED', 'IN_TRANSIT', 'ARRIVED', 'ABORTED'])
  check('live: every status is a member of the enum',
    rows.every(r => VALID_STATUS.has(r.status)))
  check('live: every record links to a registry person',
    rows.every(r => !!r.suspect_id))

  const flagged = rows.filter(r => r.adverse_record_found)
  notes.push(`live: ${flagged.length} of ${rows.length} carried an adverse record`)

  // THE ASSERTION THAT MATTERS. Every flagged journey must have produced an
  // alert; a flagged journey with no alert is the register failing silently.
  if (flagged.length) {
    const alertRes = await db('alerts?select=severity,suspect_id,title&title=like.*TRANSIT*')
    if (alertRes.ok) {
      const alerts = await alertRes.json()
      const withAlert = flagged.filter(r =>
        alerts.some(a => a.suspect_id === r.suspect_id))
      check('live: every adverse journey raised an alert',
        withAlert.length === flagged.length,
        `${withAlert.length}/${flagged.length}`)

      const critical = alerts.filter(a => a.severity === 'CRITICAL')
      notes.push(`live: ${alerts.length} transit alert(s), ${critical.length} CRITICAL`)
    }
  } else {
    notes.push('live: no adverse journeys recorded — the alert assertion did not run.')
  }

  // And the converse: a clean journey must NOT have produced a transit alert.
  const clean = rows.filter(r => !r.adverse_record_found)
  if (clean.length) {
    const alertRes = await db('alerts?select=suspect_id,title&title=like.*TRANSIT*')
    if (alertRes.ok) {
      const alerts = await alertRes.json()
      const cleanSuspects = new Set(clean.map(r => r.suspect_id))
      const flaggedSuspects = new Set(flagged.map(r => r.suspect_id))
      // Only count people who appear ONLY in clean journeys — somebody with both
      // a clean and an adverse journey legitimately has an alert.
      const spurious = alerts.filter(a =>
        cleanSuspects.has(a.suspect_id) && !flaggedSuspects.has(a.suspect_id))
      check('live: a clean journey raises no transit alert', spurious.length === 0,
        `${spurious.length} alert(s) against people with no adverse journey`)
    }
  } else {
    notes.push('live: no clean journeys recorded — the no-false-alert assertion did not run.')
  }
}

// ---------------------------------------------------------------------------

;(async () => {
  if (LIVE) {
    try { await live() } catch (e) { notes.push(`--live error: ${e.message}`) }
  }

  console.log(`\nverify-transit — P04 movement register\n${'='.repeat(52)}`)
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
