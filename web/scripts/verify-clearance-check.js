#!/usr/bin/env node
/**
 * verify-clearance-check.js — P10 acceptance harness.
 *
 *   node web/scripts/verify-clearance-check.js          static + role x tier matrix
 *   node web/scripts/verify-clearance-check.js --live   assert over the live corpus
 *
 * The property under test: **an officer is never told a person is clear when the
 * register holds something against them** — not when the record outranks their
 * clearance, not when the person has duplicate rows, not when a source is down,
 * and not because a partial name failed to match.
 *
 * Its mirror is tested just as hard: a person the register genuinely holds
 * nothing against must come back CLEAR, including one cleared as innocent under
 * P05. A check that answers NOT_CLEAR too readily gets ignored at the checkpoint
 * and stops preventing anything.
 *
 * The live section asserts over the WHOLE corpus and announces what it examined.
 * An empty result is reported as proving nothing rather than counted as a pass —
 * a check that lands on an empty collection has tested nothing.
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const WEB = path.join(ROOT, 'web', 'src')
const JAVA = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims')
const MOBILE = path.join(ROOT, 'mobile')

const LIVE = process.argv.includes('--live')
const VERBOSE = process.argv.includes('--verbose')

let pass = 0
const failures = []
const notes = []

function check(label, condition, detail) {
  if (condition) {
    pass++
    if (VERBOSE) console.log('  ok   ' + label)
  } else {
    failures.push(detail ? `${label}\n         ${detail}` : label)
  }
}

const read = p => fs.readFileSync(p, 'utf8')
const exists = p => fs.existsSync(p)

/**
 * Source with comments stripped.
 *
 * Counting occurrences of a guard must count the guard, not the javadoc above it
 * — otherwise the way to make a test pass is to delete the explanation, which is
 * exactly backwards.
 */
const code = p => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

const j = rel => path.join(JAVA, rel)
const w = rel => path.join(WEB, rel)

// ===========================================================================
// 1. One service, one endpoint — the whole point of the package
// ===========================================================================

const SERVICE = j('service/ClearanceCheckService.java')
const CONTROLLER = j('web/ClearanceCheckController.java')
const LIMITER = j('service/ClearanceCheckRateLimiter.java')
const ADVERSE = j('service/AdverseRecordService.java')

check('ClearanceCheckService exists', exists(SERVICE))
check('ClearanceCheckController exists', exists(CONTROLLER))
check('ClearanceCheckRateLimiter exists', exists(LIMITER))
check('AdverseRecordService still exists', exists(ADVERSE))

if (exists(CONTROLLER)) {
  const src = code(CONTROLLER)
  check('endpoint is POST /clearance-check', src.includes('@PostMapping("/clearance-check")'))
  check('endpoint is reachable by all three tier permissions',
    /hasAnyAuthority\('suspects:read','nid:scan','nid:scan:result_only'\)/.test(src.replace(/\s/g, '')),
    'a single-permission gate would lock out whichever tier it did not name')
  // The controller must delegate, not decide. It may name the tiers in its
  // OpenAPI description — that is documentation — but it must not import the
  // RBAC matrix or hold a tier constant, because the patrol and border paths
  // reach the same logic through the service and would not see a copy here.
  check('the controller holds no disclosure logic',
    !/import rw\.gov\.ims\.security\.Rbac|Rbac\./.test(src)
    && !/TIER_(FULL|STANDARD|RESULT_ONLY)/.test(src)
    && !/clearanceRank/.test(src),
    'tiering belongs in the service, where the patrol and border paths reach it too')
}

// Exactly one place decides what "adverse" means, and one decides tiers.
const allJava = []
;(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name.endsWith('.java')) allJava.push(p)
  }
})(JAVA)

