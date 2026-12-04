/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Person data-quality audit (spec §1, §2, §3, §22).
 *
 *   node scripts/audit-persons.js            summary
 *   node scripts/audit-persons.js --detail   per-person missing-field report
 *   node scripts/audit-persons.js --json     machine-readable output
 *
 * READ-ONLY. This never writes. It answers three questions:
 *
 *   1. Which individuals exist anywhere in the dataset — not just the suspect
 *      registry, but people named inside investigation reports and community
 *      field reports too.
 *   2. For each, which fields of the official person structure are populated,
 *      and where each populated value came from.
 *   3. Which of those people are duplicates of one another.
 *
 * Run it before enrichment to see the gap, and after to confirm it closed.
 */

const {
  db, GROUPS, IDENTITY_REGISTRY, REQUIRED_FIELDS, assessProfile, isBlank,
} = require('./lib/person-data')

const DETAIL = process.argv.includes('--detail')
const JSON_OUT = process.argv.includes('--json')

function log(...a) { if (!JSON_OUT) console.log(...a) }
function section(t) { log(`\n${t}\n${'='.repeat(t.length)}`) }

/** Normalised name key — mirrors lib/intel/identity.ts nameKey(). */
const PLACEHOLDER = new Set([
  'UNKNOWN', 'UNIDENTIFIED', 'UNNAMED', 'ANONYMOUS', 'IDENTIFICATION',
  'UNDISCLOSED', 'WITHHELD', 'PENDING', 'NONE', 'NIL', 'TBD', 'TBC', 'DOE',
])
const NOISE = new Set(['MR', 'MRS', 'MS', 'DR', 'PROF', 'HON', 'SGT', 'INSP', 'CPL',
  'CAPT', 'COL', 'MAJ', 'LT', 'GEN', 'OFFICER', 'THE', 'AND', 'OF'])

function nameKey(raw) {
  if (!raw) return null
  const tokens = String(raw)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/).filter(t => t.length > 1 && !NOISE.has(t))
  if (!tokens.length) return null
  if (tokens.some(t => PLACEHOLDER.has(t))) return null
  return tokens.sort().join(' ')
}

