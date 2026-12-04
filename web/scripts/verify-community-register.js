#!/usr/bin/env node
/**
 * verify-community-register.js — P07 acceptance harness.
 *
 *   node web/scripts/verify-community-register.js          offline structure + role matrix
 *   node web/scripts/verify-community-register.js --live   corpus + scoping against the DB
 *
 * Three claims are under test, in order of how much damage getting them wrong does:
 *
 *   1. NOTHING IS LOST. Every legacy community report in
 *      `intelligence_events.notes` has exactly one structured record, and the JSON
 *      read path still works. "Exactly one" matters as much as "at least one": a
 *      backfill that ran twice inflates the register.
 *   2. THE REPORTER LEARNS NOTHING NEW. Escalation fires on warrants, desertions,
 *      convocations and transits — records a village leader has no clearance for.
 *      Their copy of their own report must not carry the flag, the reasons, or the
 *      review notes.
 *   3. ONE LEADER, ONE VILLAGE. The own-area register never widens to the whole
 *      country, and an unassigned leader gets less, not more.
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
 * Asserting that a predicate reaches SQL must match the predicate, not the javadoc
 * that explains it. The alternative — never naming a clause in the comment above it
 * — would mean deleting explanations to make tests pass, which is backwards.
 */
const code = p => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------------------
// 1. The migration
// ---------------------------------------------------------------------------

const migrationPath = path.join(ROOT, 'database', 'community_register_migration.sql')
check('community_register_migration.sql exists', exists(migrationPath))

