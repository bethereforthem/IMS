#!/usr/bin/env node
/**
 * verify-rescue-removal.js — P08 acceptance harness.
 *
 *   node web/scripts/verify-rescue-removal.js          static sweep + role matrix
 *   node web/scripts/verify-rescue-removal.js --live   removed endpoints must 404
 *
 * A deletion is harder to verify than a feature: there is no happy path to
 * exercise, only absences to prove. Four kinds of absence are checked here.
 *
 *   1. NO EXECUTABLE REFERENCE anywhere in web/src, backend/src, mobile or docs.
 *      Comments are stripped before matching — a tombstone explaining what was
 *      removed is the opposite of a leftover, and a codebase that cannot say
 *      "this used to exist and here is why it doesn't" invites re-adding it.
 *      Comment mentions are counted and printed as a note, never as a failure.
 *   2. NO ORPHANS. No file imports something deleted; no nav entry points at a
 *      removed route; no client helper calls a removed endpoint.
 *   3. NO PERMISSION SURVIVES, in either RBAC source.
 *   4. NOTHING ADJACENT WAS TAKEN WITH IT. The alert pipeline, incident maps,
 *      location records and camera nodes are all still there. A removal task
 *      that quietly deletes a neighbour is the failure mode worth fearing.
 */

const fs = require('fs')
const path = require('path')

const ROOT   = path.join(__dirname, '..', '..')
const WEB    = path.join(ROOT, 'web', 'src')
const JAVA   = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims')
const MOBILE = path.join(ROOT, 'mobile')
const DOCS   = path.join(ROOT, 'docs')

const LIVE = process.argv.includes('--live')
const BASE = process.env.IMS_BASE_URL || 'http://localhost:3000'

let pass = 0
const failures = []
const notes = []

function check(label, condition, detail) {
  if (condition) pass++
  else failures.push(detail ? `${label} — ${detail}` : label)
}

const read   = p => fs.readFileSync(p, 'utf8')
const exists = p => fs.existsSync(p)

/** Source with comments and JSX comment blocks removed. */
function code(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')      // block + JSDoc
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')  // {/* jsx */}
    .replace(/(^|[^:])\/\/.*$/gm, '$1')    // line, but not http://
}

