#!/usr/bin/env node
/**
 * verify-village-reports.js — the village-leader channel, end to end.
 *
 *   node web/scripts/verify-village-reports.js
 *
 * Originally a print-only script that showed a village report being found by
 * another institution. P07 turned it into assertions, because its real job is to
 * hold the JSON read path still WHILE the structured register is migrated in
 * beside it: the migration is only safe if the old readers keep working
 * throughout, and "it printed something" does not prove that.
 *
 * Two halves:
 *   DB    — always runs. The legacy corpus, its shape, and its structured twin.
 *   API   — runs only if the stack is up on :3000. Search, 360° profile, and the
 *           community_reports array SuspectDetailModal renders.
 *
 * A skipped API half is reported as skipped, never counted as passing: the whole
 * point of this script is the read path, and a green run that never called it
 * would be the vacuous pass this codebase has been bitten by before.
 */

const { createClient } = require('@supabase/supabase-js')
const { SignJWT } = require('jose')
const crypto = require('crypto')
const { JWT_SECRET, SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const BASE = process.env.IMS_BASE_URL || 'http://localhost:3000'

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

let pass = 0
const failures = []
const notes = []

function check(label, condition, detail) {
  if (condition) pass++
  else failures.push(detail ? `${label} — ${detail}` : label)
}

/** A community report, as distinct from any other OFFICER_REPORT event. */
function parseReport(event) {
  if (!event.notes) return null
  try {
    const p = JSON.parse(event.notes)
    return p && p.person_profile && p.insecurity_type ? p : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 1. The legacy corpus — the JSON that must not be disturbed
// ---------------------------------------------------------------------------

async function corpus() {
  const { data: events, error } = await db
    .from('intelligence_events')
    .select('id, suspect_id, officer_id, notes, source_tag, event_timestamp')
    .eq('source_tag', 'OFFICER_REPORT')
    .limit(2000)

  if (error) {
    check('legacy events are readable', false, error.message)
    return { reports: [] }
  }
  check('legacy events are readable', true)

  const reports = events.filter(e => parseReport(e))
  notes.push(`${events.length} OFFICER_REPORT event(s), ${reports.length} community report(s)`)

  check('the community report corpus is not empty', reports.length > 0,
    'every downstream assertion here would pass vacuously against an empty corpus')

  check('every community report names a person',
    reports.every(e => e.suspect_id),
    `${reports.filter(e => !e.suspect_id).length} report(s) resolve to nobody`)
  check('every community report names its reporter',
    reports.every(e => e.officer_id))
  check('every community report still carries person_profile in its notes',
    reports.every(e => parseReport(e).person_profile),
    'this is the read path SuspectDetailModal uses — the migration must not remove it')
  check('every community report still carries insecurity_type and description',
    reports.every(e => {
      const p = parseReport(e)
      return p.insecurity_type && p.description
    }))
  check('the masked NID convention survives',
    reports.every(e => {
      const id = parseReport(e).person_profile.national_id_or_passport
      return !id || !/^\d{10,}$/.test(String(id))
    }),
    'a plaintext National ID in the notes would be a disclosure, not a display value')

  return { reports }
}

// ---------------------------------------------------------------------------
// 2. The structured register — the migration's other half
// ---------------------------------------------------------------------------

async function structured(reports) {
  const { data: records, error } = await db
    .from('community_threat_records')
    .select('id, intelligence_event_id, suspect_id, reporter_id, village, signal_source')
    .limit(5000)

  if (error) {
    notes.push(`community_threat_records not reachable (${error.message})`)
    notes.push('  → apply database/community_register_migration.sql, then run')
    notes.push('    node web/scripts/backfill-community-reports.js --apply')
    notes.push('  The legacy read path above is the one that must keep working')
    notes.push('  mid-migration, and it does. The structured half is NOT verified.')
    return
  }

  const linked = records.map(r => r.intelligence_event_id).filter(Boolean)
  const withSubject = reports.filter(e => e.suspect_id)
  const missing = withSubject.filter(e => !linked.includes(e.id))

  notes.push(`${records.length} structured record(s), ${linked.length} linked to a legacy event`)

  check('every legacy community report has a structured record', missing.length === 0,
    `${missing.length} unmigrated — run backfill-community-reports.js --apply`)
  check('no legacy report was migrated twice',
    new Set(linked).size === linked.length)
  check('every structured record carries the P13 provenance label',
    records.every(r => r.signal_source === 'COMMUNITY_REPORT'))
  check('every structured record names both a subject and a reporter',
    records.every(r => r.suspect_id && r.reporter_id))
}

// ---------------------------------------------------------------------------
// 3. The API read path, as another institution sees it
// ---------------------------------------------------------------------------

async function api() {
  const { data: u } = await db.from('users').select('*').eq('badge_number', 'RIB-INV-001').single()
  if (!u) {
    notes.push('API half skipped: RIB-INV-001 not in the users table')
    return
  }

  const secret = new TextEncoder().encode(JWT_SECRET)
  const token = await new SignJWT({
    user_id: u.id, badge_number: u.badge_number, full_name: u.full_name,
    institution: u.institution, role: u.role, clearance: u.clearance_level,
    session_id: crypto.randomUUID(), type: 'access', has_accepted_policies: true,
  }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600).sign(secret)

  const H = { Authorization: `Bearer ${token}` }

  const up = await fetch(`${BASE}/api/v1/search?q=Anastase%20Munyakazi`, { headers: H })
    .catch(() => null)
  if (!up || !up.ok) {
    notes.push(`API half skipped: ${BASE} did not answer`)
    notes.push('  Start the stack (backend/run-backend.sh and npm run dev) to verify')
    notes.push('  the 360° read path. The DB assertions above still ran.')
    return
  }

  const byName = await up.json()
  check('name search finds a village-reported person',
    (byName.suspects ?? []).length > 0,
    'a person a village leader reported must be findable by another institution')
  if (!byName.suspects?.length) return

  const nids = require('./seed-village-nids.json')
  const seeded = nids.find(n => n.name === 'Anastase Munyakazi')
  if (seeded) {
    const r = await fetch(`${BASE}/api/v1/search?q=${encodeURIComponent(seeded.nid)}`, { headers: H })
    const j = await r.json()
    check('NID search finds the same person', (j.suspects ?? []).length > 0)
    check('NID search and name search agree on who it is',
      j.suspects?.[0]?.id === byName.suspects[0].id,
      'two identifiers for one person must not resolve to two files')
  }

  const id = byName.suspects[0].id
  const detail = await (await fetch(`${BASE}/api/v1/suspects/${id}`, { headers: H })).json()

  check('the 360° profile carries the community reports',
    Array.isArray(detail.community_reports) && detail.community_reports.length > 0,
    'this array is what SuspectDetailModal renders — it is the migration\'s tripwire')

  const cr = detail.community_reports?.[0]
  if (cr) {
    check('the report carries its insecurity type', !!cr.insecurity_type)
    check('the report carries the full civil profile', !!cr.person_profile)
    const filled = Object.values(cr.person_profile || {}).filter(Boolean).length
    check('the civil profile is substantially filled', filled >= 10, `${filled} fields`)
    notes.push(`360° profile: ${detail.full_name} [${detail.ims_reference}], `
      + `${detail.community_reports.length} report(s), ${filled} profile field(s)`)
    check('the report does not expose a plaintext National ID',
      !cr.person_profile?.national_id_or_passport
      || !/^\d{10,}$/.test(String(cr.person_profile.national_id_or_passport)))
  }

  // The screening channel must stay non-enumerable, whatever else P07 added.
  const partial = await fetch(`${BASE}/api/v1/patrol/screen`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'Anas' }),
  })
  check('screening refuses a partial name', partial.status === 400,
    `got ${partial.status} — a prefix match here enumerates the register a letter at a time`)
}

// ---------------------------------------------------------------------------

async function main() {
  const { reports } = await corpus()
  await structured(reports)
  await api()

  console.log('\nverify-village-reports — the village-leader channel')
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