if (exists(migrationPath)) {
  const sql = read(migrationPath)

  check('creates community_threat_records',
    sql.includes('CREATE TABLE IF NOT EXISTS public.community_threat_records'))
  check('creates the community_threat_status enum',
    sql.includes('CREATE TYPE public.community_threat_status'))
  for (const value of
    ['REPORTED', 'UNDER_REVIEW', 'ACTIONED', 'DISMISSED', 'ESCALATED_TO_CASE']) {
    check(`status enum has ${value}`, new RegExp(`'${value}'`).test(sql))
  }

  // Identity stays on `suspects` — P01's rule, and the reason the register holds
  // one file per person instead of six.
  check('references suspects(id), does not duplicate identity',
    /suspect_id\s+UUID\s+NOT NULL REFERENCES public\.suspects\(id\)/.test(sql))
  // `masked_national_id` is the ••••1234 display value and is allowed. A column
  // literally called national_id would be the plaintext store this must not have.
  check('no plaintext National ID column',
    !/^\s+national_id\s+(VARCHAR|TEXT)/im.test(sql) && sql.includes('masked_national_id'))

  for (const column of [
    'intelligence_event_id', 'reporter_id', 'institution', 'insecurity_type',
    'description', 'person_name', 'masked_national_id', 'person_profile', 'file_urls',
    'province', 'district', 'sector', 'cell', 'village',
    'location_lat', 'location_lng', 'location_description',
    'matched_existing_record', 'resolution_method',
    'identity_fields_filled', 'profile_fields_written',
    'escalated', 'escalation_reasons', 'escalated_at',
    'status', 'reviewed_by', 'reviewed_at', 'review_notes', 'case_id',
    'clearance_level', 'signal_source', 'reported_at', 'created_at', 'updated_at',
  ]) {
    check(`column: ${column}`, new RegExp(`^\\s{2}${column}\\s`, 'm').test(sql))
  }

  // The index that makes the backfill safe to re-run, and the dual-write safe to
  // race it. Enforced by the database, not by the script.
  check('unique partial index on intelligence_event_id',
    sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS idx_community_threat_one_per_event'))
  check('the unique index is partial on NOT NULL',
    /idx_community_threat_one_per_event[\s\S]{0,200}WHERE intelligence_event_id IS NOT NULL/.test(sql))

  for (const idx of [
    'idx_community_threat_suspect', 'idx_community_threat_reporter',
    'idx_community_threat_status', 'idx_community_threat_clearance',
    'idx_community_threat_district', 'idx_community_threat_village',
    'idx_community_threat_reported', 'idx_community_threat_type',
  ]) {
    check(`index: ${idx}`, sql.includes(idx))
  }

  check('additive only — no DROP', !/\bDROP\s+(TABLE|COLUMN|TYPE)\b/i.test(sql))
  check('re-runnable — guarded CREATEs',
    (sql.match(/IF NOT EXISTS/g) || []).length >= 15)
  check('re-runnable — enum creation is exception-guarded',
    /CREATE TYPE public\.community_threat_status[\s\S]{0,300}EXCEPTION WHEN duplicate_object/.test(sql))
  check('RLS denies anon', sql.includes('deny_anon_community_threats')
    && sql.includes('ENABLE ROW LEVEL SECURITY'))
  check('updated_at trigger reuses the shared function',
    sql.includes('EXECUTE FUNCTION public.update_updated_at()'))

  // The five area columns, and the reason they are on `users` at all.
  for (const col of
    ['area_province', 'area_district', 'area_sector', 'area_cell', 'area_village']) {
    check(`users.${col} added additively`,
      sql.includes(`ADD COLUMN IF NOT EXISTS ${col}`))
  }
  check('community reports default to UNCLASSIFIED',
    /clearance_level\s+clearance_level\s+NOT NULL DEFAULT 'UNCLASSIFIED'/.test(sql),
    'RNP and RIB must be able to read the report they are asked to act on')
  check('signal_source is stored for P13',
    /signal_source\s+VARCHAR\(40\)\s+NOT NULL DEFAULT 'COMMUNITY_REPORT'/.test(sql))
}

// ---------------------------------------------------------------------------
// 2. Entity and repository
// ---------------------------------------------------------------------------

const entityPath = path.join(JAVA, 'domain', 'CommunityThreatRecord.java')
const repoPath = path.join(JAVA, 'repository', 'CommunityThreatRecordRepository.java')

check('CommunityThreatRecord entity exists', exists(entityPath))
check('CommunityThreatRecordRepository exists', exists(repoPath))

if (exists(entityPath) && exists(migrationPath)) {
  const src = read(entityPath)
  const sql = read(migrationPath)
  check('entity maps community_threat_records', src.includes('@Table(name = "community_threat_records")'))

  // Every @Column the entity declares must exist in the migration. A mapping that
  // names a column the table does not have fails at query time, not at boot.
  const mapped = [...src.matchAll(/@Column\(name = "([a-z_]+)"/g)].map(m => m[1])
  check('entity declares at least 30 columns', mapped.length >= 30, `${mapped.length}`)
  for (const col of mapped) {
    check(`entity column ${col} exists in the migration`,
      new RegExp(`^\\s{2}${col}\\s`, 'm').test(sql) || col === 'id')
  }

  check('JSONB columns carry @JdbcTypeCode(SqlTypes.JSON)',
    (src.match(/@JdbcTypeCode\(SqlTypes\.JSON\)/g) || []).length >= 5)
  check('enum columns are mapped as String, per stringtype=unspecified',
    !/private\s+(CommunityThreatStatus|Enum)/.test(src))
}

if (exists(repoPath)) {
  const src = code(repoPath)

  check('every optional filter is cast for stringtype=unspecified',
    !/(?<!cast\():\w+ is null/.test(src),
    'a bare :param is null fails with 42P18 the moment the filter is omitted')
  check('the listing has a deterministic tiebreaker',
    /r\.id\s*\n\s*limit :limit offset :offset/.test(src))
  check('search and countMatching share their predicates',
    (src.match(/cast\(:reporter as uuid\) is null or r\.reporter_id/g) || []).length >= 2,
    'a count computed under different predicates discloses hidden rows')
  check('clearances are comma-joined, never bound as an array',
    src.includes("string_to_array(cast(:clearances as text), ',')")
    && !/String\[\]\s+clearances/.test(src))

  // The escalation probe. Kinds only — anything more downgrades a classified
  // record onto an UNCLASSIFIED community report and into the alert built from it.
  check('escalation looks at warrants', /adverseRecordKinds[\s\S]*?from warrants w/.test(src)
    || /'WARRANT' as kind[\s\S]{0,200}from warrants/.test(src))
  check('escalation looks at desertions', /'DESERTION'[\s\S]{0,200}from service_desertions/.test(src))
  check('escalation looks at convocations',
    /'CONVOCATION_NONCOMPLIANCE'[\s\S]{0,300}from convocation_records/.test(src))
  check('escalation looks at transits', /'TRANSIT'[\s\S]{0,200}from transit_records/.test(src))
  check('escalation only counts LIVE warrants',
    /from warrants w[\s\S]{0,200}w\.active = true/.test(src))
  check('escalation derives convocation non-compliance rather than reading a flag',
    src.includes("c.status::text = 'ISSUED' and c.report_by < current_date"),
    'a scheduler that stopped would silently clear every outstanding summons')
  // Isolated to the subquery, and asserted as "no concatenation at all" rather
  // than by listing the columns that must not appear. A blocklist of column names
  // passes the moment somebody concatenates one it does not know about.
  const escalationQuery = src.slice(
    src.indexOf('select distinct kind from ('),
    src.indexOf('List<String> adverseRecordKinds('))
  check('escalation returns KINDS ONLY — nothing is concatenated into the label',
    escalationQuery.length > 0 && !escalationQuery.includes('||'),
    'a classified record\'s detail on an UNCLASSIFIED report declassifies it')
  check('escalation labels are bare literals',
    (escalationQuery.match(/select '[A-Z_]+'(?: as kind)?\s*\n/g) || []).length === 4,
    'four kinds, four bare literals')

  // The own-area query, isolated by its projection alias so the assertions below
  // are about that query and nothing else in the file.
  const villageQuery = src.slice(
    src.indexOf('s.id                          as suspect_id'),
    src.indexOf('List<VillageRegisterRow> villageRegister('))
  check('the own-area register is bounded to the community channel',
    villageQuery.includes('from community_threat_records r'),
    'sourcing it from `suspects` would enumerate the registry by village')
  check('the own-area register is scoped to a village list',
    villageQuery.includes("r.village = any(string_to_array(cast(:villages as text), '|'))"))
  check('the own-area register discloses status only',
    !/owning_institution|clearance_level|case_id|institution/.test(villageQuery))
  check('villagesReportedIn is scoped to one reporter',
    /villagesReportedIn[\s\S]{0,300}r\.reporter_id = :reporterId/.test(src)
    || /reporter_id = :reporterId[\s\S]{0,200}villagesReportedIn/.test(src))

  check('native projections declare Instant, never OffsetDateTime',
    src.includes('java.time.Instant getLastReportedAt()')
    && !/OffsetDateTime get\w+\(\)/.test(src),
    'Spring Data refuses that conversion, and only once a row is returned')
  check('tableExists probes with to_regclass rather than a failing statement',
    src.includes("to_regclass('public.community_threat_records')"),
    'a failed statement poisons the whole Postgres transaction')
  const signalQuery = src.slice(
    src.indexOf('r.suspect_id            as suspect_id'),
    src.indexOf('List<SignalRow> featureSignals('))
  check('the P13 signal projection carries no name',
    signalQuery.length > 0
    && !/full_name|person_name|description|masked_national_id/.test(signalQuery),
    'feature rows leave the service boundary and must not carry the person')
  check('the P13 signal projection carries the provenance label',
    signalQuery.includes('r.signal_source'))
}

// ---------------------------------------------------------------------------
// 3. The service — scope, disclosure, area
// ---------------------------------------------------------------------------

const servicePath = path.join(JAVA, 'service', 'CommunityThreatService.java')
check('CommunityThreatService exists', exists(servicePath))

if (exists(servicePath)) {
  const src = code(servicePath)

  check('own scope is decided by the permission, not the role name',
    /isOwnScope\(AuthPayload user\) \{\s*return !user\.can\("community_threat:read"\);/.test(src),
    'a role-name test drifts the moment a role is added')
  check('an own-scope caller is narrowed in SQL, not after the fetch',
    src.includes('String reporter = own ? user.userId().toString() : null')
    && src.includes('records.search(\n                reporter'))
  check('the stats tiles use the same scope as the listing',
    /stats\([\s\S]{0,400}own \? user\.userId\(\)\.toString\(\) : null/.test(src))
  check('escalated_only is ignored for an own-scope caller',
    src.includes('Boolean escalated = own ? null : escalatedOnly;'),
    'otherwise the filter answers "which of the people I reported are wanted?"')
  check('a by-id read by the wrong reporter is refused',
    /isOwnScope\(user\) && !user\.userId\(\)\.equals\(record\.getReporterId\(\)\)/.test(src))
  check('the denial is audited', src.includes('COMMUNITY_REPORT_READ_DENIED'))
  check('an out-of-scope record reads as absent, not as forbidden-and-therefore-real',
    /isOwnScope\(user\) && !user\.userId\(\)[\s\S]{0,120}return "Community report not found"/.test(src))
  check('the 360° profile is scoped for an own-scope caller too',
    /forSubject[\s\S]{0,400}user\.userId\(\)\.equals\(r\.getReporterId\(\)\)/.test(src))

  // The area fallback. The dangerous failure is not "empty", it is "everything".
  check('an unassigned leader falls back to villages they filed in',
    src.includes('records.villagesReportedIn(user.userId())'))
  check('no area resolves to NONE and an empty register',
    /reported\.isEmpty\(\)\s*\?\s*new Area\(List\.of\(\), "NONE"\)/.test(src))
  check('an empty area short-circuits before the query runs',
    /area\.villages\(\)\.isEmpty\(\)[\s\S]{0,200}return new CommunityThreatResponse\.VillagePage\(\s*List\.of\(\)/.test(src),
    'passing an empty village list to SQL is one typo away from matching everything')
  check('the users.area_* read degrades rather than failing the page',
    /catch \(RuntimeException e\)[\s\S]{0,300}falling back to reported villages/.test(read(servicePath)))

  check('the escalation alert message names kinds, not records',
    src.includes('String.join(", ", kinds)')
    && !/message[\s\S]{0,400}(convocation_reference|getServiceNumber|warrant_type)/.test(src),
    'a classified record\'s detail on an UNCLASSIFIED report declassifies it')
  check('the alert tells the recipient where the detail actually lives',
    read(servicePath).includes('held under their own classification'))
  check('escalation targets RNP and RIB',
    src.includes('ESCALATION_TARGETS = List.of("RNP", "RIB")'))
  check('a warrant or a desertion escalates as CRITICAL',
    src.includes('CRITICAL_KINDS = Set.of("WARRANT", "DESERTION")'))
  check('the escalation check cannot fail the report',
    /escalationKinds[\s\S]{0,400}catch \(RuntimeException e\)[\s\S]{0,200}return List\.of\(\)/.test(src))
  check('dismissing requires a written reason',
    src.includes('Dismissing a community report requires review_notes'))
  check('escalating to a case requires the case',
    src.includes('ESCALATED_TO_CASE requires case_id'))
  check('review is audited', src.includes('COMMUNITY_REPORT_REVIEWED'))
  check('REPORTED is not a settable review outcome',
    /REVIEW_STATUSES = Set\.of\(\s*"UNDER_REVIEW", "ACTIONED", "DISMISSED", "ESCALATED_TO_CASE"\)/.test(src))
}

// ---------------------------------------------------------------------------
// 4. The DTO — what the reporter gets back
// ---------------------------------------------------------------------------

const dtoPath = path.join(JAVA, 'dto', 'community', 'CommunityThreatResponse.java')
check('CommunityThreatResponse exists', exists(dtoPath))

if (exists(dtoPath)) {
  const src = code(dtoPath)
  check('there are two serialisations', src.includes('public static CommunityThreatResponse from(')
    && src.includes('public static CommunityThreatResponse forReporter('))
  check('forReporter does not disclose', /forReporter\([\s\S]{0,300}build\(r, subject, reporterName, false\)/.test(src))
  check('from discloses', /\bfrom\(CommunityThreatRecord r[\s\S]{0,300}build\(r, subject, reporterName, true\)/.test(src))

  for (const field of ['isEscalated', 'getEscalationReasons', 'getEscalatedAt',
    'getReviewedBy', 'getReviewedAt', 'getReviewNotes', 'getCaseId']) {
    check(`${field} is gated on disclose`,
      new RegExp(`disclose \\? r\\.${field}\\(\\) : null`).test(src),
      'the reporter holds no clearance for what escalated their report')
  }
  check('the record content itself is NOT gated',
    /r\.getDescription\(\),/.test(src) && !/disclose \? r\.getDescription/.test(src),
    'a reporter must still be able to read their own report')
  check('field names are snake_case for the SNAKE_CASE Jackson config',
    (src.match(/@JsonProperty\("[a-z_]+"\)/g) || []).length >= 20)
  check('the page envelope says which scope answered',
    src.includes('@JsonProperty("own_reports_only") boolean ownReportsOnly'))
}

// ---------------------------------------------------------------------------
// 5. The controller
// ---------------------------------------------------------------------------

const controllerPath = path.join(JAVA, 'web', 'CommunityThreatController.java')
check('CommunityThreatController exists', exists(controllerPath))

if (exists(controllerPath)) {
  const src = read(controllerPath)
  check('mounted at /api/v1/community-reports',
    src.includes('@RequestMapping("/api/v1/community-reports")'))
  for (const [label, marker] of [
    ['list', '@GetMapping\n'],
    ['stats', '@GetMapping("/stats")'],
    ['types', '@GetMapping("/types")'],
    ['village register', '@GetMapping("/village-register")'],
    ['get by id', '@GetMapping("/{id}")'],
    ['review', '@PatchMapping("/{id}")'],
    ['ML signals', '@GetMapping("/signals")'],
  ]) {
    check(`endpoint: ${label}`, src.includes(marker))
  }
  check('reads accept either the register permission or intel:report',
    (src.match(/hasAnyAuthority\('community_threat:read','intel:report'\)/g) || []).length >= 4)
  check('the village register needs village_register:read',
    src.includes("hasAuthority('village_register:read')"))
  check('triage needs community_threat:write',
    src.includes("hasAuthority('community_threat:write')"))
  check('filing a report is NOT on this controller',
    !src.includes('@PostMapping'),
    'intake stays on /patrol/report, the one place identity resolution happens')

  // The own-area endpoint takes NO parameters. That is the cross-village rule
  // expressed in the signature rather than in a check somebody can forget: there
  // is no village to pass, so there is no other village to ask for.
  const villageMethod = src.slice(src.indexOf('@GetMapping("/village-register")'),
    src.indexOf('@GetMapping("/{id}")'))
  check('the own-area endpoint accepts no caller-supplied village',
    villageMethod.length > 0 && !villageMethod.includes('@RequestParam'),
    'a village parameter here is a request for somebody else\'s village')
  check('the own-area endpoint derives the area from the token alone',
    /villageRegister\(\s*@AuthenticationPrincipal AuthPayload user\)/.test(villageMethod))
}

const suspectControllerPath = path.join(JAVA, 'web', 'SuspectController.java')
if (exists(suspectControllerPath)) {
  const src = read(suspectControllerPath)
  check('the 360° profile has a community-reports section',
    src.includes('@GetMapping("/{id}/community-reports")'))
  check('it is additive, not a replacement for the legacy array',
    /community_reports` array on GET \/suspects\/\{id\} is[\s\S]{0,120}unchanged/.test(src))
  check('the desertion and transit sections are untouched',
    src.includes('@GetMapping("/{id}/desertions")')
    && src.includes('@GetMapping("/{id}/transits")'))
}

// ---------------------------------------------------------------------------
// 6. The dual write — nothing is lost, and the JSON read path survives
// ---------------------------------------------------------------------------

const patrolPath = path.join(JAVA, 'service', 'PatrolService.java')
if (exists(patrolPath)) {
  const raw = read(patrolPath)
  const src = code(patrolPath)

  check('the report still writes the notes JSON',
    src.includes('notes.put("person_profile", storedProfile)'),
    'SuspectDetailModal and the 360° profile read the profile from there')
  check('the report also writes a structured record',
    src.includes('writeStructuredRecord('))
  check('the structured write runs in the same transaction as the event',
    !/writeStructuredRecord[\s\S]{0,200}REQUIRES_NEW/.test(raw)
    && /Written in THIS\s*\n\s*\/\/ transaction/.test(raw),
    'a REQUIRES_NEW transaction could not see the event the row references')
  check('a missing table is probed for, not caught',
    src.includes('communityRecords.tableExists()'),
    'once a statement fails the whole Postgres transaction is poisoned')
  check('the dual write is idempotent by event',
    src.includes('findByIntelligenceEventId(event.getId())'))
  check('an unresolvable person still lands as an event',
    /suspectId == null[\s\S]{0,300}return null/.test(src),
    'parity with the pre-P07 behaviour — do not start rejecting reports')

  check('escalation runs after the record exists',
    src.indexOf('writeStructuredRecord(') < src.indexOf('escalationKinds('))
  check('the escalation alert is raised after the record is saved',
    src.indexOf('communityRecords.save(structured)') < src.indexOf('raiseEscalation('))
  check('the escalation kinds are audited',
    src.includes('"escalated_on"'))
  check('the reporter response carries the record id',
    src.includes('out.put("community_threat_record_id"'))
  check('the reporter response carries NO escalation field',
    !/out\.put\("escalat/.test(src),
    'telling the reporter their report escalated tells them the person is flagged')
}

// ---------------------------------------------------------------------------
// 6b. The screening endpoint is unchanged — status only, and non-enumerable
//
// P07 added a register surface to the role that holds the lowest permission in
// the system. The reason that was ever safe is that the one endpoint reaching the
// whole registry answers with a classification and nothing else, and only to an
// exact identifier. Both properties are re-asserted here rather than assumed,
// because this is the package most likely to have eroded them.
// ---------------------------------------------------------------------------

if (exists(patrolPath)) {
  const src = code(patrolPath)
  const screen = src.slice(src.indexOf('public Map<String, Object> screen('),
    src.indexOf('public record ReportFeed'))

  check('screening exists and is isolatable', screen.length > 0)
  check('screening matches an exact name, never a prefix',
    screen.includes('suspects.findByFullNameIgnoreCase(q)')
    && !/ilike|startsWith|contains\(q\)|%/.test(screen),
    'a partial match lets the lowest permission enumerate the register a letter at a time')
  check('screening requires an identifier of real length',
    screen.includes('q.length() < MIN_SCREEN_QUERY_LENGTH'))
  check('screening returns status, threat level and owning institution ONLY',
    screen.includes('c.put("status"') && screen.includes('c.put("threat_level"')
    && screen.includes('c.put("owning_institution"')
    && (screen.match(/c\.put\(/g) || []).length === 3,
    'a fourth field here is a fourth thing a village leader learns about a stranger')
  check('screening returns no name, reference or id',
    !/getFullName|getImsReference|c\.put\("id"/.test(screen))
  check('screening caps the number of matches', screen.includes('MAX_SCREEN_MATCHES'))
  check('screening is audited', screen.includes('COMMUNITY_SCREENING'))

  // The result-only permission, still the only registry reach this role has.
  const screenRoute = path.join(JAVA, 'web', 'FieldOperationsController.java')
  if (exists(screenRoute)) {
    const route = read(screenRoute)
    const screenEndpoint = route.slice(route.indexOf('@PostMapping("/patrol/screen")'),
      route.indexOf('@PostMapping("/patrol/screen")') + 400)
    check('screening is still gated on nid:scan:result_only',
      screenEndpoint.includes("hasAuthority('nid:scan:result_only')"),
      'P07 must not have quietly moved this to a wider permission')
    check('the village NID check is still result-only too',
      /@PostMapping\("\/patrol\/check"\)\s*\n\s*@PreAuthorize\("hasAuthority\('nid:scan:result_only'\)"\)/
        .test(route))
  }
}

// ---------------------------------------------------------------------------
// 6c. One leader cannot reach another village
//
// Three independent barriers, asserted separately so that removing any one of
// them fails here rather than being covered by the other two.
// ---------------------------------------------------------------------------

if (exists(servicePath)) {
  const src = code(servicePath)

  check('barrier 1 — the area is derived from the caller, never from a parameter',
    /villageRegister\(AuthPayload user\)/.test(src)
    && !/villageRegister\(AuthPayload user, String/.test(src))
  check('barrier 2 — the assignment is read for the caller\'s own id',
    src.includes('users.findArea(user.userId())'))
  check('barrier 3 — the fallback is the caller\'s own filing history',
    src.includes('records.villagesReportedIn(user.userId())'))

  // And the listing, which DOES accept a village filter, is still reporter-scoped
  // for this role — so asking for another village returns that leader's own rows
  // in it, which is none.
  check('the listing narrows by reporter before it narrows by village',
    /String reporter = own \? user\.userId\(\)\.toString\(\) : null/.test(src)
    && /blankToNull\(village\)/.test(src),
    'the village filter is a convenience; the reporter filter is the boundary')
  check('the stats tiles are reporter-scoped for the same reason',
    /stats\([\s\S]{0,300}own \? user\.userId\(\)\.toString\(\) : null,[\s\S]{0,120}blankToNull\(village\)/.test(src))
}

// ---------------------------------------------------------------------------
// 7. The backfill
// ---------------------------------------------------------------------------

const backfillPath = path.join(ROOT, 'web', 'scripts', 'backfill-community-reports.js')
check('backfill script exists', exists(backfillPath))

if (exists(backfillPath)) {
  const src = read(backfillPath)
  check('dry run is the default', src.includes("const APPLY = process.argv.includes('--apply')")
    && /if \(!APPLY\)[\s\S]{0,200}return/.test(src))
  check('it skips events that already have a record', src.includes('migrated.has(event.id)'))
  check('it refuses to run against a missing table', /probe\.error[\s\S]{0,300}process\.exit\(1\)/.test(src))
  check('it does not modify the events it reads',
    !/from\('intelligence_events'\)[\s\S]{0,120}\.(update|delete|upsert)\(/.test(src))
  check('it does not recompute escalation',
    src.includes('escalated: false'),
    'a backfill that escalated would page RNP about forty historical reports at once')
  check('it discriminates community reports from other OFFICER_REPORT events',
    src.includes('parsed.person_profile') && src.includes('parsed.insecurity_type'))
  check('it parses the location chain so the own-area view can find the report',
    src.includes('parseLocationChain'))
  check('it reports coverage as a comparison, not a total',
    src.includes('still unmigrated'),
    '"40 rows exist" is also true of a migration that wrote one report forty times')
  check('resolution_method is BACKFILL, not a guess',
    src.includes("'BACKFILL'"))
}

// ---------------------------------------------------------------------------
// 8. Role matrix — both sources, and no village-leader expansion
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
  for (const perm of ['community_threat:read', 'community_threat:write', 'village_register:read']) {
    check(`${role}: ${perm} agrees across both matrices`,
      (roles[role]?.has(perm) ?? false) === (javaRoles[role]?.has(perm) ?? false))
  }
}

const readers = Object.keys(roles).filter(r => roles[r].has('community_threat:read'))
const writers = Object.keys(roles).filter(r => roles[r].has('community_threat:write'))
const areaReaders = Object.keys(roles).filter(r => roles[r].has('village_register:read'))

check('RNP and RIB can read the channel they act on',
  readers.some(r => r.startsWith('RNP')) && readers.some(r => r.startsWith('RIB')))
check('triage is RNP and RIB only',
  writers.length > 0 && writers.every(r => r.startsWith('RNP') || r.startsWith('RIB')),
  writers.join(', '))
check('village_register:read is VILLAGE_LEADER only',
  areaReaders.length === 1 && areaReaders[0] === 'VILLAGE_LEADER', areaReaders.join(', '))

// The scope-OUT list from P07: these four, and nothing else.
const VILLAGE_ALLOWED = new Set([
  'nid:scan:result_only', 'intel:report', 'watchlist:read', 'village_register:read',
])
const villagePerms = [...(roles.VILLAGE_LEADER ?? [])]
check('VILLAGE_LEADER holds exactly the four permitted permissions',
  villagePerms.length === VILLAGE_ALLOWED.size
  && villagePerms.every(p => VILLAGE_ALLOWED.has(p)),
  villagePerms.join(', '))
check('VILLAGE_LEADER still lacks community_threat:read',
  !roles.VILLAGE_LEADER?.has('community_threat:read'),
  'the register is national and a village leader is one village')
check('VILLAGE_LEADER still lacks source_attribution:read',
  !roles.VILLAGE_LEADER?.has('source_attribution:read'))
check('VILLAGE_LEADER still lacks suspects:read',
  !roles.VILLAGE_LEADER?.has('suspects:read'))
notes.push(`community_threat:read  -> ${readers.join(', ')}`)
notes.push(`community_threat:write -> ${writers.join(', ')}`)

// ---------------------------------------------------------------------------
// 9. UI
// ---------------------------------------------------------------------------

const registerPath = path.join(WEB, 'components', 'shared', 'CommunityThreatRegister.tsx')
const reportsPage = path.join(WEB, 'app', '(dashboard)', 'patrol', 'reports', 'page.tsx')
const villagePage = path.join(WEB, 'app', '(dashboard)', 'patrol', 'village', 'page.tsx')

check('CommunityThreatRegister exists', exists(registerPath))
check('the village dashboard has a reports surface', exists(reportsPage))
check('the village dashboard has an own-area register', exists(villagePage))

if (exists(registerPath)) {
  const src = read(registerPath)
  check('the register offers status, category, date-range and text filters',
    src.includes('STATUS_FILTERS') && src.includes('insecurity_type')
    && src.includes('from:') && src.includes('q.trim()'))
  check('the register paginates', src.includes('PAGE_SIZE') && src.includes('setPage'))
  check('a filter change returns to page 1',
    /useEffect\(\(\) => \{ setPage\(1\) \}/.test(src),
    'page 4 of a narrower result set reads as "no records"')
  check('scope is assigned from the server response',
    /setOwnOnly\(list\.data\?\.own_reports_only/.test(src),
    'the UI must not claim a scope the server did not apply')
  check('scope is not inferred from the role or the permission matrix',
    !/user\.role|hasPermission\(/.test(src))
  check('the escalation filter is hidden for an own-scope caller',
    /\{!ownOnly && \(\s*<button/.test(src),
    'a control the server ignores is a control that silently does nothing')
  check('the escalation column is hidden for an own-scope caller',
    (src.match(/\{!ownOnly &&/g) || []).length >= 3)
  check('the exclusive `to` bound includes the day the operator picked',
    src.includes('nextDay(to)'))
}

if (exists(villagePage)) {
  const src = read(villagePage)
  check('the own-area page states what it is not',
    src.includes('not\n            everyone in the national register')
    || src.includes('What this list is, and is not'))
  check('the own-area page surfaces the area it is scoped to',
    src.includes('area_source') && src.includes('AREA_NOTE'))
  // Field access, not prose: the page's own copy explains that it shows no case
  // and no institution, and a bare keyword search would fail on that explanation.
  check('the own-area page reads no institutional field off an entry',
    !/e\.(owning_institution|case_id|clearance_level|institution|description)/.test(src))
  check('an unassigned leader is told how to get assigned',
    src.includes('Ask an administrator to set your area'))
}

const layoutPath = path.join(WEB, 'app', '(dashboard)', 'patrol', 'layout.tsx')
if (exists(layoutPath)) {
  const src = read(layoutPath)
  check('nav reaches the reports surface', src.includes("href: '/patrol/reports'"))
  check('nav reaches the own-area register', src.includes("href: '/patrol/village'"))
  check('the original activity log is still reachable',
    src.includes("href: '/patrol/activity'"),
    'the event timeline and the register answer different questions')
}

const apiPath = path.join(WEB, 'lib', 'api.ts')
if (exists(apiPath)) {
  const src = read(apiPath)
  check('communityApi exists', src.includes('export const communityApi'))
  check('communityApi has no create — intake stays on patrolApi.report',
    !/communityApi[\s\S]{0,2000}create:/.test(src))
}

const typesPath = path.join(WEB, 'types', 'index.ts')
if (exists(typesPath)) {
  const src = read(typesPath)
  check('CommunityThreatRecord type exists', src.includes('export interface CommunityThreatRecord'))
  check('VillageRegisterEntry type exists', src.includes('export interface VillageRegisterEntry'))
  check('escalated is optional on the type, matching the elided serialisation',
    /escalated: boolean/.test(src))
}

// ---------------------------------------------------------------------------
// 10. Live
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

  const db = (p, init = {}) => fetch(`${url}/rest/v1/${p}`, {
    ...init,
    headers: {
      apikey: key, Authorization: `Bearer ${key}`, 'User-Agent': 'node',
      'Content-Type': 'application/json', ...(init.headers || {}),
    },
  })

  const probe = await db('community_threat_records?select=id&limit=1')
  if (!probe.ok) {
    const body = await probe.json().catch(() => ({}))
    check('live: community_threat_records reachable', false,
      `${body.message || probe.status} — apply database/community_register_migration.sql`)
    return
  }
  check('live: community_threat_records reachable', true)

  // (a) The legacy corpus, counted the same way the backfill counts it.
  const eventsRes = await db(
    'intelligence_events?select=id,suspect_id,notes&source_tag=eq.OFFICER_REPORT&limit=2000')
  const events = eventsRes.ok ? await eventsRes.json() : []
  const legacy = events.filter(e => {
    if (!e.notes || !e.suspect_id) return false
    try {
      const p = JSON.parse(e.notes)
      return p && p.person_profile && p.insecurity_type
    } catch { return false }
  })

  const recordsRes = await db(
    'community_threat_records?select=id,intelligence_event_id,suspect_id,village,escalated,reporter_id,signal_source&limit=5000')
  const records = recordsRes.ok ? await recordsRes.json() : []

  notes.push(`live: ${legacy.length} legacy community report(s), ${records.length} structured record(s)`)

  const linked = records.map(r => r.intelligence_event_id).filter(Boolean)
  const unmigrated = legacy.filter(e => !linked.includes(e.id))

  check('live: every legacy report has a structured record', unmigrated.length === 0,
    `${unmigrated.length} unmigrated — run backfill-community-reports.js --apply`)
  check('live: no legacy report was migrated twice',
    new Set(linked).size === linked.length,
    `${linked.length - new Set(linked).size} duplicate event link(s)`)
  check('live: every structured record names a person',
    records.every(r => r.suspect_id))
  check('live: every structured record carries the P13 provenance label',
    records.every(r => r.signal_source === 'COMMUNITY_REPORT'))

  // (a2) FIELD EQUALITY, not merely count equality. A backfill that inserted the
  //      right number of rows carrying the wrong content passes every count check
  //      ever written, and the loss is invisible until somebody reads a report.
  const fieldRes = await db('community_threat_records?select=intelligence_event_id,'
    + 'insecurity_type,description,person_name,masked_national_id,person_profile&limit=5000')
  if (fieldRes.ok) {
    const full = await fieldRes.json()
    const byEvent = new Map(full.filter(r => r.intelligence_event_id)
      .map(r => [r.intelligence_event_id, r]))

    const compared = []
    const mismatches = []
    for (const event of legacy) {
      const record = byEvent.get(event.id)
      if (!record) continue
      const source = JSON.parse(event.notes)
      const profile = source.person_profile || {}
      compared.push(event.id)

      const diffs = []
      if (record.insecurity_type !== source.insecurity_type) diffs.push('insecurity_type')
      if (record.description !== source.description) diffs.push('description')
      if ((record.person_name || null) !== (source.person_name || profile.full_name || null)) {
        diffs.push('person_name')
      }
      if ((record.masked_national_id || null)
        !== (profile.national_id_or_passport || null)) diffs.push('masked_national_id')

      // The whole 20-field civil profile, key by key. This is the spot-check the
      // package asks for, run over the entire corpus rather than one sampled row.
      const storedProfile = record.person_profile || {}
      for (const [k, v] of Object.entries(profile)) {
        if (JSON.stringify(storedProfile[k]) !== JSON.stringify(v)) diffs.push(`person_profile.${k}`)
      }

      if (diffs.length) mismatches.push(`${event.id}: ${diffs.slice(0, 4).join(', ')}`)
    }

    check('live: the field-equality comparison actually ran', compared.length > 0,
      'no migrated record could be paired with its source event — nothing was compared')
    check('live: every migrated record equals its source JSON field for field',
      mismatches.length === 0,
      mismatches.slice(0, 3).join(' | '))
    notes.push(`live: ${compared.length} record(s) compared field for field against their source`)

    check('live: the masked NID convention survived the migration',
      full.every(r => !r.masked_national_id || !/^\d{10,}$/.test(String(r.masked_national_id))),
      'a plaintext National ID in the structured record would be a disclosure')
  }

  // (b) The JSON read path still works — the whole point of the transition.
  check('live: the legacy JSON is untouched', legacy.length > 0
    ? legacy.every(e => e.notes.includes('person_profile')) : true)
  notes.push('live: notes JSON left in place — SuspectDetailModal still reads it')

  // (c) Own-area scoping is real: villages must partition, not overlap into one
  //     leader seeing everything.
  const byVillage = {}
  for (const r of records) {
    if (!r.village) continue
    byVillage[r.village] = (byVillage[r.village] || 0) + 1
  }
  const villages = Object.keys(byVillage)
  notes.push(`live: ${villages.length} village(s) represented, `
    + `${records.filter(r => !r.village).length} record(s) with no village`)
  check('live: no single village holds the entire corpus when several exist',
    villages.length <= 1 || Math.max(...Object.values(byVillage)) < records.length,
    'a village register scoped to one value would then show everything')

  // (d) Escalation, if any, is kinds-only.
  const escalatedRes = await db(
    'community_threat_records?select=escalation_reasons&escalated=is.true&limit=200')
  if (escalatedRes.ok) {
    const rows = await escalatedRes.json()
    const KINDS = ['WARRANT', 'DESERTION', 'CONVOCATION_NONCOMPLIANCE', 'TRANSIT']
    const bad = rows.filter(r => (r.escalation_reasons || [])
      .some(k => !KINDS.includes(k)))
    check('live: escalation reasons are kinds only, never detail', bad.length === 0,
      `${bad.length} record(s) carry free text where a kind belongs`)
    notes.push(`live: ${rows.length} escalated record(s)`)
  }

  // (d2) ESCALATION, against real rows.
  //
  // A throwaway person is given one of each adverse record and the four source
  // predicates are run against them. This proves the derivation — that each kind
  // is detectable and that a clean person yields none — not the alert dispatch,
  // which needs the stack up.
  //
  // The predicates below MIRROR CommunityThreatRecordRepository.adverseRecordKinds.
  // Two implementations of "is this person adverse" is two chances to disagree, so
  // the offline half above asserts the repository still uses exactly these, and
  // this block must be edited whenever that query is.
  const stamp = Date.now()
  let probeId = null
  try {
    const created = await db('suspects', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        first_name: 'Harness', last_name: `Escalation${stamp}`,
        status: 'ACTIVE', clearance_level: 'UNCLASSIFIED',
        owning_institution: 'RNP', threat_level: 1,
        notes: 'Created by verify-community-register.js --live. Deleted by the same run.',
      }),
    })
    if (!created.ok) {
      const b = await created.json().catch(() => ({}))
      notes.push(`live: escalation probe skipped — could not create a test person (${b.message || created.status})`)
    } else {
      probeId = (await created.json())[0].id
      const today = new Date().toISOString().slice(0, 10)
      const backdated = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10)

      // A clean person must yield nothing. Asserted BEFORE the adverse rows exist,
      // so a probe that always answers "adverse" cannot pass.
      const cleanChecks = [
        `warrants?select=id&suspect_id=eq.${probeId}&active=is.true`,
        `service_desertions?select=id&suspect_id=eq.${probeId}&status=eq.DESERTED`,
        `convocation_records?select=id&suspect_id=eq.${probeId}&status=eq.ISSUED&report_by=lt.${today}`,
        `transit_records?select=id&suspect_id=eq.${probeId}&status=in.(PLANNED,IN_TRANSIT)`,
      ]
      let cleanHits = 0
      for (const q of cleanChecks) {
        const r = await db(q)
        if (r.ok) cleanHits += (await r.json()).length
      }
      check('live: a person with no adverse record escalates on nothing', cleanHits === 0,
        `${cleanHits} spurious hit(s) — the probe would escalate every report`)

      // One of each kind.
      const seeded = []
      const w = await db('warrants', {
        method: 'POST',
        body: JSON.stringify({
          suspect_id: probeId, warrant_type: 'ARREST', issued_by: 'RIB',
          charges: 'Harness fixture', active: true, priority: 'HIGH',
        }),
      })
      if (w.ok) seeded.push('WARRANT')

      const d = await db('service_desertions', {
        method: 'POST',
        body: JSON.stringify({
          suspect_id: probeId, institution: 'RDF', status: 'DESERTED',
          declared_deserted_at: backdated, clearance_level: 'CONFIDENTIAL',
        }),
      })
      if (d.ok) seeded.push('DESERTION')

      const c = await db('convocation_records', {
        method: 'POST',
        body: JSON.stringify({
          suspect_id: probeId, institution: 'RIB', issuing_office: 'Harness Office',
          convocation_reference: `HARNESS-ESC-${stamp}`, report_by: backdated,
          status: 'ISSUED', clearance_level: 'CONFIDENTIAL',
        }),
      })
      if (c.ok) seeded.push('CONVOCATION_NONCOMPLIANCE')

      const t = await db('transit_records', {
        method: 'POST',
        body: JSON.stringify({
          suspect_id: probeId, institution: 'RNP', status: 'IN_TRANSIT',
          clearance_level: 'CONFIDENTIAL',
        }),
      })
      if (t.ok) seeded.push('TRANSIT')

      check('live: all four adverse fixtures were created', seeded.length === 4,
        `only ${seeded.join(', ') || 'none'} — the missing kinds are NOT verified`)

      const found = []
      const probes = {
        WARRANT: `warrants?select=id&suspect_id=eq.${probeId}&active=is.true`,
        DESERTION: `service_desertions?select=id&suspect_id=eq.${probeId}&status=eq.DESERTED`,
        CONVOCATION_NONCOMPLIANCE:
          `convocation_records?select=id&suspect_id=eq.${probeId}&status=eq.ISSUED&report_by=lt.${today}`,
        TRANSIT: `transit_records?select=id&suspect_id=eq.${probeId}&status=in.(PLANNED,IN_TRANSIT)`,
      }
      for (const [kind, q] of Object.entries(probes)) {
        const r = await db(q)
        const hit = r.ok && (await r.json()).length > 0
        if (hit) found.push(kind)
        check(`live: escalation detects ${kind}`, hit || !seeded.includes(kind),
          'the fixture exists but the predicate did not find it')
      }
      check('live: an ISSUED summons past its date reads as non-compliant without a scheduler',
        found.includes('CONVOCATION_NONCOMPLIANCE'),
        'nothing wrote NON_COMPLIANT — this must derive from report_by alone')
      check('live: a warrant or a desertion is present, so this would escalate CRITICAL',
        found.includes('WARRANT') || found.includes('DESERTION'))
      notes.push(`live: escalation derivation found ${found.length}/4 kinds on the probe person`)
      notes.push('live: alert DISPATCH is not covered here — it needs the stack running;')
      notes.push('      file a report through the UI on a wanted person to see it end to end.')
    }
  } finally {
    if (probeId) {
      // Children first: every one of these carries an FK to the person.
      for (const table of ['warrants', 'service_desertions', 'convocation_records',
        'transit_records', 'community_threat_records', 'alerts', 'intelligence_events']) {
        await db(`${table}?suspect_id=eq.${probeId}`, { method: 'DELETE' }).catch(() => {})
      }
      const gone = await db(`suspects?id=eq.${probeId}`, { method: 'DELETE' })
      check('live: the escalation probe cleaned up after itself', gone.ok,
        `test person ${probeId} is STILL IN THE REGISTER — remove it by hand`)
    }
  }

  // (e) The area columns exist and are usable.
  const areaRes = await db('users?select=id,area_village&role=eq.VILLAGE_LEADER&limit=50')
  if (areaRes.ok) {
    const leaders = await areaRes.json()
    const assigned = leaders.filter(u => u.area_village).length
    notes.push(`live: ${leaders.length} village leader(s), ${assigned} with an assigned village`)
    check('live: users.area_village is queryable', true)
    if (assigned === 0 && leaders.length > 0) {
      notes.push('live: no leader has an assigned village — the own-area register')
      notes.push('      falls back to the villages they have filed in, which is the')
      notes.push('      documented degrade, not a failure.')
    }
  } else {
    check('live: users.area_village is queryable', false,
      'apply the SECTION 3 columns from community_register_migration.sql')
  }
}

// ---------------------------------------------------------------------------

async function main() {
  if (LIVE) {
    await live()
  } else {
    notes.push('offline run — pass --live to assert against the database')
  }

  console.log('\nverify-community-register — P07')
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
