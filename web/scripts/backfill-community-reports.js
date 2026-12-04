#!/usr/bin/env node
/**
 * backfill-community-reports.js — P07, mandate 2f.
 *
 *   node web/scripts/backfill-community-reports.js            dry run (default)
 *   node web/scripts/backfill-community-reports.js --apply    write
 *
 * Migrates every village-leader community report from the JSON blob in
 * `intelligence_events.notes` into the structured `community_threat_records`
 * table, WITHOUT touching the events. The JSON stays exactly where it is:
 * SuspectDetailModal, the 360° profile and the community-report feed still read
 * it, and P07 migrates the writers and the readers in separate steps rather than
 * betting they can be swapped in one.
 *
 * DRY RUN IS THE DEFAULT. Nothing is written without --apply.
 *
 * IDEMPOTENT. A record is keyed to its source event by a unique partial index on
 * `intelligence_event_id`, so a second run inserts nothing. That guard is in the
 * database, not in this script — a re-run racing the live dual-write must not be
 * able to double-count the register either.
 */

const { createClient } = require('@supabase/supabase-js')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const APPLY = process.argv.includes('--apply')

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

// ---------------------------------------------------------------------------
// Location
//
// The legacy payload has no province/district/sector/cell/village fields — it
// has `location_description` ("Amahoro Village, Mumena Cell, Nyamirambo Sector")
// and a flat `residential_address` that carries the same chain plus the district
// and the city. Both are written by the same form, so both are parseable by the
// same rule: a comma-separated list of "<name> <Level>" tokens.
//
// This matters more than a display nicety. The own-area register scopes on
// `village`, so a report that lands with a null village belongs to no leader's
// area and disappears from the one view built for the person who filed it.
// ---------------------------------------------------------------------------

const LEVEL_WORDS = {
  village: 'village',
  cell: 'cell',
  sector: 'sector',
  district: 'district',
  province: 'province',
  city: 'province',   // "Kigali City" occupies the province slot in this schema
}