function walk(dir, exts, out = []) {
  if (!exists(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (['node_modules', '.next', '.expo', 'build', 'dist', 'target', '.git'].includes(entry.name)) continue
      walk(path.join(dir, entry.name), exts, out)
    } else if (exts.some(e => entry.name.endsWith(e))) {
      out.push(path.join(dir, entry.name))
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 1. The forbidden identifiers
//
// Deliberately NOT a bare /sos/i. "toISOString" contains it, and a harness that
// cries wolf on every timestamp gets switched off. Each pattern below names a
// thing the subsystem actually owned.
// ---------------------------------------------------------------------------

const FORBIDDEN = [
  [/\bSOS\b/,                'bare SOS'],
  [/SOS_EMERGENCY/,          'SOS_EMERGENCY note prefix'],
  [/sosApi/,                 'sosApi client helper'],
  [/agent-tracking/,         'agent-tracking route prefix'],
  [/agent_tracking/,         'agent_tracking permission or table'],
  [/agentTrackingApi/,       'agentTrackingApi client helper'],
  [/AgentTracking/,          'AgentTracking type or class'],
  [/AgentAvailability/,      'AgentAvailability type or class'],
  [/AgentOperations/,        'AgentOperationsController'],
  [/AgentOfflineEvent/,      'AgentOfflineEvent entity'],
  [/AgentLocationPing/,      'AgentLocationPing entity'],
  [/agent_availability/,     'agent_availability table'],
  [/agent_location_pings/,   'agent_location_pings table'],
  [/agent_offline_events/,   'agent_offline_events table'],
  [/agent_tracking_sessions/,'agent_tracking_sessions table'],
  [/tracking_session/,       'tracking_session field'],
  [/trackingSession/,        'trackingSession field'],
  [/useAgentHeartbeat/,      'heartbeat hook'],
  [/heartbeatApi/,           'heartbeat client helper'],
  [/OfflineAgentBanner/,     'offline agent banner'],
  [/SOSButton|SOSAlertBanner/, 'SOS components'],
  [/startTracking|stopTracking|isTrackingActive/, 'mobile tracking lib'],
  [/saveTrackingSession|getTrackingSession|clearTrackingSession/, 'tracking session store'],
  [/officer.rescue|rescue.subsystem/i, 'rescue naming'],
]

/**
 * `rescue` on its own is too broad for prose — it appears in the tombstone
 * comments by design — so it is matched only against code, like everything else.
 */
const TREES = [
  ['web/src',      WEB,    ['.ts', '.tsx']],
  ['backend/src',  JAVA,   ['.java']],
  ['mobile',       MOBILE, ['.ts', '.tsx', '.json', '.kt']],
  ['docs',         DOCS,   ['.md', '.yaml', '.yml']],
]

let commentMentions = 0

for (const [label, dir, exts] of TREES) {
  const files = walk(dir, exts)
  check(`${label}: tree is readable`, files.length > 0, `${dir} produced no files`)

  const hits = []
  for (const file of files) {
    // The generated spec is an artefact of openapi-operations.js — checked
    // separately below so a stale file points at its source, not at itself.
    if (file.endsWith(path.join('generated', 'openapi.json'))) continue

    const raw = read(file)
    const stripped = code(raw)
    const rel = path.relative(ROOT, file)

    for (const [pattern, what] of FORBIDDEN) {
      if (pattern.test(stripped)) {
        hits.push(`${rel} — ${what}`)
      } else if (pattern.test(raw)) {
        commentMentions++
      }
    }
  }
  check(`${label}: no executable reference to the removed subsystem`,
    hits.length === 0, hits.slice(0, 6).join(' | '))
}

notes.push(`${commentMentions} comment mention(s) documenting the removal — not failures`)

// ---------------------------------------------------------------------------
// 2. Deleted files stay deleted
// ---------------------------------------------------------------------------

const MUST_NOT_EXIST = [
  'web/src/components/shared/SOSButton.tsx',
  'web/src/components/shared/SOSAlertBanner.tsx',
  'web/src/components/shared/OfflineAgentBanner.tsx',
  'web/src/hooks/useAgentHeartbeat.ts',
  'web/src/app/api/v1/alerts/sos/route.ts',
  'web/src/app/api/v1/alerts/sos/acknowledge/route.ts',
  'web/src/app/api/v1/agent-tracking/agents/route.ts',
  'web/src/app/api/v1/agent-tracking/ping/route.ts',
  'web/src/app/api/v1/agent-tracking/heartbeat/route.ts',
  'web/src/app/api/v1/agent-tracking/offline/route.ts',
  'web/src/app/api/v1/agent-tracking/sessions/my/route.ts',
  'web/src/app/api/v1/agent-tracking/sessions/[id]/route.ts',
  'web/src/app/api/v1/agent-tracking/sessions/[id]/directive/route.ts',
  'backend/src/main/java/rw/gov/ims/web/AgentOperationsController.java',
  'backend/src/main/java/rw/gov/ims/service/AgentTrackingService.java',
  'backend/src/main/java/rw/gov/ims/repository/AgentTrackingSessionRepository.java',
  'backend/src/main/java/rw/gov/ims/repository/AgentAvailabilityRepository.java',
  'backend/src/main/java/rw/gov/ims/repository/AgentLocationPingRepository.java',
  'backend/src/main/java/rw/gov/ims/repository/AgentOfflineEventRepository.java',
  'backend/src/main/java/rw/gov/ims/domain/AgentTrackingSession.java',
  'backend/src/main/java/rw/gov/ims/domain/AgentAvailability.java',
  'backend/src/main/java/rw/gov/ims/domain/AgentOfflineEvent.java',
  'backend/src/main/java/rw/gov/ims/domain/AgentLocationPing.java',
  'backend/src/main/java/rw/gov/ims/dto/alert/SosRequest.java',
  'mobile/app/(app)/sos.tsx',
  'mobile/app/(app)/tracking.tsx',
  'mobile/lib/tracking.ts',
]

for (const rel of MUST_NOT_EXIST) {
  check(`deleted: ${rel}`, !exists(path.join(ROOT, rel)))
}

// No stray directory left behind either.
for (const rel of ['web/src/app/api/v1/agent-tracking', 'web/src/app/api/v1/alerts/sos']) {
  check(`deleted directory: ${rel}`, !exists(path.join(ROOT, rel)))
}

// ---------------------------------------------------------------------------
// 3. Nothing adjacent was taken with it
//
// The scope-OUT list, asserted. A removal that also deleted the alert pipeline
// would pass every check above.
// ---------------------------------------------------------------------------

const MUST_STILL_EXIST = [
  ['alert console controller',   'backend/src/main/java/rw/gov/ims/web/AlertController.java'],
  ['alert service',              'backend/src/main/java/rw/gov/ims/service/AlertService.java'],
  ['alert raiser',               'backend/src/main/java/rw/gov/ims/service/AlertRaiser.java'],
  ['alert repository',           'backend/src/main/java/rw/gov/ims/repository/AlertRepository.java'],
  ['field reports service',      'backend/src/main/java/rw/gov/ims/service/FieldReportService.java'],
  ['intrusion alert banner',     'web/src/components/shared/IntrusionAlertBanner.tsx'],
  ['alert feed',                 'web/src/components/shared/AlertFeed.tsx'],
  ['NISS incident map',          'web/src/app/(dashboard)/niss/incidents/_IncidentMap.tsx'],
  ['RNP incident map',           'web/src/app/(dashboard)/rnp/incidents/_IncidentMap.tsx'],
  ['RDF incident map',           'web/src/app/(dashboard)/rdf/incidents/_IncidentMap.tsx'],
  ['NISS location map',          'web/src/app/(dashboard)/niss/location/_LocationMap.tsx'],
  ['mobile incident screen',     'mobile/app/(app)/incident.tsx'],
  ['mobile offline queue',       'mobile/lib/offlineStore.ts'],
]

for (const [label, rel] of MUST_STILL_EXIST) {
  check(`kept: ${label}`, exists(path.join(ROOT, rel)),
    'scope-OUT said do not remove this')
}

const alertService = path.join(JAVA, 'service', 'AlertService.java')
if (exists(alertService)) {
  const src = code(read(alertService))
  check('the alert console still lists', src.includes('public AlertPage list('))
  check('cross-institution sharing still works', src.includes('share('))
  check('no SOS method survived', !/public .* sos\(|acknowledgeSos/.test(src))
}

const raiser = path.join(JAVA, 'service', 'AlertRaiser.java')
if (exists(raiser)) {
  const src = code(read(raiser))
  check('broadcast alerts still exist', src.includes('raiseBroadcast'),
    'SOS used this but did not own it — a wanted-person sighting needs it too')
  check('targeted alerts still exist', src.includes('raiseTargeted'))
}

const fieldReports = path.join(JAVA, 'service', 'FieldReportService.java')
if (exists(fieldReports)) {
  const src = code(read(fieldReports))
  check('field reports still create an intelligence event', src.includes('events.save('))
  check('field reports still raise an alert', src.includes('alerts.insertTargeted('))
  check('field reports still save the report', src.includes('reports.save('))
  check('field reports no longer open a tracking session',
    !/sessions\.save\(/.test(src))
}

const shell = path.join(WEB, 'components', 'shared', 'DashboardShell.tsx')
if (exists(shell)) {
  const src = code(read(shell))
  check('the banner slot survived for other alert types',
    src.includes('<IntrusionAlertBanner />'),
    'the SOS banners shared this slot; removing it would take intrusion with them')
  check('no SOS button is mounted', !/SOSButton/.test(src))
  check('no heartbeat hook runs', !/useAgentHeartbeat/.test(src))
}

// ---------------------------------------------------------------------------
// 4. Role matrix — no role holds agent_tracking:*, in EITHER source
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

const ROLE_COUNT = 14
check('the RBAC matrix parsed', Object.keys(roles).length === ROLE_COUNT,
  `parsed ${Object.keys(roles).length}, expected ${ROLE_COUNT}`)
check('the Java RBAC matrix parsed', Object.keys(javaRoles).length === ROLE_COUNT)

for (const role of Object.keys(roles)) {
  const tsHas = [...(roles[role] ?? [])].some(p => p.startsWith('agent_tracking:'))
  const javaHas = [...(javaRoles[role] ?? [])].some(p => p.startsWith('agent_tracking:'))
  check(`${role}: holds no agent_tracking permission`, !tsHas && !javaHas)
}

// The two matrices must still agree overall — P08 edited both by hand, and a
// permission dropped from one only is a role that behaves differently depending
// on which stack answers.
for (const role of Object.keys(roles)) {
  const ts = [...(roles[role] ?? [])].sort().join(',')
  const jv = [...(javaRoles[role] ?? [])].sort().join(',')
  check(`${role}: both matrices still agree exactly`, ts === jv,
    ts === jv ? '' : 'TS and Java diverged')
}

// ---------------------------------------------------------------------------
// 5. The generated OpenAPI spec
// ---------------------------------------------------------------------------

const specPath = path.join(WEB, 'generated', 'openapi.json')
check('openapi.json exists', exists(specPath))
if (exists(specPath)) {
  const spec = JSON.parse(read(specPath))
  const paths = Object.keys(spec.paths ?? {})
  const stale = paths.filter(p => /agent-tracking|\/alerts\/sos/.test(p))
  check('the spec advertises no removed endpoint', stale.length === 0, stale.join(', '))
  check('the spec has no agent-tracking tag',
    !(spec.tags ?? []).some(t => /agent-tracking/.test(t.name)))
  check('the alerts tag no longer mentions SOS',
    !(spec.tags ?? []).some(t => t.name === 'alerts' && /SOS/i.test(t.description ?? '')))
  // Guards against a regeneration that emptied the spec rather than trimming it.
  const operations = paths.reduce((n, p) =>
    n + Object.keys(spec.paths[p]).filter(k =>
      ['get', 'post', 'patch', 'put', 'delete'].includes(k)).length, 0)
  check('the rest of the spec survived', paths.length >= 70 && operations >= 100,
    `${paths.length} paths / ${operations} operations`)
  notes.push(`openapi: ${paths.length} paths, ${operations} operations`)
}

const opsPath = path.join(ROOT, 'web', 'scripts', 'openapi-operations.js')
if (exists(opsPath)) {
  const src = read(opsPath)
  check('the spec SOURCE declares no removed operation',
    !/agent-tracking|'POST \/alerts\/sos/.test(src),
    'regenerating would put them straight back')
}

// ---------------------------------------------------------------------------
// 6. The deprecation SQL — written, and deliberately harmless
// ---------------------------------------------------------------------------

const sqlPath = path.join(ROOT, 'database', 'deprecate_agent_tracking.sql')
check('deprecate_agent_tracking.sql exists', exists(sqlPath))
if (exists(sqlPath)) {
  const sql = read(sqlPath)
  // Uncommented statements only — the file discusses DROP at length in comments.
  const live = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')

  check('it drops nothing', !/\bDROP\s+(TABLE|COLUMN)\b/i.test(live),
    'the retention decision is the owner\'s, not the migration\'s')
  check('it deletes no tracking data',
    !/DELETE\s+FROM\s+public\.agent_/i.test(live))
  check('it revokes application access',
    /REVOKE ALL ON public\.agent_tracking_sessions/.test(live)
    && /REVOKE ALL ON public\.agent_location_pings/.test(live))
  check('it marks every table deprecated',
    (live.match(/COMMENT ON TABLE public\.agent_\w+ IS/g) || []).length === 4)
  check('it marks the orphaned column deprecated',
    /COMMENT ON COLUMN public\.field_reports\.tracking_session_id/.test(live))
  check('it removes the dead service switches',
    /DELETE FROM public\.service_controls WHERE service IN \('agent_tracking', 'sos'\)/.test(live))
  check('it documents what dropping would cost',
    /WHAT DROPPING WOULD COST/.test(sql) && /case FOR dropping/.test(sql)
    && /case AGAINST dropping/.test(sql),
    'the owner cannot decide without both sides')
  check('it gives the correct drop ORDER if the owner chooses to',
    /DROP COLUMN IF EXISTS tracking_session_id[\s\S]{0,400}DROP TABLE IF EXISTS public\.agent_tracking_sessions/.test(sql))
  check('it warns against CASCADE',
    /Note the absence of CASCADE/.test(sql),
    'CASCADE here would silently drop a column from field_reports, a table being kept')
  check('it says how to undo itself', /HOW TO UNDO THIS SCRIPT/.test(sql))
}

// The tables themselves must NOT have been dropped from the schema corpus.
const fieldAgentSql = path.join(ROOT, 'database', 'field_agent_migration.sql')
check('the original tracking migration is left in place', exists(fieldAgentSql),
  'deleting it would rewrite history and break audit-schema.js');

// ---------------------------------------------------------------------------
// 7. Live — every removed endpoint must be gone
// ---------------------------------------------------------------------------

const REMOVED_ENDPOINTS = [
  ['POST',  '/api/v1/alerts/sos'],
  ['POST',  '/api/v1/alerts/sos/acknowledge'],
  ['GET',   '/api/v1/agent-tracking/agents'],
  ['POST',  '/api/v1/agent-tracking/ping'],
  ['POST',  '/api/v1/agent-tracking/heartbeat'],
  ['POST',  '/api/v1/agent-tracking/offline'],
  ['GET',   '/api/v1/agent-tracking/sessions/my'],
]

const KEPT_ENDPOINTS = [
  ['GET', '/api/v1/alerts'],
  ['GET', '/api/v1/field-reports'],
]

async function live() {
  const probe = await fetch(`${BASE}/api/v1/alerts`, { method: 'GET' }).catch(() => null)
  if (!probe) {
    notes.push(`--live skipped: ${BASE} did not answer`)
    notes.push('  Start the stack (backend/run-backend.sh and npm run dev) to prove the 404s.')
    return
  }

  for (const [method, url] of REMOVED_ENDPOINTS) {
    const res = await fetch(`${BASE}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'POST' ? '{}' : undefined,
    }).catch(() => null)

    if (!res) { check(`live: ${method} ${url} is gone`, false, 'request failed'); continue }

    // 404 is the target. 401/403 would mean the route still EXISTS and is merely
    // refusing us — which is exactly the half-removal this harness is here to
    // catch, so it is a failure rather than a pass.
    check(`live: ${method} ${url} → 404`, res.status === 404,
      `got ${res.status}${res.status === 401 || res.status === 403
        ? ' — the route still exists and is only refusing the caller' : ''}`)
  }

  for (const [method, url] of KEPT_ENDPOINTS) {
    const res = await fetch(`${BASE}${url}`, { method }).catch(() => null)
    check(`live: ${method} ${url} still routed`, res != null && res.status !== 404,
      'an endpoint outside the removal scope disappeared')
  }
}

// ---------------------------------------------------------------------------

async function main() {
  if (LIVE) await live()
  else notes.push('static run — pass --live to prove the removed endpoints 404')

  console.log('\nverify-rescue-removal — P08')
  console.log('='.repeat(60))
  if (notes.length) {
    console.log('\nNotes:')
    notes.forEach(n => console.log(`  ${n}`))
  }
  if (failures.length) {
    console.log(`\nFailures (${failures.length}):`)
    failures.forEach(f => console.log(`  ✗ ${f}`))
  }
  console.log(`\n${pass} passed, ${failures.length} failed\n`)
  process.exit(failures.length ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