const tierDeciders = allJava.filter(f =>
  /TIER_RESULT_ONLY\s*=|maxTierFor\s*\(/.test(code(f)) && !f.endsWith('ClearanceCheckService.java'))
check('only ClearanceCheckService decides the disclosure tier',
  tierDeciders.length === 0,
  tierDeciders.map(f => path.relative(JAVA, f)).join(', '))

// ===========================================================================
// 2. Every source the mandate names is aggregated
// ===========================================================================

if (exists(SERVICE) && exists(ADVERSE)) {
  const svc = code(SERVICE)
  const adv = code(ADVERSE)

  // Six kinds are AdverseRecordService's, shared with the transit register so
  // the two cannot disagree about who is adverse.
  for (const [label, marker] of [
    ['registry status (WANTED / INTERPOL_FLAGGED)', 'ADVERSE_STATUSES'],
    ['active warrants', 'findBySuspectIdInAndActiveTrue'],
    ['INTERPOL notices', 'existsBySuspectId'],
    ['watchlists', 'countWatchlistEntries'],
    ['outstanding desertions', 'findForProfile'],
    ['unanswered convocations', 'countOutstandingForSuspect'],
  ]) {
    check(`shared adverse check consults ${label}`, adv.includes(marker))
  }

  // Three more are P10's, added here rather than pushed into the shared service —
  // adding TRANSIT there would make a movement record a reason not to move.
  for (const [label, marker] of [
    ['custody status', 'findBySuspectIdOrderByIntakeDateDesc'],
    ['transit flags', 'transits.findForProfile'],
    ['community threat reports', 'communityRecords.findForProfile'],
  ]) {
    check(`clearance check consults ${label}`, svc.includes(marker))
  }

  check('the shared adverse check is reused, not reimplemented',
    svc.includes('adverse.check(') && !/ADVERSE_STATUSES\s*=/.test(svc),
    'a second definition of "wanted" is how a checkpoint and the transit register '
    + 'come to disagree about the same person')

  check('every one of the nine kinds is classified as STOP or NOTE',
    /STOP_KINDS/.test(svc) && /NOTE_KINDS/.test(svc)
    && ['KIND_REGISTRY_STATUS', 'KIND_WARRANT', 'KIND_INTERPOL', 'KIND_WATCHLIST',
      'KIND_DESERTION', 'KIND_CONVOCATION', 'KIND_CUSTODY']
      .every(k => new RegExp(`STOP_KINDS[\\s\\S]{0,400}${k}`).test(svc))
    && /NOTE_KINDS[\s\S]{0,200}KIND_TRANSIT[\s\S]{0,120}KIND_COMMUNITY_THREAT/.test(svc))

  check('an escaped inmate is CRITICAL', /ESCAPED[\s\S]{0,120}"CRITICAL"/.test(svc))
}

// ===========================================================================
// 3. The verdict is computed before disclosure, never from it
// ===========================================================================

if (exists(SERVICE)) {
  const svc = code(SERVICE)

  check('assessment applies no clearance filtering',
    /transits\.findForProfile\(subject\.getId\(\), null\)/.test(svc)
    && /communityRecords\.findForProfile\(subject\.getId\(\), null\)/.test(svc),
    'passing the caller\'s clearances here would let an under-cleared officer be '
    + 'told a wanted man is clear to travel')

  check('the no-clearance decision is documented, not incidental',
    /applies no clearance filtering|Clearance null on purpose/i.test(read(SERVICE)))

  check('the verdict is taken from every finding, disclosed or not',
    /verdictFor\(\s*Assessment/.test(svc)
    && /assessment\.items\(\)\.stream\(\)\.anyMatch\(i -> STOP_KINDS/.test(svc))

  check('disclosure filtering happens only in the projection',
    /disclosed\s*=[\s\S]{0,160}mayDisclose/.test(svc)
    && !/verdictFor\([\s\S]{0,300}mayDisclose/.test(svc))

  check('NOT_CLEAR outranks PARTIAL outranks CLEAR',
    /VERDICT_NOT_CLEAR -> 2[\s\S]{0,80}VERDICT_PARTIAL -> 1/.test(svc))

  check('nothing softens a stop into an amber',
    /if \(stop\) \{\s*return VERDICT_NOT_CLEAR;/.test(svc),
    'the stop test must return before ambiguity or incompleteness is considered')

  check('the worst of several matched people wins',
    /max\(java\.util\.Comparator\.comparingInt\(a -> verdictRank/.test(svc),
    'answering from the first of two files with the same name lets a wanted '
    + 'person through on a namesake')
}

// ===========================================================================
// 4. Three tiers, chosen server-side, correct for all 13 operational roles
// ===========================================================================

const RBAC_TS = w('lib/rbac.ts')
const RBAC_JAVA = j('security/Rbac.java')
check('both RBAC sources exist', exists(RBAC_TS) && exists(RBAC_JAVA))

/**
 * Parse the permission matrix out of web/src/lib/rbac.ts.
 *
 * Comments stripped first. The matrix is heavily annotated and one of those
 * annotations contains an apostrophe ("every institution's"), which opened a
 * string literal that swallowed the next several grants — the parse looked
 * healthy and produced nonsense.
 */
function rolesFromTs() {
  const src = code(RBAC_TS)
  const body = src.slice(src.indexOf('export const PERMISSIONS'), src.indexOf('CLEARANCE_RANK'))
  const roles = {}
  const re = /(\w+):\s*new Set\(\[([\s\S]*?)\]\)/g
  let m
  while ((m = re.exec(body))) {
    roles[m[1]] = (m[2].match(/'[^']+'/g) ?? []).map(s => s.slice(1, -1))
  }
  return roles
}

const ROLES = rolesFromTs()
check('the RBAC matrix parsed', Object.keys(ROLES).length >= 14,
  'found ' + Object.keys(ROLES).length + ' roles')

/** The same decision ClearanceCheckService.maxTierFor makes, in JS. */
function expectedTier(perms) {
  if (perms.includes('suspects:read')) return 'FULL'
  if (perms.includes('nid:scan')) return 'STANDARD'
  if (perms.includes('nid:scan:result_only')) return 'RESULT_ONLY'
  return null
}

// The matrix. Written out rather than derived, so that a permission change that
// silently moves a role between tiers fails here instead of passing quietly.
const EXPECTED_TIERS = {
  NISS_DIRECTOR:      'FULL',
  NISS_OFFICER:       'FULL',
  RNP_COMMANDER:      'FULL',
  RNP_DETECTIVE:      'FULL',
  RNP_PATROL:         'FULL',
  RIB_INVESTIGATOR:   'FULL',
  RIB_ANALYST:        'FULL',
  RDF_COMMANDER:      'FULL',
  RDF_BORDER_OFFICER: 'FULL',
  RCS_SUPERINTENDENT: 'FULL',
  RCS_OFFICER:        'FULL',
  SIEM_ANALYST:       'FULL',
  VILLAGE_LEADER:     'RESULT_ONLY',
  // The administrator manages accounts and infrastructure and holds no
  // permission over intelligence content anywhere else in the system. Handing
  // them an oracle over the register would be the largest privilege grant in
  // the estate, made by the role best placed to grant themselves anything else.
  SYSTEM_ADMIN:       null,
}

for (const [role, tier] of Object.entries(EXPECTED_TIERS)) {
  const perms = ROLES[role]
  check(`${role} exists in the RBAC matrix`, Array.isArray(perms))
  if (!perms) continue
  const got = expectedTier(perms)
  check(`${role} is served at ${tier ?? 'no tier (403)'}`, got === tier,
    `permissions resolve to ${got ?? 'none'}`)
}

check('exactly 13 operational roles can run a check',
  Object.values(EXPECTED_TIERS).filter(Boolean).length === 13)

check('only VILLAGE_LEADER is RESULT_ONLY',
  Object.entries(EXPECTED_TIERS).filter(([, t]) => t === 'RESULT_ONLY')
    .every(([r]) => r === 'VILLAGE_LEADER'))

if (exists(SERVICE)) {
  const svc = code(SERVICE)
  check('the tier ladder matches the documented order',
    /suspects:read"\)\) \{\s*return TIER_FULL;[\s\S]{0,200}nid:scan"\)\) \{\s*return TIER_STANDARD;[\s\S]{0,200}nid:scan:result_only"\)\) \{\s*return TIER_RESULT_ONLY;/.test(svc))

  check('no request field can influence the tier',
    !/body\.get\("tier"\)|body\.get\("detail"\)|body\.get\("full"\)/.test(svc),
    'a tier the client can ask for is a tier an attacker can ask for')

  // Tier payload boundaries.
  check('RESULT_ONLY returns before kinds are added',
    /if \(TIER_RESULT_ONLY\.equals\(tier\)\) \{\s*return out;\s*\}[\s\S]{0,400}out\.put\("kinds"/.test(svc))
  check('STANDARD returns before the subject profile is added',
    /if \(!TIER_FULL\.equals\(tier\)\) \{\s*return out;\s*\}[\s\S]{0,400}out\.put\("subject"/.test(svc))
  check('case content is FULL-only',
    /if \(full\) \{[\s\S]{0,240}m\.put\("detail", item\.detail\(\)\)/.test(svc),
    'charges, circumstances and subject matter must not reach STANDARD')
}

// ===========================================================================
// 5. Over-clearance yields NOT_CLEAR without disclosure
// ===========================================================================

if (exists(SERVICE)) {
  const svc = code(SERVICE)
  const doc = read(SERVICE)

  check('a subject above the caller drops the response to RESULT_ONLY',
    /if \(!maySeeSubject\(user, subject\)\) \{\s*return TIER_RESULT_ONLY;/.test(svc))

  check('threat level and institution are withheld with the subject',
    /out\.put\("threat_level", subjectVisible \? subject\.getThreatLevel\(\) : null\)/.test(svc)
    && /out\.put\("owning_institution", subjectVisible \? subject\.getOwningInstitution\(\) : null\)/.test(svc)
    && /out\.put\("subject_status", subjectVisible \? subject\.getStatus\(\) : null\)/.test(svc))

  check('a record is gated by BOTH its permission and its classification',
    /requiredPermission\(\) != null && !user\.can\(item\.requiredPermission\(\)\)/.test(svc)
    && /Rbac\.clearanceRank\(user\.clearance\(\)\) >= Rbac\.clearanceRank\(level\)/.test(svc))

  check('withheld is set from the difference, not from a flag',
    /withheld = disclosed\.size\(\) < assessment\.items\(\)\.size\(\)/.test(svc))

  check('a withheld record still reaches the verdict',
    /List<Item> disclosed = subjectVisible[\s\S]{0,300}\n\s*Map<String, Object> out = shell\(verdict/.test(svc),
    'the verdict is passed in already computed — projection cannot change it')

  check('the existence-disclosure channel is documented as deliberate',
    /deliberate existence.disclosure channel/i.test(doc)
    && /single, deliberate exception/i.test(doc),
    'this is the one place P06\'s "must not learn the record exists" rule is '
    + 'broken on purpose; if nobody wrote down why, the next reader closes it '
    + 'and turns every over-clearance case back into a false CLEAR')

  check('withheld is recorded on every audit row',
    /m\.put\("withheld", withheld\)/.test(svc))
}

// ===========================================================================
// 6. Anti-enumeration
// ===========================================================================

if (exists(SERVICE)) {
  const svc = code(SERVICE)

  check('exactly one identifier per request',
    /supplied > 1/.test(svc) && /Provide only one identifier per check/.test(read(SERVICE)))

  check('name matching is exact',
    /suspects\.findByFullNameIgnoreCase\(name\)/.test(svc)
    && !/findByFullNameLike|ilike|quickSearch/.test(svc),
    'a prefix or substring match here is a registry oracle at the lowest '
    + 'permission in the system')

  check('wildcard characters are refused in a name',
    /name\.indexOf\('%'\) >= 0 \|\| name\.indexOf\('_'\) >= 0/.test(svc))

  check('there is no candidate list or "did you mean" path',
    !/didYouMean|suggest|similar|levenshtein/i.test(svc))

  check('short identifiers are refused rather than broadened',
    /MIN_ID_DIGITS/.test(svc) && /MIN_PHONE_DIGITS/.test(svc) && /MIN_NAME_LENGTH/.test(svc))

  check('the rate limiter runs before the lookup',
    svc.indexOf('limiter.admit(user)') < svc.indexOf('resolve(body)')
    && svc.indexOf('limiter.admit(user)') > -1,
    'a limit applied after the query still answers one identifier per request')

  check('a refusal is audited', /CLEARANCE_CHECK_DENIED/.test(svc))
  check('a refusal is a 429, not a 403', /tooManyRequests/.test(svc))
}

if (exists(LIMITER)) {
  const lim = code(LIMITER)
  check('the limiter files a SIEM detection below the blocking threshold',
    /SIEM_THRESHOLD/.test(lim) && /BULK_ENUMERATION/.test(lim))
  check('a blocked caller also files a detection', /CLEARANCE_CHECK_RATE_LIMIT/.test(lim))
  check('a high miss ratio is detected as enumeration',
    /REGISTRY_ENUMERATION/.test(lim) && /MISS_RATIO/.test(lim))
  check('a refused check is still counted',
    /w\.checks\.addLast\(now\);[\s\S]{0,200}overHard = count > HARD_LIMIT/.test(lim),
    'not counting refusals lets a blocked caller hold the door open by knocking')
  check('the SIEM write cannot fail the request',
    exists(j('service/SiemSignal.java'))
    && /Propagation\.REQUIRES_NEW/.test(code(j('service/SiemSignal.java'))))
  check('SIEM emission is a separate bean, not a self-invocation',
    !/@Transactional[\s\S]{0,200}private[\s\S]{0,80}raise/.test(lim),
    'self-invocation bypasses the proxy and makes REQUIRES_NEW silently inert')
  check('the single-instance limitation is written down',
    /per backend instance|multi-instance/i.test(read(LIMITER)))
}

// ===========================================================================
// 7. Duplicate rows must not throw, and must not read as "no match"
// ===========================================================================

if (exists(SERVICE)) {
  const svc = code(SERVICE)
  check('National ID resolution returns a list',
    /Lookup\(Method\.NATIONAL_ID,\s*capped\(suspects\.findByNationalIdHash/.test(svc))
  check('no single-row fetch anywhere in resolution',
    !/findOneBy|getSingleResult|\.orElseThrow\(\)\s*;/.test(
      svc.slice(svc.indexOf('public Lookup resolve'), svc.indexOf('public Assessment assess'))),
    'a lookup that throws on the second row gets read as "no match" — at a '
    + 'checkpoint that is a wanted person walking through')
  check('duplicates are capped, not truncated to one',
    /MAX_MATCHES = 5/.test(svc) && /matches\.subList\(0, MAX_MATCHES\)/.test(svc))
  check('more than one match makes the answer inconclusive',
    /note \|\| ambiguous \|\| assessment\.incomplete\(\)/.test(svc))
}

// The three legacy lookups now go through the same resolver.
const PATROL = j('service/PatrolService.java')
const BORDER = j('service/BorderService.java')
if (exists(PATROL)) {
  const src = code(PATROL)
  check('patrol/check resolves through the shared service',
    /lookup\("national_id", nid, true\)/.test(src))
  check('patrol/officer-check resolves through the shared service',
    /lookup\("national_id", nid, false\)/.test(src))
  check('patrol/screen resolves through the shared service',
    /lookup\("national_id", digits, true\)[\s\S]{0,120}lookup\("full_name", q, true\)/.test(src))
  check('patrol no longer hashes or queries identifiers itself',
    !/Hashing\.sha256Hex|findByNationalIdHash|findByFullNameIgnoreCase/.test(src))
  check('DECEASED is still excluded from the village-leader paths',
    /alive[\s\S]{0,160}"DECEASED"/.test(src))
  check('the officer-grade scan still keeps DECEASED records',
    /lookup\("national_id", nid, false\)/.test(src))
}
if (exists(BORDER)) {
  const src = code(BORDER)
  check('border/verify assesses through the shared service',
    /clearance\.assess\(suspect\)\.kinds\(\)/.test(src))
  check('border/verify still reports exactly its four booleans',
    /warrantMatch = kinds\.contains/.test(src)
    && /watchlistMatch = kinds\.contains/.test(src)
    && /interpolMatch = kinds\.contains/.test(src)
    && /suspectMatch = true/.test(src))
  check('border/verify no longer queries warrants and interpol directly for the match',
    !/interpol\.existsBySuspectId/.test(src))
}

// ===========================================================================
// 8. Never a plaintext National ID, at any tier or in any log
// ===========================================================================

if (exists(SERVICE)) {
  const svc = code(SERVICE)
  check('the subject profile carries a masked identifier only',
    /m\.put\("national_id", s\.getNationalIdHash\(\) == null \? null : "/.test(svc)
    && !/m\.put\("national_id_hash"/.test(svc),
    'returning the digest is nearly as bad as the digits — it is a rainbow '
    + 'table away from them for a 16-digit space')
  // Scoped to auditState: the FULL-tier subject profile legitimately carries a
  // masked `national_id`, and a whole-file search would confuse the two.
  const auditBody = svc.slice(svc.indexOf('private Map<String, Object> auditState'))
    .split('return m;')[0]
  check('the audit row records the method, never the identifier',
    /m\.put\("method", lookup\.method\(\)\.name\(\)\)/.test(auditBody)
    && !/m\.put\("(national_id|passport|phone|full_name|value|query|identifier)"/.test(auditBody),
    'an audit table is not an exception to "the plaintext National ID is never '
    + 'stored anywhere in this system"')
  check('the identifier is not logged',
    !/log\.(warn|info|debug|error)\([^)]*nationalId/.test(svc))
}

// ===========================================================================
// 9. Every check audited with GPS; hits alert
// ===========================================================================

if (exists(SERVICE)) {
  const svc = code(SERVICE)
  const auditCalls = (svc.match(/audit\.event\("CLEARANCE_CHECK/g) ?? []).length
  check('every outcome is audited (refused, no match, and match)',
    auditCalls >= 3, `found ${auditCalls} audit call sites`)
  check('the audit carries the request context, GPS included',
    (svc.match(/\.context\(ctx\)\.save\(\)/g) ?? []).length >= 3)
  check('extractAuditContext / RequestContext supplies the GPS headers',
    /X-GPS-Lat/.test(read(j('common/RequestContext.java'))))
  check('the controller passes the request through',
    /RequestContext\.from\(http\)/.test(code(CONTROLLER)))

  check('a WANTED or INTERPOL hit raises a CRITICAL alert',
    /raiseIfAlertable/.test(svc)
    && /raiseTargeted\(eventId, subject\.getId\(\), "CRITICAL"/.test(svc))
  check('the alert is targeted, not broadcast',
    /raiseTargeted/.test(svc) && !/raiseBroadcast/.test(svc),
    'a broadcast puts every checkpoint hit in the country on every dashboard')
  check('an escaped inmate also alerts', /escaped[\s\S]{0,200}reasons\.add\("ESCAPED CUSTODY"\)/.test(svc))
  check('alert targets are valid institution_type values',
    /Set\.of\("RNP", "RIB", "RDF", "NISS", "RCS", "VILLAGE_LEADER", "INTERNATIONAL"\)/.test(svc))
  check('BORDER_SCAN is not written as a source_tag',
    !/setSourceTag\("BORDER_SCAN"\)/.test(svc),
    'BORDER_SCAN is absent from the source_tag enum in supabase_migration.sql')

  check('a sighting is recorded only when something adverse was found',
    /if \(VERDICT_NOT_CLEAR\.equals\(verdict\)\) \{\s*eventId = recordSighting/.test(svc),
    'GPS from an encounter with a person who has no record must be discarded, '
    + 'never persisted (Law No. 058/2021)')
}

// ===========================================================================
// 10. One UI component, on every institution dashboard
// ===========================================================================

const COMPONENT = w('components/shared/ClearanceCheck.tsx')
check('components/shared/ClearanceCheck.tsx exists', exists(COMPONENT))

if (exists(COMPONENT)) {
  const src = read(COMPONENT)
  for (const [verdict, cls] of [['CLEAR', 'bg-green-600'], ['NOT_CLEAR', 'bg-red-600'], ['PARTIAL', 'bg-amber-500']]) {
    check(`${verdict} has its own verdict colour`, src.includes(cls))
  }
  check('the verdict is readable without colour',
    /word: 'CLEAR'/.test(src) && /word: 'NOT CLEAR'/.test(src) && /word: 'PARTIAL'/.test(src)
    && /Icon: ShieldCheck/.test(src) && /Icon: ShieldAlert/.test(src),
    'a red/green pair alone is unreadable to about one man in twelve')
  check('the verdict is set at a glance size', /text-3xl[\s\S]{0,60}sm:text-4xl/.test(src))
  check('the withheld state is surfaced to the operator', /result\.withheld &&/.test(src))
  check('ambiguity is surfaced to the operator', /result\.ambiguous &&/.test(src))
  check('the component requests no tier',
    !/tier:\s*['"]/.test(src) && /clearanceApi\.check\(/.test(src))
  check('no hardcoded colour', !/#[0-9a-fA-F]{6}/.test(src),
    'colours must resolve through the theme token layer')
  check('solid accent fills use the on-accent guard', /on-accent/.test(src),
    'without it text-white re-points at a dark neutral in the light theme')
  check('the P11 seam is a slot, not a stub',
    /captureSlot/.test(src) && !/faceScan|arcface|biometric/i.test(src))
  check('position is read per check, not once on mount',
    /await currentPosition\(\)/.test(src) && !/useEffect\([^)]*getCurrentPosition/.test(src))
  check('a refused position does not fail the check',
    /\(\) => resolve\(null\)/.test(src))
}

const DASHBOARDS = ['niss', 'rnp', 'rib', 'rdf', 'rcs', 'patrol']

// All six landing pages now mount one shared dashboard, so the widget is asserted
// once where it actually lives — and each page is checked to mount that dashboard.
// Checking the page files for `<ClearanceCheck` directly would fail while the
// control is in fact on every screen.
const sharedDashboard = path.join(WEB, 'components', 'dashboards', 'AccountDashboard.tsx')
check('the shared dashboard exists', exists(sharedDashboard))
if (exists(sharedDashboard)) {
  const src = read(sharedDashboard)
  check('the shared dashboard renders ClearanceCheck',
    /import \{ ClearanceCheck \} from '@\/components\/shared\/ClearanceCheck'/.test(src)
    && /<ClearanceCheck/.test(src),
    'it is the one control an officer must reach without navigating anywhere')
}
for (const d of DASHBOARDS) {
  const p = path.join(WEB, 'app', '(dashboard)', d, 'page.tsx')
  check(`${d} dashboard exists`, exists(p))
  if (!exists(p)) continue
  check(`${d} dashboard mounts the shared dashboard`,
    /<AccountDashboard/.test(read(p)))
}

// The village-leader screening panel was replaced, not duplicated.
const patrolPage = path.join(WEB, 'app', '(dashboard)', 'patrol', 'page.tsx')
if (exists(patrolPage)) {
  const src = read(patrolPage)
  check('the bespoke village screening panel is gone',
    !/handleScreen|SCREEN_GUIDANCE|patrolApi\.screen/.test(src),
    'two clearance UIs on one page is the third version this package exists to remove')
}

// And its guidance survived the move.
if (exists(COMPONENT)) {
  const src = read(COMPONENT)
  check('the "do not confront" guidance moved into the shared component',
    /Do NOT confront this person/.test(src) && /STATUS_ADVICE/.test(src),
    'a verdict without an instruction hands the decision to whoever is least '
    + 'equipped to make it')
}

// ===========================================================================
// 11. Mobile: offline-tolerant, and never optimistic
// ===========================================================================

const MOB_STORE = path.join(MOBILE, 'lib', 'offlineStore.ts')
const MOB_CLEARANCE = path.join(MOBILE, 'lib', 'clearance.ts')
const MOB_SCREEN = path.join(MOBILE, 'app', '(app)', 'nid.tsx')

check('the mobile clearance queue exists', exists(MOB_STORE)
  && /enqueueClearanceCheck/.test(read(MOB_STORE)))
check('the mobile clearance runner exists', exists(MOB_CLEARANCE))

if (exists(MOB_CLEARANCE)) {
  const src = read(MOB_CLEARANCE)
  check('only transport failures are queued', /isTransportFailure/.test(src)
    && /if \(err\?\.response\?\.status\) return false/.test(src),
    'replaying a 400 or a 403 keeps a plaintext identifier on the device to get '
    + 'the same answer again')
  check('reconciliation reports what came back adverse', /adverse: \{/.test(src)
    && /verdict === 'NOT_CLEAR'/.test(src))
  check('replay is sequential', /for \(const entry of queue\)/.test(src)
    && !/Promise\.all\(/.test(src),
    'a device firing thirty checks on reconnect is indistinguishable from the '
    + 'enumeration the rate limiter exists to catch')
  check('a refused replay drops the stored identifier',
    /if \(!isTransportFailure\(e\)\) \{[\s\S]{0,200}discardClearanceCheck/.test(src))
}

if (exists(MOB_SCREEN)) {
  const src = read(MOB_SCREEN)
  check('an offline check reads UNKNOWN, never clear',
    /UNKNOWN:[\s\S]{0,200}NOT a clear/i.test(src))
  check('the mobile screen no longer branches on role',
    !/isVillageLeader|nidApi\.villageCheck|nidApi\.officerCheck/.test(src),
    'the app deciding how much to disclose is the bug P10 removes')
  check('the queue depth is visible to the officer', /queued offline/.test(src))
  check('reconciliation runs on mount', /reconcileChecks\(\)/.test(src))
  check('the withheld state is surfaced on mobile too', /result\?\.withheld &&/.test(src))
}

if (exists(MOB_STORE)) {
  const src = read(MOB_STORE)
  check('the queue is capped', /MAX_QUEUED_CHECKS/.test(src))
  check('why no local register copy exists is written down',
    /no local copy of the register|worst object/i.test(src))
}

// ===========================================================================
// 12. Both RBAC sources still agree
// ===========================================================================

if (exists(RBAC_TS) && exists(RBAC_JAVA)) {
  // Comments stripped: both matrices carry long justifications containing
  // quoted permission names, and parsing those as grants produced dozens of
  // phantom differences.
  const javaSrc = code(RBAC_JAVA)
  let mismatched = []
  for (const [role, perms] of Object.entries(ROLES)) {
    const block = javaSrc.slice(javaSrc.indexOf(`m.put("${role}"`))
    const end = block.indexOf('));')
    const javaPerms = (block.slice(0, end).match(/"[^"]+"/g) ?? [])
      .map(s => s.slice(1, -1)).filter(s => s !== role)
    const missing = perms.filter(p => !javaPerms.includes(p))
    const extra = javaPerms.filter(p => !perms.includes(p))
    if (missing.length || extra.length) {
      mismatched.push(`${role}: -${missing.join(',')} +${extra.join(',')}`)
    }
  }
  check('the TypeScript and Java permission matrices agree',
    mismatched.length === 0, mismatched.join('\n         '))
}

// ===========================================================================
// LIVE — assert over the corpus
// ===========================================================================

async function live() {
  const { SUPABASE_URL, SERVICE_ROLE_KEY } = require('./env')
  const { createClient } = require('@supabase/supabase-js')
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY,
    { auth: { persistSession: false } })

  // ── Duplicate national_id_hash rows must not throw ────────────────────────
  const { data: hashed, error: hashErr } = await db
    .from('suspects').select('id, national_id_hash')
    .not('national_id_hash', 'is', null).limit(2000)

  if (hashErr) {
    notes.push('could not read suspects: ' + hashErr.message)
  } else {
    const counts = {}
    for (const r of hashed) counts[r.national_id_hash] = (counts[r.national_id_hash] ?? 0) + 1
    const duplicated = Object.entries(counts).filter(([, n]) => n > 1)
    notes.push(`${hashed.length} people carry a National ID hash; `
      + `${duplicated.length} hash${duplicated.length === 1 ? '' : 'es'} are shared by more than one row`)
    // The resolver returns a list, so duplicates are a capped multi-match rather
    // than an exception. This asserts the shape the code depends on.
    check('duplicate hashes resolve to several rows, not an error',
      duplicated.every(([, n]) => n >= 2))
    if (duplicated.length === 0) {
      notes.push('NOTE: no duplicate National ID hashes in the corpus — the '
        + 'multi-row path is proven by the static checks only')
    }
  }

  // ── A person cleared under P05 must be CLEAR ──────────────────────────────
  const { data: cleared, error: clearedErr } = await db
    .from('convocation_records').select('id, suspect_id, status')
    .eq('status', 'CLEARED_INNOCENT')

  if (clearedErr) {
    notes.push('convocation_records unreadable: ' + clearedErr.message)
  } else if (!cleared.length) {
    notes.push('NOTE: no CLEARED_INNOCENT convocations in the corpus — the '
      + 'P05 clearance path proves nothing here')
  } else {
    // P05 hard-deletes both the convocation and, when it was the only reason the
    // person existed, the registry row. Anything still present must not be
    // counted as outstanding.
    let stillOutstanding = 0
    for (const c of cleared) {
      const { count } = await db.from('convocation_records')
        .select('id', { count: 'exact', head: true })
        .eq('suspect_id', c.suspect_id)
        .or('status.eq.NON_COMPLIANT,and(status.eq.ISSUED,report_by.lt.' +
            new Date().toISOString().slice(0, 10) + ')')
      if (count) stillOutstanding++
    }
    check('a person cleared as innocent has no outstanding convocation',
      stillOutstanding === 0,
      `${stillOutstanding} of ${cleared.length} cleared people still read as outstanding`)
    notes.push(`${cleared.length} people cleared as innocent under P05 checked`)
  }

  // ── What the corpus happens to hold ───────────────────────────────────────
  //
  // Reported, not asserted. Four of these tables are empty in the seed data, and
  // an empty table proves nothing either way — a check that lands on an empty
  // collection has tested nothing. The behaviour is proven instead by the
  // fixtures in `endpoint()`, which build one of each adverse record and tear
  // them down again.
  const SOURCES = [
    ['warrants',                 { active: true }],
    ['service_desertions',       { status: 'DESERTED' }],
    ['transit_records',          null],
    ['community_threat_records', null],
    ['corrections_records',      null],
    ['interpol_notices',         null],
    ['watchlist_entries',        null],
  ]
  const populated = []
  for (const [table, filter] of SOURCES) {
    let q = db.from(table).select('suspect_id', { count: 'exact', head: true })
    if (filter) for (const [k, v] of Object.entries(filter)) q = q.eq(k, v)
    const { count, error } = await q
    if (error) { notes.push(`${table}: unreadable (${error.message})`); continue }
    populated.push(`${table}=${count ?? 0}`)
  }
  notes.push('corpus rows per source: ' + populated.join(', '))

  // ── Registry statuses that must alert ─────────────────────────────────────
  const { count: wanted } = await db.from('suspects')
    .select('id', { count: 'exact', head: true })
    .in('status', ['WANTED', 'INTERPOL_FLAGGED'])
  notes.push(`${wanted ?? 0} people carry a WANTED or INTERPOL_FLAGGED status`)
  check('there is at least one alertable subject in the corpus', (wanted ?? 0) > 0)

  // ── Clearance spread, so the over-clearance path is reachable ─────────────
  const { data: levels } = await db.from('suspects').select('clearance_level').limit(2000)
  if (levels) {
    const spread = {}
    for (const r of levels) spread[r.clearance_level ?? 'null'] = (spread[r.clearance_level ?? 'null'] ?? 0) + 1
    notes.push('subject classifications: '
      + Object.entries(spread).map(([k, n]) => `${k}=${n}`).join(', '))
    check('the corpus holds subjects above UNCLASSIFIED',
      Object.entries(spread).some(([k, n]) => k !== 'UNCLASSIFIED' && k !== 'null' && n > 0),
      'without a classified subject the withholding path is never exercised live')
  }

  // ── A genuinely clean person must exist, or CLEAR is untested ─────────────
  const { data: sample } = await db.from('suspects')
    .select('id, status').eq('status', 'ACTIVE').limit(200)
  if (sample?.length) {
    let clean = 0
    for (const s of sample.slice(0, 40)) {
      const [wc, dc, cc, ic] = await Promise.all([
        db.from('warrants').select('id', { count: 'exact', head: true })
          .eq('suspect_id', s.id).eq('active', true),
        db.from('service_desertions').select('id', { count: 'exact', head: true })
          .eq('suspect_id', s.id).eq('status', 'DESERTED'),
        db.from('convocation_records').select('id', { count: 'exact', head: true })
          .eq('suspect_id', s.id),
        db.from('interpol_notices').select('id', { count: 'exact', head: true })
          .eq('suspect_id', s.id),
      ])
      if (!wc.count && !dc.count && !cc.count && !ic.count) clean++
    }
    check('the corpus contains people who are genuinely clear', clean > 0,
      'if nobody is clear, a CLEAR verdict has never been produced')
    notes.push(`${clean} of 40 sampled ACTIVE people carry no adverse record`)
  } else {
    notes.push('NOTE: no ACTIVE suspects sampled — the CLEAR path proves nothing here')
  }
}

// ===========================================================================
// ENDPOINT — the behaviour itself, against a running backend
//
// Everything above reads code. This section reads answers. It builds a
// throwaway person carrying one of each adverse record, asks the endpoint about
// them as each of the fourteen roles, and deletes everything again — because the
// seed corpus has no desertions, no transits, no Interpol notices and no
// watchlist entries, so asserting over it would pass vacuously for four of the
// nine sources this check exists to consult.
//
// Cleanup is checked, and a failure to clean up is reported loudly. A harness
// that leaves a fabricated wanted person in a national register is worse than
// no harness.
// ===========================================================================

async function endpoint() {
  const { JWT_SECRET, SUPABASE_URL, SERVICE_ROLE_KEY } = require('./env')
  const { SignJWT } = require('jose')
  const { createClient } = require('@supabase/supabase-js')
  const { createHash, randomUUID } = require('crypto')

  const BASE = process.env.BASE || 'http://localhost:8080/api/v1'
  const secret = new TextEncoder().encode(JWT_SECRET)
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

  // Real user rows, so the audit writes this produces carry valid actor ids.
  const { data: users, error: userErr } = await db
    .from('users').select('id, badge_number, full_name, role, institution, clearance_level')
  if (userErr) { notes.push('endpoint section skipped: ' + userErr.message); return }

  const byRole = {}
  for (const u of users) if (!byRole[u.role]) byRole[u.role] = u

  async function token(role, sessionId) {
    const u = byRole[role]
    return new SignJWT({
      user_id: u.id, badge_number: u.badge_number, full_name: u.full_name,
      institution: u.institution, role: u.role, clearance: u.clearance_level,
      session_id: sessionId ?? randomUUID(), type: 'access',
    }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600).sign(secret)
  }

  let transportFailures = 0

  /**
   * One request, tolerant of a dropped connection.
   *
   * A transport failure is retried once and then reported as status 0 rather than
   * thrown. During the 148-request rate-limit burst a single dropped keep-alive
   * would otherwise abort the whole endpoint section — and "the socket closed" is
   * not an answer about rate limiting, so it must not be counted as one either.
   */
  async function ask(role, body, t) {
    const bearer = t ?? await token(role)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await send(bearer, body)
      } catch (e) {
        transportFailures++
        if (attempt === 1) {
          return { status: 0, json: null, transport: String(e?.message ?? e) }
        }
      }
    }
    return { status: 0, json: null }
  }

  async function send(bearer, body) {
    const res = await fetch(BASE + '/clearance-check', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        // The GPS headers useGeoAudit injects on web and the location provider
        // injects on mobile. Present so the audit assertion below is meaningful.
        'x-gps-lat': '-1.9441', 'x-gps-lng': '30.0619',
      },
      body: JSON.stringify(body),
    })
    let json; try { json = await res.json() } catch { json = null }
    return { status: res.status, json }
  }

  // Reachability first: everything below is meaningless against a dead service.
  try {
    const ping = await ask('NISS_DIRECTOR', { national_id: '0000000000000000' })
    if (ping.status >= 500 || ping.status === 404) {
      notes.push(`endpoint section skipped: ${BASE} answered ${ping.status}`)
      return
    }
  } catch (e) {
    notes.push(`endpoint section skipped: ${BASE} unreachable (${e.message})`)
    return
  }

  // ── Fixtures ─────────────────────────────────────────────────────────────
  //
  // Exactly sixteen digits: that is a Rwandan National ID, and /patrol/check
  // rejects anything else. Date.now() is thirteen, so the leading digit plus a
  // pad is what makes the length right — an earlier version produced fourteen
  // and every legacy assertion below failed with a 400 that looked like a
  // regression and was a bad fixture.
  const stamp = Date.now()
  const nid = prefix => (prefix + String(stamp)).padEnd(16, '0').slice(0, 16)
  const NID_CLEAN = nid('9')
  const NID_DIRTY = nid('8')
  const NID_DUPE = nid('7')
  const NID_SECRET = nid('6')
  const NID_P05 = nid('5')
  const sha = v => createHash('sha256').update(v).digest('hex')

  const created = { suspects: [], warrants: [], desertions: [], convocations: [], transits: [] }

  async function makePerson(name, nid, extra = {}) {
    const { data, error } = await db.from('suspects').insert({
      first_name: name.split(' ')[0],
      last_name: name.split(' ').slice(1).join(' '),
      status: 'ACTIVE', clearance_level: 'UNCLASSIFIED', threat_level: 1,
      owning_institution: 'RNP', national_id_hash: sha(nid),
      notes: 'P10 verification fixture — delete on sight',
      ...extra,
    }).select('id').single()
    if (error) throw new Error('fixture person: ' + error.message)
    created.suspects.push(data.id)
    return data.id
  }

  let cleanId, dirtyId, dupeA, dupeB, secretId, p05Id
  try {
    // A person the register holds nothing against.
    cleanId = await makePerson(`ZZTest Clean${stamp}`, NID_CLEAN)

    // A person carrying one of every adverse record type.
    dirtyId = await makePerson(`ZZTest Adverse${stamp}`, NID_DIRTY,
      { status: 'WANTED', threat_level: 5 })

    const w = await db.from('warrants').insert({
      suspect_id: dirtyId, warrant_type: 'ARREST', active: true,
      charges: 'P10 fixture charge', issued_by: 'RNP', issued_by_court: 'Fixture Court',
    }).select('id').single()
    if (!w.error) created.warrants.push(w.data.id)
    else notes.push('warrant fixture failed: ' + w.error.message)

    const d = await db.from('service_desertions').insert({
      suspect_id: dirtyId, institution: 'RDF', status: 'DESERTED',
      weapon_taken: true, clearance_level: 'CONFIDENTIAL',
      circumstances: 'P10 fixture circumstances',
      declared_deserted_at: new Date().toISOString().slice(0, 10),
    }).select('id').single()
    if (!d.error) created.desertions.push(d.data.id)
    else notes.push('desertion fixture failed: ' + d.error.message)

    const c = await db.from('convocation_records').insert({
      suspect_id: dirtyId, institution: 'RIB', status: 'ISSUED',
      convocation_reference: `P10-FIX-${stamp}`, issuing_office: 'Fixture Office',
      report_by: '2020-01-01', clearance_level: 'CONFIDENTIAL',
      subject_matter: 'P10 fixture subject matter',
    }).select('id').single()
    if (!c.error) created.convocations.push(c.data.id)
    else notes.push('convocation fixture failed: ' + c.error.message)

    const t = await db.from('transit_records').insert({
      suspect_id: dirtyId, institution: 'RNP', status: 'IN_TRANSIT',
      clearance_level: 'CONFIDENTIAL', destination_district: 'Fixture',
      purpose: 'P10 fixture purpose',
    }).select('id').single()
    if (!t.error) created.transits.push(t.data.id)
    else notes.push('transit fixture failed: ' + t.error.message)

    // Two rows sharing one National ID hash — the live bug this package fixes.
    dupeA = await makePerson(`ZZTest Dupe${stamp}`, NID_DUPE)
    dupeB = await makePerson(`ZZTest Dupe${stamp} Two`, NID_DUPE, { status: 'WANTED' })

    // A file classified above an UNCLASSIFIED caller.
    secretId = await makePerson(`ZZTest Secret${stamp}`, NID_SECRET,
      { clearance_level: 'SECRET', status: 'WANTED', threat_level: 4 })

    // A person whose only record was a convocation cleared as innocent (P05).
    // P05 hard-deletes the convocation, so the fixture is the state it leaves:
    // a registry person with nothing outstanding.
    p05Id = await makePerson(`ZZTest Cleared${stamp}`, NID_P05)
    const p05 = await db.from('convocation_records').insert({
      suspect_id: p05Id, institution: 'RIB', status: 'CLEARED_INNOCENT',
      convocation_reference: `P10-P05-${stamp}`, issuing_office: 'Fixture Office',
      report_by: '2020-01-01', clearance_level: 'CONFIDENTIAL',
      cleared_at: new Date().toISOString(), clearance_reason: 'P10 fixture',
    }).select('id').single()
    if (!p05.error) created.convocations.push(p05.data.id)

    // ── A clean person is CLEAR, at every tier ─────────────────────────────
    for (const role of ['NISS_DIRECTOR', 'RNP_PATROL', 'VILLAGE_LEADER']) {
      const r = await ask(role, { national_id: NID_CLEAN })
      check(`${role}: a person with no records is CLEAR`,
        r.status === 200 && r.json?.verdict === 'CLEAR',
        `${r.status} ${r.json?.verdict}`)
      check(`${role}: a CLEAR result discloses no records`,
        !r.json?.records?.length && !r.json?.withheld,
        JSON.stringify(r.json?.records ?? r.json?.withheld))
    }

    // ── A person cleared under P05 is CLEAR ────────────────────────────────
    const p05r = await ask('RIB_INVESTIGATOR', { national_id: NID_P05 })
    check('a person cleared as innocent under P05 returns CLEAR',
      p05r.json?.verdict === 'CLEAR',
      `${p05r.json?.verdict} kinds=${JSON.stringify(p05r.json?.kinds)}`)

    // ── Each adverse record type makes them NOT_CLEAR ──────────────────────
    const full = await ask('NISS_DIRECTOR', { national_id: NID_DIRTY })
    check('a person with adverse records is NOT_CLEAR',
      full.json?.verdict === 'NOT_CLEAR', String(full.json?.verdict))
    check('NISS_DIRECTOR is served the FULL tier', full.json?.tier === 'FULL')
    for (const kind of ['REGISTRY_STATUS', 'WARRANT', 'DESERTION', 'CONVOCATION', 'TRANSIT']) {
      check(`FULL tier discloses the ${kind} record`,
        (full.json?.kinds ?? []).includes(kind),
        JSON.stringify(full.json?.kinds))
    }
    check('FULL tier returns the subject profile', !!full.json?.subject)
    check('FULL tier returns case content', full.json?.records?.some(r => r.detail))
    check('FULL tier never returns a plaintext National ID',
      !JSON.stringify(full.json).includes(NID_DIRTY)
      && !JSON.stringify(full.json).includes(sha(NID_DIRTY)))

    // ── STANDARD: kinds and dates, no case content, no identity ────────────
    const std = await ask('RCS_OFFICER', { national_id: NID_DIRTY })
    check('RCS_OFFICER reaches the endpoint', std.status === 200, String(std.status))
    check('a lower tier still reports NOT_CLEAR', std.json?.verdict === 'NOT_CLEAR')
    check('STANDARD-grade caller gets record kinds', Array.isArray(std.json?.kinds))
    check('a caller without desertion:read is not told about the desertion',
      !(std.json?.kinds ?? []).includes('DESERTION'),
      JSON.stringify(std.json?.kinds))
    check('a withheld record still sets withheld', std.json?.withheld === true)

    // ── RESULT_ONLY: verdict, status, threat, institution — nothing else ───
    const ro = await ask('VILLAGE_LEADER', { national_id: NID_DIRTY })
    check('VILLAGE_LEADER is served RESULT_ONLY', ro.json?.tier === 'RESULT_ONLY')
    check('RESULT_ONLY reports NOT_CLEAR', ro.json?.verdict === 'NOT_CLEAR')
    check('RESULT_ONLY discloses threat level and owner',
      ro.json?.threat_level === 5 && ro.json?.owning_institution === 'RNP')
    check('RESULT_ONLY discloses no record kinds, reasons or identity',
      ro.json?.kinds === undefined && ro.json?.records === undefined
      && ro.json?.reasons === undefined && ro.json?.subject === undefined,
      JSON.stringify(Object.keys(ro.json ?? {})))

    // ── Over-clearance: NOT_CLEAR, disclosing nothing ──────────────────────
    const over = await ask('RNP_PATROL', { national_id: NID_SECRET })
    check('a SECRET subject still returns NOT_CLEAR to an UNCLASSIFIED caller',
      over.json?.verdict === 'NOT_CLEAR', String(over.json?.verdict))
    check('an over-clearance subject is dropped to RESULT_ONLY',
      over.json?.tier === 'RESULT_ONLY', String(over.json?.tier))
    check('an over-clearance subject discloses no attributes at all',
      over.json?.threat_level === null && over.json?.owning_institution === null
      && over.json?.subject_status === null && over.json?.subject === undefined)
    check('the withheld flag is the only thing that says why',
      over.json?.withheld === true)
    const overCleared = await ask('NISS_DIRECTOR', { national_id: NID_SECRET })
    check('the same subject is fully disclosed to a cleared caller',
      overCleared.json?.tier === 'FULL' && !!overCleared.json?.subject,
      'proves the withholding above was clearance, not an empty record')

    // ── Duplicate National ID hashes must not throw ────────────────────────
    const dup = await ask('NISS_DIRECTOR', { national_id: NID_DUPE })
    check('duplicate national_id_hash rows do not throw', dup.status === 200,
      `${dup.status} ${JSON.stringify(dup.json).slice(0, 120)}`)
    check('duplicates are not read as "no match"', dup.json?.found === true)
    check('duplicates are flagged as ambiguous', dup.json?.ambiguous === true)
    check('the worst of the duplicate rows decides the verdict',
      dup.json?.verdict === 'NOT_CLEAR',
      'one row is WANTED and one is ACTIVE — answering from the first is how a '
      + 'wanted person walks through on a namesake')

    // ── Partial names return nothing ───────────────────────────────────────
    for (const partial of [`ZZTest Adverse`, `ZZTest`, `zztest adverse${stamp}x`]) {
      const r = await ask('NISS_DIRECTOR', { full_name: partial })
      check(`a partial name ("${partial.slice(0, 18)}") matches nobody`,
        r.status === 200 && r.json?.found === false,
        `${r.status} found=${r.json?.found}`)
    }
    const exact = await ask('NISS_DIRECTOR', { full_name: `ZZTest Adverse${stamp}` })
    check('the exact full name does match', exact.json?.found === true)
    const wildcard = await ask('NISS_DIRECTOR', { full_name: `ZZTest Adverse%` })
    check('a wildcard is refused, not interpreted', wildcard.status === 400,
      String(wildcard.status))

    // ── Request shape ──────────────────────────────────────────────────────
    check('no identifier is a 400',
      (await ask('NISS_DIRECTOR', {})).status === 400)
    check('two identifiers are a 400',
      (await ask('NISS_DIRECTOR', { national_id: NID_CLEAN, passport: 'X1' })).status === 400)
    check('a short National ID is a 400',
      (await ask('NISS_DIRECTOR', { national_id: '123' })).status === 400)
    check('unauthenticated is a 401',
      (await fetch(BASE + '/clearance-check', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ national_id: NID_CLEAN }),
      })).status === 401)

    // ── The role x tier matrix, live ───────────────────────────────────────
    for (const [role, expected] of Object.entries(EXPECTED_TIERS)) {
      if (!byRole[role]) { notes.push(`no live user for ${role}`); continue }
      const r = await ask(role, { national_id: NID_CLEAN })
      if (expected === null) {
        check(`${role} is refused the endpoint entirely`, r.status === 403,
          `${r.status}`)
      } else {
        check(`${role} is answered at ${expected}`,
          r.status === 200 && r.json?.tier === expected,
          `${r.status} tier=${r.json?.tier}`)
      }
    }

    // ── Every check is audited, with GPS ───────────────────────────────────
    const since = new Date(stamp - 5000).toISOString()
    const { data: audits } = await db.from('audit_log')
      .select('event_type, action, gps_lat, gps_lng, after_state, actor_role')
      .eq('event_type', 'CLEARANCE_CHECK').gte('event_timestamp', since)
      .limit(500)
    check('checks are written to the audit log', (audits?.length ?? 0) > 0,
      `${audits?.length ?? 0} rows`)
    if (audits?.length) {
      check('every audited check carries GPS',
        audits.every(a => a.gps_lat !== null && a.gps_lng !== null),
        `${audits.filter(a => a.gps_lat === null).length} rows without coordinates`)
      check('the audit records the method, the verdict and the tier',
        audits.every(a => a.after_state?.method && a.after_state?.verdict && a.after_state?.tier))
      check('the audit records whether anything was withheld',
        audits.every(a => typeof a.after_state?.withheld === 'boolean'))
      check('no audit row carries a plaintext identifier',
        !JSON.stringify(audits).includes(NID_DIRTY)
        && !JSON.stringify(audits).includes(NID_CLEAN))
      check('the audit records the full kinds, not the disclosed subset',
        audits.some(a => a.actor_role === 'VILLAGE_LEADER'
          && (a.after_state?.kinds ?? []).includes('DESERTION')),
        'the audit is the record of what the register held, not of what the '
        + 'caller was shown')
    }

    // ── A WANTED hit raises a CRITICAL targeted alert ──────────────────────
    const { data: alerts } = await db.from('alerts')
      .select('id, severity, title, target_institutions, suspect_id')
      .eq('suspect_id', dirtyId)
    check('a WANTED hit raised an alert', (alerts?.length ?? 0) > 0)
    if (alerts?.length) {
      check('the alert is CRITICAL', alerts.every(a => a.severity === 'CRITICAL'))
      check('the alert is targeted, not a broadcast',
        alerts.every(a => Array.isArray(a.target_institutions) && a.target_institutions.length > 0),
        JSON.stringify(alerts[0].target_institutions))
      check('the alert names the checkpoint as its source',
        alerts.some(a => /CHECKPOINT/.test(a.title ?? '')))
    }
    const { data: sightings } = await db.from('intelligence_events')
      .select('id, location_lat, location_lng, criminal_record_found')
      .eq('suspect_id', dirtyId)
    check('a NOT_CLEAR records a sighting', (sightings ?? []).some(s => s.criminal_record_found))
    check('the sighting carries the position from the X-GPS headers',
      (sightings ?? []).some(s => s.location_lat !== null && s.location_lng !== null),
      'this request sent coordinates only as headers, the way useGeoAudit does — '
      + 'reading them from the body alone produced a positionless sighting')
    const { data: cleanEvents } = await db.from('intelligence_events')
      .select('id').eq('suspect_id', cleanId)
    check('a CLEAR records no sighting and no position',
      (cleanEvents?.length ?? 0) === 0,
      'GPS from an encounter with a person who has no record must be discarded '
      + '(Law No. 058/2021)')

    // ── The rate limit trips, and is logged ────────────────────────────────
    //
    // One session for the whole burst so the window belongs to one caller. The
    // hard limit is 150 in ten minutes; 170 requests proves the boundary rather
    // than approaching it.
    //
    // Fired in small concurrent batches, not one at a time. The window is a
    // *rolling* ten minutes, so a sequential burst against a remote database can
    // take longer than the window it is trying to fill — the earliest checks age
    // out as the later ones arrive and the count never reaches the limit. A
    // first attempt did exactly that and reported "no 429 in 160 checks", which
    // reads as a missing rate limit and was in fact a slow harness.
    //
    // The batch is FOUR, and that number is load-bearing. Hikari is capped at 10
    // connections (IMS_DB_POOL_MAX) and each check holds one for its own
    // transaction while its REQUIRES_NEW audit write asks for a second. Ten
    // concurrent checks therefore hold every connection and none is free for the
    // audit writes they are all waiting on — the pool deadlocks and unwinds only
    // on the 20-second connection timeout, which is slower than sequential. Stay
    // below half the pool.
    const burstToken = await token('RNP_PATROL')
    const burstStart = Date.now()
    let firstBlockAt = null
    let sent = 0
    let siemBefore = 0
    {
      const { count } = await db.from('siem_events')
        .select('id', { count: 'exact', head: true })
        .in('rule_name', ['BULK_ENUMERATION', 'CLEARANCE_CHECK_RATE_LIMIT'])
        .gte('created_at', since)
      siemBefore = count ?? 0
    }
    for (let batch = 0; batch < 43 && firstBlockAt === null; batch++) {
      const results = await Promise.all(Array.from({ length: 4 }, () =>
        ask('RNP_PATROL', { national_id: NID_CLEAN }, burstToken)))
      results.forEach((r, i) => {
        const n = sent + i + 1
        if (r.status === 429 && (firstBlockAt === null || n < firstBlockAt)) firstBlockAt = n
      })
      sent += results.length
    }
    const burstSeconds = Math.round((Date.now() - burstStart) / 1000)
    if (transportFailures) {
      notes.push(`${transportFailures} request(s) dropped at the transport layer `
        + 'and were retried — localhost keep-alives do not always survive a burst')
    }
    notes.push(`rate-limit burst: ${sent} checks in ${burstSeconds}s `
      + `(window is ${10 * 60}s — a slower burst than that cannot fill it)`)
    check('the rate limit trips', firstBlockAt !== null,
      firstBlockAt === null
        ? `no 429 in ${sent} checks over ${burstSeconds}s`
        : `first 429 at check ${firstBlockAt}`)
    check('the limit trips at the documented threshold, not earlier',
      firstBlockAt === null || firstBlockAt > 140,
      `first 429 at ${firstBlockAt} — HARD_LIMIT is 150 and earlier role checks `
      + 'share this caller\'s window')

    const { data: siem } = await db.from('siem_events')
      .select('rule_name, severity, description')
      .in('rule_name', ['BULK_ENUMERATION', 'CLEARANCE_CHECK_RATE_LIMIT'])
      .gte('created_at', since)
    check('abnormal volume files a SIEM detection',
      (siem?.length ?? 0) > siemBefore,
      `${siem?.length ?? 0} detections`)
    check('the SIEM detection names the surface',
      (siem ?? []).some(s => /clearance/i.test(s.description ?? '')))
    const { data: denials } = await db.from('audit_log')
      .select('id, after_state').eq('event_type', 'CLEARANCE_CHECK_DENIED')
      .gte('event_timestamp', since)
    check('a refused check is audited', (denials?.length ?? 0) > 0,
      `${denials?.length ?? 0} rows`)
    check('the refusal audit says why', (denials ?? [])
      .every(d => d.after_state?.reason === 'RATE_LIMIT'))

    // ── The three endpoints P10 re-backed still answer as they did ─────────
    //
    // These have live callers — the village-leader portal, the mobile app, the
    // RDF verify screen — and their contracts are unchanged. Only the lookup and
    // the assessment underneath them moved, so what is asserted here is the
    // response shape each caller reads, not the new one.
    const post = async (role, path, body) => {
      const res = await fetch(BASE + path, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await token(role)}`, 'content-type': 'application/json',
          'x-gps-lat': '-1.9441', 'x-gps-lng': '30.0619',
        },
        body: JSON.stringify(body),
      })
      let json; try { json = await res.json() } catch { json = null }
      return { status: res.status, json }
    }

    const pc = await post('VILLAGE_LEADER', '/patrol/check', { nid: NID_DIRTY })
    check('/patrol/check still returns found + classification',
      pc.status === 200 && pc.json?.found === true
      && pc.json?.classification?.status === 'WANTED'
      && pc.json?.classification?.threat_level === 5
      && pc.json?.classification?.owning_institution === 'RNP',
      `${pc.status} ${JSON.stringify(pc.json?.classification)}`)
    check('/patrol/check still leaks no identity',
      !JSON.stringify(pc.json).includes('ZZTest'))
    check('/patrol/check still returns {found:false} on no match',
      (await post('VILLAGE_LEADER', '/patrol/check', { nid: '1111111111111111' }))
        .json?.found === false)
    check('/patrol/check still rejects a non-16-digit NID',
      (await post('VILLAGE_LEADER', '/patrol/check', { nid: '123' })).status === 400)

    const psId = await post('VILLAGE_LEADER', '/patrol/screen', { query: NID_DIRTY })
    check('/patrol/screen still returns matches[] for an ID query',
      psId.status === 200 && psId.json?.matches?.[0]?.status === 'WANTED'
      && !JSON.stringify(psId.json).includes('ZZTest'),
      `${psId.status} ${JSON.stringify(psId.json).slice(0, 120)}`)
    check('/patrol/screen still rejects a query under three characters',
      (await post('VILLAGE_LEADER', '/patrol/screen', { query: 'ab' })).status === 400)

    const oc = await post('RNP_PATROL', '/patrol/officer-check', { nid: NID_DIRTY })
    check('/patrol/officer-check still returns the full identity',
      oc.status === 200 && oc.json?.found === true && !!oc.json?.suspect?.full_name,
      `${oc.status} ${JSON.stringify(oc.json).slice(0, 120)}`)

    const bv = await post('RDF_BORDER_OFFICER', '/border/verify',
      { doc_type: 'NATIONAL_ID', doc_number: NID_DIRTY, border_post: 'Gatuna' })
    check('/border/verify still returns its four match booleans',
      bv.status === 200 && bv.json?.verification_status === 'FLAGGED'
      && bv.json?.suspect_match === true && bv.json?.warrant_match === true
      && typeof bv.json?.watchlist_match === 'boolean'
      && typeof bv.json?.interpol_match === 'boolean',
      `${bv.status} ${JSON.stringify(bv.json).slice(0, 200)}`)
    check('/border/verify still escalates to CRITICAL on a warrant',
      bv.json?.risk_level === 'CRITICAL')
    check('/border/verify still returns the subject with active_warrants',
      (bv.json?.suspect?.active_warrants ?? []).length > 0)
    const bvClean = await post('RDF_BORDER_OFFICER', '/border/verify',
      { doc_type: 'PASSPORT', doc_number: 'ZZ-NOBODY-' + stamp })
    check('/border/verify still reports an unknown document as CLEAN/LOW',
      bvClean.json?.verification_status === 'CLEAN' && bvClean.json?.risk_level === 'LOW',
      JSON.stringify(bvClean.json).slice(0, 120))

  } finally {
    // ── Teardown ─────────────────────────────────────────────────────────
    //
    // Children before parents: every fixture row carries an FK to the person.
    // audit_log entries are left — the table is append-only by trigger and a
    // harness that could delete from it would be a hole in the audit itself.
    const suspectIds = created.suspects
    if (suspectIds.length) {
      const { data: bvRows } = await db.from('border_verifications')
        .select('id').in('ims_suspect_id', suspectIds)
      if (bvRows?.length) {
        await db.from('border_verifications').delete().in('id', bvRows.map(r => r.id))
      }
      await db.from('alerts').delete().in('suspect_id', suspectIds)
      await db.from('location_records').delete().in('suspect_id', suspectIds)
      await db.from('intelligence_events').delete().in('suspect_id', suspectIds)
      await db.from('warrants').delete().in('suspect_id', suspectIds)
      await db.from('service_desertions').delete().in('suspect_id', suspectIds)
      await db.from('convocation_records').delete().in('suspect_id', suspectIds)
      await db.from('transit_records').delete().in('suspect_id', suspectIds)
      await db.from('person_profiles').delete().in('suspect_id', suspectIds)
      await db.from('suspects').delete().in('id', suspectIds)
    }

    // Assert the cleanup, loudly. Leaving a fabricated wanted person in a
    // national register is a worse outcome than any failure above.
    const { count: leftover } = await db.from('suspects')
      .select('id', { count: 'exact', head: true }).in('id', suspectIds)
    check('every fixture was deleted', (leftover ?? 0) === 0,
      `${leftover} fixture people still in the register — REMOVE THEM: `
      + suspectIds.join(', '))
  }
}

// ===========================================================================

async function main() {
  if (LIVE) {
    try {
      await live()
    } catch (e) {
      failures.push('live section threw: ' + e.message)
    }
    try {
      await endpoint()
    } catch (e) {
      failures.push('endpoint section threw: ' + e.message + '\n' + (e.stack ?? ''))
    }
  }

  console.log('')
  console.log('verify-clearance-check — P10' + (LIVE ? ' (live)' : ''))
  console.log('─'.repeat(64))
  for (const n of notes) console.log('  note ' + n)
  if (notes.length) console.log('')
  for (const f of failures) console.log('  FAIL ' + f)
  console.log('')
  console.log(`  ${pass} passed, ${failures.length} failed`)
  if (!LIVE) {
    console.log('  (run with --live to assert over the corpus)')
  }
  process.exit(failures.length ? 1 : 0)
}

main()