function parseLocationChain(...sources) {
  const out = { province: null, district: null, sector: null, cell: null, village: null }
  for (const source of sources) {
    if (!source || typeof source !== 'string') continue
    for (const token of source.split(',')) {
      const m = token.trim().match(/^(.+?)\s+(Village|Cell|Sector|District|Province|City)$/i)
      if (!m) continue
      const level = LEVEL_WORDS[m[2].toLowerCase()]
      // First source wins. location_description is the incident location and is
      // passed first; the residential address only fills what it left null.
      if (level && !out[level]) out[level] = m[1].trim()
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Reading the legacy corpus
// ---------------------------------------------------------------------------

/**
 * A community report, as distinct from every other OFFICER_REPORT event.
 *
 * `source_tag = OFFICER_REPORT` alone is too wide — field reports and other
 * officer-filed events share it. The discriminator is the JSON shape: a parsed
 * `person_profile` plus an `insecurity_type`, which only the village-leader
 * intake writes.
 */
function asCommunityReport(event) {
  if (!event.notes) return null
  let parsed
  try {
    parsed = JSON.parse(event.notes)
  } catch {
    return null   // free-text notes from a sighting, not a report
  }
  if (!parsed || typeof parsed !== 'object') return null
  if (!parsed.person_profile || !parsed.insecurity_type) return null
  return parsed
}

async function fetchAll(table, select, apply) {
  const rows = []
  const PAGE = 500
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select(select).range(from, from + PAGE - 1)
    if (apply) q = apply(q)
    const { data, error } = await q
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

// ---------------------------------------------------------------------------

async function main() {
  console.log('backfill-community-reports — P07')
  console.log('='.repeat(60))
  console.log(APPLY ? 'MODE: APPLY — rows will be written' : 'MODE: dry run — nothing will be written')
  console.log('')

  // Fail loudly and early rather than reporting "0 migrated" as if it were a
  // clean result. A missing table means the migration was not applied.
  const probe = await db.from('community_threat_records').select('id').limit(1)
  if (probe.error) {
    console.error('community_threat_records is not reachable:', probe.error.message)
    console.error('Apply database/community_register_migration.sql in the Supabase SQL editor first.')
    process.exit(1)
  }

  const events = await fetchAll(
    'intelligence_events',
    'id, suspect_id, officer_id, institution, notes, location_lat, location_lng, location_description, event_timestamp, created_at',
    q => q.eq('source_tag', 'OFFICER_REPORT'))

  const existing = await fetchAll('community_threat_records', 'id, intelligence_event_id')
  const migrated = new Set(existing.map(r => r.intelligence_event_id).filter(Boolean))

  const candidates = []
  const skipped = { notAReport: 0, noSubject: 0, alreadyMigrated: 0 }

  for (const event of events) {
    const parsed = asCommunityReport(event)
    if (!parsed) { skipped.notAReport++; continue }

    // A record about nobody is not a record. `suspect_id` is NOT NULL on the
    // table for that reason, and an unresolvable legacy event stays an event.
    if (!event.suspect_id) { skipped.noSubject++; continue }

    if (migrated.has(event.id)) { skipped.alreadyMigrated++; continue }

    const profile = parsed.person_profile || {}
    const loc = parseLocationChain(event.location_description, profile.residential_address)
    const reportedAt = event.event_timestamp || event.created_at || new Date().toISOString()

    candidates.push({
      suspect_id: event.suspect_id,
      intelligence_event_id: event.id,
      reporter_id: event.officer_id,
      institution: event.institution || 'VILLAGE_LEADER',
      insecurity_type: String(parsed.insecurity_type).slice(0, 100),
      description: parsed.description || '(no description recorded)',
      person_name: parsed.person_name || profile.full_name || null,
      // Already masked in the legacy payload — the plaintext was never stored.
      masked_national_id: profile.national_id_or_passport || null,
      person_profile: profile,
      file_urls: Array.isArray(parsed.file_urls) ? parsed.file_urls : [],
      province: loc.province,
      district: loc.district,
      sector: loc.sector,
      cell: loc.cell,
      village: loc.village,
      location_lat: event.location_lat,
      location_lng: event.location_lng,
      location_description: event.location_description,
      matched_existing_record: parsed.matched_existing_record === true,
      // The legacy payload predates PersonResolutionService, so how the person
      // was matched was never recorded. BACKFILL is honest; NATIONAL_ID would be
      // a guess presented as provenance.
      resolution_method: parsed.resolution_method || 'BACKFILL',
      identity_fields_filled: parsed.identity_fields_filled || [],
      profile_fields_written: parsed.profile_fields_written || [],
      // Escalation is deliberately NOT recomputed here. A backfill that fired
      // alerts would page RNP and RIB about forty historical reports at once,
      // and a flag set from today's register state would misdate what was known
      // when the report was filed.
      escalated: false,
      escalation_reasons: [],
      status: 'REPORTED',
      clearance_level: 'UNCLASSIFIED',
      signal_source: 'COMMUNITY_REPORT',
      reported_at: reportedAt,
      created_at: event.created_at || reportedAt,
    })
  }

  console.log(`OFFICER_REPORT events scanned : ${events.length}`)
  console.log(`  not a community report      : ${skipped.notAReport}`)
  console.log(`  no resolved subject         : ${skipped.noSubject}`)
  console.log(`  already migrated            : ${skipped.alreadyMigrated}`)
  console.log(`  to migrate                  : ${candidates.length}`)
  console.log('')

  const located = candidates.filter(c => c.village).length
  console.log(`village parsed from the address : ${located} / ${candidates.length}`)
  if (candidates.length && located < candidates.length) {
    console.log('  (reports without a village are national-register records but do not')
    console.log('   appear in any leader\'s own-area view — see parseLocationChain)')
  }

  if (candidates.length) {
    const sample = candidates[0]
    console.log('')
    console.log('sample row:')
    console.log(`  ${sample.person_name} — ${sample.insecurity_type}`)
    console.log(`  village=${sample.village} cell=${sample.cell} sector=${sample.sector} district=${sample.district}`)
    console.log(`  reported_at=${sample.reported_at}`)
  }

  if (!APPLY) {
    console.log('')
    console.log('Dry run complete. Re-run with --apply to write.')
    return
  }

  if (!candidates.length) {
    console.log('')
    console.log('Nothing to migrate.')
    await report()
    return
  }

  // Chunked, and one chunk's failure does not hide the rest: a partial migration
  // that says so is recoverable, a silent one is not.
  let written = 0
  const failures = []
  const CHUNK = 50
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK)
    const { error } = await db.from('community_threat_records').insert(chunk)
    if (error) {
      failures.push(`rows ${i}-${i + chunk.length - 1}: ${error.message}`)
    } else {
      written += chunk.length
    }
  }

  console.log('')
  console.log(`written: ${written} / ${candidates.length}`)
  failures.forEach(f => console.log(`  FAILED ${f}`))

  await report()
  if (failures.length) process.exit(1)
}

/**
 * The count that matters: every legacy report now has exactly one structured
 * record. Reported as a comparison rather than a total, because "40 rows exist"
 * is true of a migration that wrote the same report forty times.
 */
async function report() {
  const events = await fetchAll('intelligence_events', 'id, suspect_id, notes',
    q => q.eq('source_tag', 'OFFICER_REPORT'))
  const legacy = events.filter(e => asCommunityReport(e) && e.suspect_id)

  const records = await fetchAll('community_threat_records', 'id, intelligence_event_id')
  const linked = new Set(records.map(r => r.intelligence_event_id).filter(Boolean))
  const unmigrated = legacy.filter(e => !linked.has(e.id))

  console.log('')
  console.log('coverage')
  console.log('-'.repeat(60))
  console.log(`legacy community reports  : ${legacy.length}`)
  console.log(`structured records        : ${records.length}`)
  console.log(`linked to a legacy event  : ${linked.size}`)
  console.log(`still unmigrated          : ${unmigrated.length}`)
  console.log(unmigrated.length === 0
    ? 'OK — every legacy community report has a structured record.'
    : 'INCOMPLETE — re-run, or investigate the failures above.')
}

main().catch(e => { console.error(e); process.exit(1) })