async function main() {
  const supabase = db()

  // ── 1. Suspect registry ─────────────────────────────────────────────────
  section('1. Person sources')
  const { data: suspects, error: sErr } = await supabase
    .from('suspects')
    .select('id, full_name, first_name, last_name, date_of_birth, gender, nationality, national_id_hash, passport_number, owning_institution, clearance_level, status, ims_reference, created_at')
    .limit(10000)
  if (sErr) throw new Error(`suspects: ${sErr.message}`)
  log(`  suspects registry ........... ${suspects.length} records`)

  // ── 2. Extended profiles (may not exist yet) ────────────────────────────
  let profiles = []
  let profilesTableExists = true
  {
    const { data, error } = await supabase.from('person_profiles').select('*').limit(10000)
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') profilesTableExists = false
      else throw new Error(`person_profiles: ${error.message}`)
    } else profiles = data ?? []
  }
  log(`  person_profiles ............. ${profilesTableExists ? `${profiles.length} records` : 'TABLE NOT PRESENT'}`)

  // ── 3. People named inside investigation reports ────────────────────────
  const { data: reports, error: rErr } = await supabase
    .from('investigation_reports')
    .select('id, case_id, report_data, cases(case_reference, lead_institution)')
    .limit(5000)
  if (rErr) throw new Error(`investigation_reports: ${rErr.message}`)

  const reportPersons = []
  for (const r of reports ?? []) {
    const rd = r.report_data ?? {}
    const c = Array.isArray(r.cases) ? r.cases[0] : r.cases
    for (const [role, list] of [['VICTIM', rd.victims], ['SUSPECT', rd.suspects], ['WITNESS', rd.witnesses]]) {
      for (const entry of Array.isArray(list) ? list : []) {
        if (!entry || !String(entry.full_name || '').trim()) continue
        reportPersons.push({
          name: entry.full_name, role, entry,
          institution: c?.lead_institution ?? null,
          reference: c?.case_reference ?? null,
        })
      }
    }
    for (const inv of Array.isArray(rd.investigators) ? rd.investigators : []) {
      if (inv && String(inv.name || '').trim()) {
        reportPersons.push({
          name: inv.name, role: 'INVESTIGATOR', entry: inv,
          institution: c?.lead_institution ?? null, reference: c?.case_reference ?? null,
        })
      }
    }
  }
  log(`  persons inside reports ...... ${reportPersons.length} appearances`)

  // ── 4. People inside community/field reports ────────────────────────────
  const { data: events } = await supabase
    .from('intelligence_events')
    .select('id, suspect_id, institution, notes')
    .not('notes', 'is', null)
    .limit(10000)

  const eventPersons = []
  for (const e of events ?? []) {
    let parsed
    try { parsed = JSON.parse(e.notes) } catch { continue }
    const pp = parsed.person_profile
    if (!pp || !String(pp.full_name || parsed.person_name || '').trim()) continue
    eventPersons.push({
      name: pp.full_name || parsed.person_name,
      suspect_id: e.suspect_id, institution: e.institution, profile: pp,
    })
  }
  log(`  persons in field reports .... ${eventPersons.length} profiles`)

  // ── 5. Officers ─────────────────────────────────────────────────────────
  const { data: users } = await supabase
    .from('users').select('id, full_name, badge_number, role, institution').limit(5000)
  log(`  officer accounts ............ ${(users ?? []).length} records`)

  // ── Institution coverage (spec §9) ──────────────────────────────────────
  section('2. Coverage by institution')
  const byInstitution = new Map()
  for (const s of suspects) {
    const k = s.owning_institution || 'UNRECORDED'
    byInstitution.set(k, (byInstitution.get(k) ?? 0) + 1)
  }
  for (const [inst, n] of [...byInstitution].sort((a, b) => b[1] - a[1])) {
    log(`  ${inst.padEnd(18)} ${String(n).padStart(5)} registry records`)
  }

  // ── Completeness assessment ─────────────────────────────────────────────
  section('3. Profile completeness against the official structure')
  const profileById = new Map(profiles.map(p => [p.suspect_id, p]))

  const assessments = suspects.map(s => ({
    person: s,
    assessment: assessProfile(s, profileById.get(s.id) ?? null),
  }))

  const totalFields = IDENTITY_REGISTRY.length + REQUIRED_FIELDS.length
  const buckets = { complete: 0, high: 0, medium: 0, low: 0 }
  for (const a of assessments) {
    const p = a.assessment.percent
    if (p === 100) buckets.complete++
    else if (p >= 75) buckets.high++
    else if (p >= 40) buckets.medium++
    else buckets.low++
  }

  const avg = assessments.length
    ? Math.round(assessments.reduce((n, a) => n + a.assessment.percent, 0) / assessments.length)
    : 0

  log(`  Fields checked per person ... ${totalFields}`)
  log(`  Average completeness ........ ${avg}%`)
  log(`  100% complete ............... ${buckets.complete}`)
  log(`  75–99% ...................... ${buckets.high}`)
  log(`  40–74% ...................... ${buckets.medium}`)
  log(`  under 40% ................... ${buckets.low}`)

  // Which fields are missing most often
  section('4. Most frequently missing fields')
  const missCount = new Map()
  for (const a of assessments) {
    for (const f of a.assessment.missing) {
      missCount.set(f.label + ' · ' + f.group, (missCount.get(f.label + ' · ' + f.group) ?? 0) + 1)
    }
  }
  const ranked = [...missCount].sort((a, b) => b[1] - a[1])
  for (const [field, n] of ranked.slice(0, 25)) {
    const pct = Math.round((n / suspects.length) * 100)
    log(`  ${field.padEnd(34)} missing on ${String(n).padStart(4)} (${String(pct).padStart(3)}%)`)
  }

  // Group-level
  section('5. Completeness by section')
  const groupTotals = {}
  for (const g of ['Identity', 'Birthplace', 'Residence', 'Domicile', 'Contact', 'Personal']) {
    let complete = 0
    for (const a of assessments) if (a.assessment.groups[g]?.complete) complete++
    groupTotals[g] = complete
    const pct = suspects.length ? Math.round((complete / suspects.length) * 100) : 0
    log(`  ${g.padEnd(14)} complete on ${String(complete).padStart(4)} of ${suspects.length} (${pct}%)`)
  }

  // ── Duplicate detection (spec §7) ───────────────────────────────────────
  section('6. Possible duplicate persons')
  const byNid = new Map()
  const byName = new Map()
  for (const s of suspects) {
    if (s.national_id_hash) {
      const l = byNid.get(s.national_id_hash) ?? []
      l.push(s); byNid.set(s.national_id_hash, l)
    }
    const k = nameKey(s.full_name)
    if (k) { const l = byName.get(k) ?? []; l.push(s); byName.set(k, l) }
  }
  const nidDupes = [...byNid.values()].filter(l => l.length > 1)
  const nameDupes = [...byName.values()].filter(l => l.length > 1)

  log(`  Same National ID hash ....... ${nidDupes.length} groups`)
  for (const g of nidDupes.slice(0, 10)) {
    log(`      ${g.map(s => `${s.full_name} (${s.ims_reference})`).join('  |  ')}`)
  }
  log(`  Same normalised name ........ ${nameDupes.length} groups`)
  for (const g of nameDupes.slice(0, 10)) {
    const differentNid = new Set(g.map(s => s.national_id_hash).filter(Boolean)).size > 1
    log(`      ${g.map(s => `${s.full_name} (${s.ims_reference})`).join('  |  ')}` +
        (differentNid ? '   [different NIDs — likely distinct people]' : ''))
  }

  // ── Report / field-report people not in the registry ────────────────────
  section('7. People recorded outside the registry')
  const registryKeys = new Set(suspects.map(s => nameKey(s.full_name)).filter(Boolean))
  const orphanReport = new Set()
  for (const rp of reportPersons) {
    const k = nameKey(rp.name)
    if (k && !registryKeys.has(k)) orphanReport.add(k)
  }
  const orphanEvent = new Set()
  for (const ep of eventPersons) {
    const k = nameKey(ep.name)
    if (k && !registryKeys.has(k) && !ep.suspect_id) orphanEvent.add(k)
  }
  log(`  Named in reports only ....... ${orphanReport.size} distinct people`)
  log(`  In field reports only ....... ${orphanEvent.size} distinct people`)
  log('  These appear in the graph as "Not in suspect registry" nodes. They are')
  log('  real appearances in real records, so they are reported rather than')
  log('  invented into the registry — creating registry entries for them would')
  log('  fabricate identities the source records do not assert.')

  // ── Test-data accounting (spec §8) ──────────────────────────────────────
  if (profilesTableExists && profiles.length) {
    section('8. Test-data accounting')
    let generatedFields = 0, sourcedFields = 0
    for (const p of profiles) {
      const fs_ = p.field_sources ?? {}
      for (const v of Object.values(fs_)) {
        if (v === 'TEST_DATA') generatedFields++
        else sourcedFields++
      }
    }
    log(`  Fields carried from source records .. ${sourcedFields}`)
    log(`  Fields filled with test data ........ ${generatedFields}`)
  }

  // ── Per-person detail ───────────────────────────────────────────────────
  if (DETAIL) {
    section('9. Per-person detail')
    for (const a of assessments.sort((x, y) => x.assessment.percent - y.assessment.percent)) {
      const s = a.person
      log(`\n  ${s.full_name}  [${s.ims_reference}]  ${a.assessment.percent}%  (${s.owning_institution})`)
      const have = new Set()
      for (const f of IDENTITY_REGISTRY) {
        const v = f.key === 'national_id' ? s.national_id_hash : s[f.key]
        if (!isBlank(v)) have.add(`${f.group ?? 'Identity'}:${f.label}`)
      }
      const prof = profileById.get(s.id)
      for (const f of REQUIRED_FIELDS) {
        if (prof && !isBlank(prof[f.key])) have.add(`${f.group}:${f.label}`)
      }
      for (const g of GROUPS.map(x => x.name).concat(['Identity'])) {
        const fields = [
          ...IDENTITY_REGISTRY.filter(() => g === 'Identity').map(f => ({ ...f, group: 'Identity' })),
          ...REQUIRED_FIELDS.filter(f => f.group === g),
        ]
        if (!fields.length) continue
        const line = fields.map(f => `${have.has(`${f.group}:${f.label}`) ? '✓' : '✗'} ${f.label}`).join('   ')
        log(`      ${g.padEnd(12)} ${line}`)
      }
    }
  }

  const summary = {
    generated_at: new Date().toISOString(),
    suspects: suspects.length,
    person_profiles_table: profilesTableExists,
    profiles: profiles.length,
    report_appearances: reportPersons.length,
    field_report_profiles: eventPersons.length,
    officers: (users ?? []).length,
    fields_per_person: totalFields,
    average_completeness: avg,
    buckets,
    by_institution: Object.fromEntries(byInstitution),
    groups_complete: groupTotals,
    most_missing: ranked.slice(0, 25).map(([f, n]) => ({ field: f, missing: n })),
    duplicate_groups: { by_nid: nidDupes.length, by_name: nameDupes.length },
    outside_registry: { reports: orphanReport.size, field_reports: orphanEvent.size },
  }

  if (JSON_OUT) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    section('Summary')
    log(`  ${suspects.length} people in the registry, average profile completeness ${avg}%.`)
    if (!profilesTableExists) {
      log('')
      log('  person_profiles does not exist yet. Apply')
      log('  database/person_profile_migration.sql, then run:')
      log('      node scripts/enrich-persons.js')
    } else if (buckets.complete < suspects.length) {
      log('')
      log(`  ${suspects.length - buckets.complete} profiles are incomplete. Run:`)
      log('      node scripts/enrich-persons.js')
    } else {
      log('\n  Every registry profile is complete.')
    }
  }
}

main().catch(err => {
  console.error('\nAudit failed:', err.message)
  process.exit(1)
})
