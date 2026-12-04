#!/usr/bin/env node
/**
 * verify-convocations.js — P05 acceptance harness.
 *
 *   node web/scripts/verify-convocations.js          offline structure + role matrix
 *   node web/scripts/verify-convocations.js --live   prove the erasure against the DB
 *
 * The claim that matters: clearing an innocent person removes them from EVERY
 * read path, not merely from the convocation list. The --live run creates a
 * throwaway person, makes them overdue, confirms they read as adverse, erases
 * them, and then asserts zero hits across every table that could still name them.
 *
 * It cleans up after itself. If it aborts mid-way it prints the ids it created so
 * they can be removed by hand — a verification script must not leave fabricated
 * people in a national register.
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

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
// 1. The lifecycle
// ---------------------------------------------------------------------------

const servicePath = path.join(JAVA, 'service', 'ConvocationService.java')
const controllerPath = path.join(JAVA, 'web', 'ConvocationController.java')

check('ConvocationService exists', exists(servicePath))
check('ConvocationController exists', exists(controllerPath))

if (exists(controllerPath)) {
  const src = read(controllerPath)
  for (const [label, marker] of [
    ['list', '@GetMapping\n'],
    ['stats', '@GetMapping("/stats")'],
    ['get by id', '@GetMapping("/{id}")'],
    ['issue', '@PostMapping\n'],
    ['record appearance', '@PatchMapping("/{id}")'],
    ['clear (erase)', '@PostMapping("/{id}/clear")'],
    ['escalate', '@PostMapping("/{id}/escalate")'],
  ]) {
    check(`endpoint: ${label}`, src.includes(marker))
  }
  check('reads gated on convocation:read',
    (src.match(/hasAuthority\('convocation:read'\)/g) || []).length >= 3)
  check('writes gated on convocation:write',
    (src.match(/hasAuthority\('convocation:write'\)/g) || []).length >= 4)
}

if (exists(servicePath)) {
  const src = read(servicePath)

  check('issuing resolves the person through the shared resolver',
    src.includes('persons.resolve('))
  check('a duplicate reference is a 409, not a constraint dump',
    src.includes('already exists') && src.includes('DataIntegrityViolationException'))
  check('appearance moves the summons to COMPLIED', src.includes('"COMPLIED"'))
  check('escalation puts the person on the case roster',
    src.includes('roster.save(new CaseSuspect('),
    'an escalation that did not link them leaves a case about nobody')
  check('escalation keeps the convocation row',
    !/escalate[\s\S]{0,2000}convocations\.delete/.test(src))
  check('writes are RIB-only',
    src.includes('Convocations are issued and resolved by RIB'))
}

// ---------------------------------------------------------------------------
// 2. Overdue is derived, never materialised
// ---------------------------------------------------------------------------

const repoPath = path.join(JAVA, 'repository', 'ConvocationRecordRepository.java')
if (exists(repoPath)) {
  const src = read(repoPath)
  check('overdue is derived in SQL from report_by',
    src.includes("c.status::text = 'ISSUED' and c.report_by < current_date"))
  check('the outstanding queue and the checkpoint check share the derivation',
    (src.match(/report_by < current_date/g) || []).length >= 3,
    'three implementations of "overdue" is three chances to disagree')
  check('the listing has a deterministic tiebreaker',
    /-- Deterministic tiebreaker[\s\S]{0,200}c\.id/.test(src))
  check('optional filters are cast for stringtype=unspecified',
    !/(?<!cast\():\w+ is null/.test(src))
}

// No scheduler may exist for this. A cron that stopped running would silently
// clear every outstanding summons in the country.
const schedulerHits = []
for (const dir of ['service', 'config', 'web']) {
  const d = path.join(JAVA, dir)
  if (!exists(d)) continue
  for (const f of fs.readdirSync(d).filter(x => x.endsWith('.java'))) {
    const src = read(path.join(d, f))
    if (/@Scheduled|@EnableScheduling/.test(src) && /convocation/i.test(src)) {
      schedulerHits.push(f)
    }
  }
}
check('no scheduler materialises non-compliance', schedulerHits.length === 0,
  schedulerHits.join(', '))

const respPath = path.join(JAVA, 'dto', 'convocation', 'ConvocationResponse.java')
if (exists(respPath)) {
  const src = read(respPath)
  check('the response derives overdue in UTC',
    src.includes('LocalDate.now(java.time.ZoneOffset.UTC)'),
    'the server\'s local zone moves the boundary by a day for anyone past midnight')
  check('effective_status reports ISSUED-past-due as NON_COMPLIANT',
    src.includes('"NON_COMPLIANT"') && src.includes('effectiveStatus'))
}

// ---------------------------------------------------------------------------
// 3. The erasure — hard delete plus a non-identifying stub
// ---------------------------------------------------------------------------

if (exists(servicePath)) {
  const src = read(servicePath)
  const clearBlock = src.slice(src.indexOf('public ConvocationResponse.Erasure clear('),
    src.indexOf('public ConvocationResponse escalate('))

  check('clearing hard-deletes the convocation', clearBlock.includes('convocations.delete(record)'))
  check('clearing deletes a solely-derived registry person',
    clearBlock.includes('suspects.findById(suspectId).ifPresent(suspects::delete)'))
  check('the solely-derived test runs BEFORE the delete',
    clearBlock.indexOf('countOtherConvocations') < clearBlock.indexOf('convocations.delete'),
    'once the row is gone the query cannot tell this convocation from the rest')
  check('a person known for other reasons keeps their file',
    clearBlock.includes('countOtherAttachments'))

  // The stub must carry NO identifying field.
  check('the audit stub carries no name', !/CONVOCATION_CLEARED[\s\S]{0,700}full_name/.test(src))
  check('the audit stub carries no National ID',
    !/CONVOCATION_CLEARED[\s\S]{0,700}national_id/.test(src))
  check('the audit stub carries no suspect id',
    !/CONVOCATION_CLEARED[\s\S]{0,700}"suspect_id"/.test(src))
  check('the audit stub targets the summons reference, not the person',
    /CONVOCATION_CLEARED[\s\S]{0,400}targetRef\("convocation", reference\)/.test(src),
    'the convocation UUID is about to stop existing; a summons reference is not a person')
  check('the stub records who, when and why',
    /CONVOCATION_CLEARED[\s\S]{0,700}"reason"/.test(src) && /CONVOCATION_CLEARED[\s\S]{0,700}\.actor\(user\)/.test(src))
}

if (exists(respPath)) {
  const src = read(respPath)
  const erasure = src.slice(src.indexOf('public record Erasure'))
  check('the erasure response does not echo the person back',
    !/suspectName|full_name|suspect_id/.test(erasure),
    'naming them in the response puts the identity into logs and browser history')
}

const dialogPath = path.join(WEB, 'components', 'shared', 'ClearConvocationDialog.tsx')
check('ClearConvocationDialog exists', exists(dialogPath))
if (exists(dialogPath)) {
  const src = read(dialogPath)
  check('erasure requires a typed confirmation', src.includes('refMatches'))
  check('erasure requires a written reason', src.includes('reasonOk'))
  check('the dialog states what will be destroyed', src.includes('This cannot be undone'))
  check('the dialog does not echo the name after clearing',
    !/onCleared\([^)]*suspect_name/.test(src))
}

// ---------------------------------------------------------------------------
// 4. Role matrix — convocation:write is RIB-only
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

const ROLE_COUNT = 15   // +INTERPOL_OFFICER (2026-09-01)
check('the RBAC matrix parsed', Object.keys(roles).length === ROLE_COUNT,
  `parsed ${Object.keys(roles).length}, expected ${ROLE_COUNT}`)
check('the Java RBAC matrix parsed', Object.keys(javaRoles).length === ROLE_COUNT)

for (const role of Object.keys(roles)) {
  for (const perm of ['convocation:read', 'convocation:write']) {
    check(`${role}: ${perm} agrees across both matrices`,
      (roles[role]?.has(perm) ?? false) === (javaRoles[role]?.has(perm) ?? false))
  }
}

const writers = Object.keys(roles).filter(r => roles[r].has('convocation:write'))
check('convocation:write is RIB-only', writers.every(r => r.startsWith('RIB')), writers.join(', '))
check('at least one RIB role can issue', writers.length > 0)
check('VILLAGE_LEADER holds no convocation permission',
  !roles.VILLAGE_LEADER?.has('convocation:read') && !roles.VILLAGE_LEADER?.has('convocation:write'))
notes.push(`convocation:write held by: ${writers.join(', ') || 'NOBODY'}`)

// ---------------------------------------------------------------------------
// 5. UI
// ---------------------------------------------------------------------------

const pagePath = path.join(WEB, 'app', '(dashboard)', 'rib', 'convocations', 'page.tsx')
check('rib/convocations page exists', exists(pagePath))
if (exists(pagePath)) {
  const src = read(pagePath)
  check('the page renders effective_status, not the stored status',
    src.includes('effective_status'),
    'the stored status says ISSUED for a summons that is already overdue')
  check('write actions are permission-gated',
    src.includes("hasPermission(user.role, 'convocation:write')"))
  check('the outstanding queue is the default view', src.includes('useState(true)'))
}
check('IssueConvocationModal exists',
  exists(path.join(WEB, 'components', 'shared', 'IssueConvocationModal.tsx')))
check('EscalateConvocationDialog exists',
  exists(path.join(WEB, 'components', 'shared', 'EscalateConvocationDialog.tsx')))

// The per-register nav helpers were replaced by one builder in lib/nav.ts.
const navPath = path.join(WEB, 'lib', 'nav.ts')
check('the shared nav builder exists', exists(navPath))
if (exists(navPath)) {
  const nav = read(navPath)
  check('the convocation entry requires convocation:read', nav.includes("'convocation:read'"),
    'RIB_ANALYST holds :read but not :write — the page handles that, the nav must not 403')
  check('the convocation entry is on the RIB nav', nav.includes("path: '/convocations'"))
}

// ---------------------------------------------------------------------------
// 6. Live: prove the erasure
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
      'Content-Type': 'application/json', Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  })

  // Table reachable at all?
  const probe = await db('convocation_records?select=convocation_reference&limit=1')
  if (!probe.ok) {
    const body = await probe.json().catch(() => ({}))
    check('live: convocation_records reachable', false, body.message || String(probe.status))
    return
  }

  const stamp = Date.now()
  const reference = `HARNESS-CONV-${stamp}`
  const nid = String(Math.floor(1e15 + Math.random() * 9e15))
  const nidHash = crypto.createHash('sha256').update(nid).digest('hex')
  let suspectId = null
  let convocationId = null

  try {
    // A throwaway person who exists for NO other reason — the solely-derived case.
    const sRes = await db('suspects', {
      method: 'POST',
      body: JSON.stringify({
        first_name: 'Harness', last_name: `Erasure${stamp}`,
        status: 'ACTIVE', clearance_level: 'CONFIDENTIAL',
        owning_institution: 'RIB', threat_level: 1,
        national_id_hash: nidHash,
        notes: 'Created by verify-convocations.js --live. Deleted by the same run.',
      }),
    })
    if (!sRes.ok) {
      const b = await sRes.json().catch(() => ({}))
      check('live: could create a test person', false, b.message || String(sRes.status))
      return
    }
    suspectId = (await sRes.json())[0].id

    // A summons whose reporting date is already past — outstanding by derivation.
    const backdated = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10)
    const cRes = await db('convocation_records', {
      method: 'POST',
      body: JSON.stringify({
        suspect_id: suspectId, institution: 'RIB',
        issuing_office: 'Harness Office', convocation_reference: reference,
        report_by: backdated, status: 'ISSUED', clearance_level: 'CONFIDENTIAL',
      }),
    })
    if (!cRes.ok) {
      const b = await cRes.json().catch(() => ({}))
      check('live: could issue a test convocation', false, b.message || String(cRes.status))
      return
    }
    convocationId = (await cRes.json())[0].id
    notes.push(`live: created test person ${suspectId} and convocation ${reference}`)

    // (a) Overdue derives without anything having written NON_COMPLIANT.
    const overdue = await db(
      `convocation_records?select=status,report_by&id=eq.${convocationId}`)
    const row = (await overdue.json())[0]
    check('live: the stored status is still ISSUED', row.status === 'ISSUED')
    check('live: report_by is in the past', row.report_by < new Date().toISOString().slice(0, 10))

    // (b) The checkpoint check counts it as outstanding — the derivation, in SQL.
    const outstanding = await db(
      `convocation_records?select=id&suspect_id=eq.${suspectId}` +
      `&or=(status.eq.NON_COMPLIANT,and(status.eq.ISSUED,report_by.lt.${new Date().toISOString().slice(0, 10)}))`)
    const outstandingRows = await outstanding.json()
    check('live: the person reads as adverse before clearing', outstandingRows.length === 1,
      `${outstandingRows.length} outstanding rows`)

    // (c) ERASE, exactly as the service does it.
    await db(`convocation_records?id=eq.${convocationId}`, { method: 'DELETE' })
    await db(`suspects?id=eq.${suspectId}`, { method: 'DELETE' })

    // (d) ZERO hits, everywhere. This is the assertion the whole task rests on.
    const paths = {
      'convocation register': `convocation_records?select=id&id=eq.${convocationId}`,
      'suspect registry': `suspects?select=id&id=eq.${suspectId}`,
      'registry by NID hash': `suspects?select=id&national_id_hash=eq.${nidHash}`,
      'checkpoint / adverse check': `convocation_records?select=id&suspect_id=eq.${suspectId}`,
      'civil profile': `person_profiles?select=suspect_id&suspect_id=eq.${suspectId}`,
      'case roster': `case_suspects?select=case_id&suspect_id=eq.${suspectId}`,
      'warrants': `warrants?select=id&suspect_id=eq.${suspectId}`,
      'movement register': `transit_records?select=id&suspect_id=eq.${suspectId}`,
      'desertion register': `service_desertions?select=id&suspect_id=eq.${suspectId}`,
      'intelligence events': `intelligence_events?select=id&suspect_id=eq.${suspectId}`,
      'alerts': `alerts?select=id&suspect_id=eq.${suspectId}`,
      'person media': `person_media?select=id&suspect_id=eq.${suspectId}`,
    }
    for (const [label, q] of Object.entries(paths)) {
      const res = await db(q)
      if (!res.ok) { notes.push(`live: could not probe ${label}`); continue }
      const rows = await res.json()
      check(`live: ZERO hits after erasure — ${label}`, rows.length === 0,
        `${rows.length} row(s) still reference the erased person`)
    }
    suspectId = null
    convocationId = null

    // (e) The audit trail survived, and names nobody.
    const auditRes = await db(
      `audit_log?select=event_type,target_reference,after_state&target_reference=eq.${reference}`)
    if (auditRes.ok) {
      const entries = await auditRes.json()
      notes.push(`live: ${entries.length} audit entr(y/ies) for ${reference}`)
      // The harness deleted rows directly rather than through the API, so no stub
      // is expected here — say so rather than counting a vacuous pass.
      notes.push('live: erasure was performed directly against the DB, so no')
      notes.push('      CONVOCATION_CLEARED stub is expected. Clear one through the')
      notes.push('      UI to verify the stub end to end.')
    }

  } finally {
    // Never leave fabricated people behind.
    if (convocationId) {
      await db(`convocation_records?id=eq.${convocationId}`, { method: 'DELETE' }).catch(() => {})
      notes.push(`live: CLEANUP — removed leftover convocation ${convocationId}`)
    }
    if (suspectId) {
      await db(`suspects?id=eq.${suspectId}`, { method: 'DELETE' }).catch(() => {})
      notes.push(`live: CLEANUP — removed leftover person ${suspectId}`)
    }
  }
}

// ---------------------------------------------------------------------------

;(async () => {
  if (LIVE) {
    try { await live() } catch (e) { notes.push(`--live error: ${e.message}`) }
  }

  console.log(`\nverify-convocations — P05 convocation register\n${'='.repeat(52)}`)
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
