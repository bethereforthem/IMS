/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Person profile enrichment (spec §4, §5, §6, §7, §8, §23).
 *
 *   node scripts/enrich-persons.js            apply
 *   node scripts/enrich-persons.js --dry-run  report what would change
 *   node scripts/enrich-persons.js --limit 10 first N people only
 *
 * The order of operations is the whole point:
 *
 *   1. HARVEST — pull real values out of records the system already holds:
 *      the civil profiles inside investigation reports and village-leader
 *      field reports. Anything found this way is marked SOURCE and carries the
 *      case reference it came from.
 *   2. GENERATE — only for fields still empty after harvesting, produce a
 *      coherent fictional value. Marked TEST_DATA.
 *   3. PRESERVE — never write over a value that is already present, in either
 *      `person_profiles` or `suspects`. Re-running only fills new gaps.
 *
 * Generation is deterministic (seeded on the person's id), so re-running
 * produces identical values rather than churning the database.
 *
 * This writes ONLY to `person_profiles`, plus genuinely-NULL identity columns
 * on `suspects` (date_of_birth / gender / nationality). It never touches
 * national_id_hash, case data, crime data, relationships or institutional
 * fields — see spec §5 and §24.
 */

const {
  db, REQUIRED_FIELDS, PROFILE_FIELDS, generateProfile, isBlank,
} = require('./lib/person-data')

const DRY = process.argv.includes('--dry-run')
const limitArg = process.argv.indexOf('--limit')
const LIMIT = limitArg >= 0 ? parseInt(process.argv[limitArg + 1], 10) : Infinity
const GENERATED_BY = 'scripts/enrich-persons.js'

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

const crypto = require('crypto')
const hashNid = digits => crypto.createHash('sha256').update(digits).digest('hex')
const normalizeNid = raw => {
  const d = String(raw ?? '').replace(/\D/g, '')
  return d.length >= 8 ? d : null
}

/** Map a report/field-report civil profile onto person_profiles columns. */
function mapHarvested(src) {
  const g = k => {
    const v = src[k]
    return v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim()
  }
  // Report entries use a flat province/district/... for the *residential*
  // address, plus free-text residential_address / domicile_address. Field
  // reports use the same field names. Nothing here invents a chain that the
  // record does not actually carry.
  return {
    father_name: g('father_name'),
    mother_name: g('mother_name'),
    party_status: g('party_status'),
    telephone: g('telephone') ?? g('phone'),
    email: g('email'),
    alternative_contact: g('alt_contact') ?? g('alternative_contact'),
    marital_status: g('marital_status'),
    profession: g('profession'),
    education_level: g('education_level'),
    number_of_children: g('num_children') ?? g('number_of_children'),
    properties: g('properties'),
    health_status: g('health_status'),
    residence_country: g('country'),
    residence_province: g('province'),
    residence_district: g('district'),
    residence_sector: g('sector'),
    residence_cell: g('cell'),
    residence_village: g('village'),
    birth_country: g('birth_country'),
  }
}

async function main() {
  const supabase = db()
  console.log(DRY ? 'DRY RUN — no writes will be made\n' : 'Enriching person profiles\n')

  // ── Preflight ───────────────────────────────────────────────────────────
  {
    const { error } = await supabase.from('person_profiles').select('suspect_id').limit(1)
    if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      console.error('person_profiles does not exist.')
      console.error('Apply database/person_profile_migration.sql in the Supabase SQL editor first.')
      process.exit(2)
    }
    if (error) throw new Error(`person_profiles: ${error.message}`)
  }

  // ── Load ────────────────────────────────────────────────────────────────
  const { data: suspects, error: sErr } = await supabase
    .from('suspects')
    .select('id, full_name, date_of_birth, gender, nationality, national_id_hash, ims_reference, owning_institution')
    .order('created_at', { ascending: true })
    .limit(10000)
  if (sErr) throw new Error(`suspects: ${sErr.message}`)

  const { data: existingProfiles } = await supabase.from('person_profiles').select('*').limit(10000)
  const profileById = new Map((existingProfiles ?? []).map(p => [p.suspect_id, p]))

  // ── Build the harvest index from real records ───────────────────────────
  const harvestByNid = new Map()
  const harvestByName = new Map()
  const addHarvest = (map, key, value) => {
    if (!key) return
    const l = map.get(key) ?? []
    l.push(value)
    map.set(key, l)
  }

  const { data: reports } = await supabase
    .from('investigation_reports')
    .select('id, report_data, cases(case_reference)')
    .limit(5000)

  for (const r of reports ?? []) {
    const rd = r.report_data ?? {}
    const c = Array.isArray(r.cases) ? r.cases[0] : r.cases
    const reference = c?.case_reference ?? null
    for (const list of [rd.victims, rd.suspects, rd.witnesses]) {
      for (const entry of Array.isArray(list) ? list : []) {
        if (!entry || !String(entry.full_name || '').trim()) continue
        const payload = { fields: mapHarvested(entry), reference, kind: 'Investigation Report' }
        const nid = normalizeNid(entry.national_id)
        if (nid) addHarvest(harvestByNid, hashNid(nid), payload)
        addHarvest(harvestByName, nameKey(entry.full_name), payload)
      }
    }
  }

  const { data: events } = await supabase
    .from('intelligence_events')
    .select('id, suspect_id, notes')
    .not('notes', 'is', null)
    .limit(10000)

  const harvestBySuspect = new Map()
  for (const e of events ?? []) {
    let parsed
    try { parsed = JSON.parse(e.notes) } catch { continue }
    const pp = parsed.person_profile
    if (!pp) continue
    const payload = { fields: mapHarvested(pp), reference: null, kind: 'Community / Field Report' }
    if (e.suspect_id) addHarvest(harvestBySuspect, e.suspect_id, payload)
    addHarvest(harvestByName, nameKey(pp.full_name || parsed.person_name), payload)
  }

  console.log(`  ${suspects.length} registry persons`)
  console.log(`  harvest index: ${harvestByNid.size} by NID, ${harvestByName.size} by name, ${harvestBySuspect.size} by suspect link\n`)

  // ── Enrich ──────────────────────────────────────────────────────────────
  let created = 0, updated = 0, skipped = 0
  let sourceFields = 0, generatedFields = 0, preserved = 0
  let registryFilled = 0
  const failures = []

  const targets = suspects.slice(0, LIMIT === Infinity ? suspects.length : LIMIT)

  for (const person of targets) {
    const existing = profileById.get(person.id) ?? null

    // ── Step 1: harvest real values ────────────────────────────────────────
    // Strongest evidence first: a profile linked to this exact registry row,
    // then one matched by National ID, then by name. Name matches are used
    // because the registry itself was populated from these same records, but
    // they never override anything already present.
    const candidates = [
      ...(harvestBySuspect.get(person.id) ?? []),
      ...(person.national_id_hash ? (harvestByNid.get(person.national_id_hash) ?? []) : []),
      ...(harvestByName.get(nameKey(person.full_name)) ?? []),
    ]

    const harvested = {}
    const references = new Set()
    for (const cand of candidates) {
      for (const [k, v] of Object.entries(cand.fields)) {
        if (!isBlank(v) && isBlank(harvested[k])) {
          harvested[k] = v
          if (cand.reference) references.add(cand.reference)
        }
      }
    }

    // ── Step 2: generate for what is still missing ─────────────────────────
    const generated = generateProfile(person, { ...harvested, ...(existing ?? {}) })

    // ── Step 3: assemble, preserving everything already stored ─────────────
    const row = {}
    const fieldSources = { ...(existing?.field_sources ?? {}) }
    let localSource = 0, localGenerated = 0

    for (const f of PROFILE_FIELDS) {
      const current = existing ? existing[f.key] : null
      if (!isBlank(current)) {
        // Already stored — leave it exactly as it is.
        preserved++
        continue
      }
      if (!isBlank(harvested[f.key])) {
        row[f.key] = harvested[f.key]
        fieldSources[f.key] = 'SOURCE'
        localSource++
      } else if (!isBlank(generated[f.key])) {
        row[f.key] = generated[f.key]
        fieldSources[f.key] = 'TEST_DATA'
        localGenerated++
      }
    }

    sourceFields += localSource
    generatedFields += localGenerated

    // ── Registry identity gaps ─────────────────────────────────────────────
    // Only genuinely NULL columns, and never national_id_hash.
    const registryPatch = {}
    if (isBlank(person.date_of_birth) && generated.__generated_date_of_birth) {
      registryPatch.date_of_birth = generated.__generated_date_of_birth
      fieldSources.date_of_birth = 'TEST_DATA'
    }
    if (isBlank(person.gender) && generated.__generated_gender) {
      registryPatch.gender = generated.__generated_gender
      fieldSources.gender = 'TEST_DATA'
    }
    if (isBlank(person.nationality)) {
      registryPatch.nationality = 'RWA'
      fieldSources.nationality = 'TEST_DATA'
    }

    const anyProfileChange = Object.keys(row).length > 0
    const anyRegistryChange = Object.keys(registryPatch).length > 0
    if (!anyProfileChange && !anyRegistryChange) { skipped++; continue }

    const sourceCount = Object.values(fieldSources).filter(v => v === 'SOURCE').length
    const testCount = Object.values(fieldSources).filter(v => v === 'TEST_DATA').length
    const dataSource = testCount === 0 ? 'SOURCE' : sourceCount === 0 ? 'TEST_DATA' : 'MIXED'

    if (DRY) {
      if (created + updated < 5) {
        console.log(`  ${person.full_name} (${person.ims_reference})`)
        console.log(`      from records: ${localSource}   generated: ${localGenerated}` +
                    (anyRegistryChange ? `   registry gaps: ${Object.keys(registryPatch).join(', ')}` : ''))
        if (references.size) console.log(`      harvested from: ${[...references].slice(0, 3).join(', ')}`)
      }
      existing ? updated++ : created++
      if (anyRegistryChange) registryFilled++
      continue
    }

    // ── Write ──────────────────────────────────────────────────────────────
    const payload = {
      suspect_id: person.id,
      ...row,
      field_sources: fieldSources,
      source_references: references.size ? [...references] : (existing?.source_references ?? null),
      data_source: dataSource,
      generated_at: new Date().toISOString(),
      generated_by: GENERATED_BY,
    }

    const { error: upsertErr } = await supabase
      .from('person_profiles')
      .upsert(payload, { onConflict: 'suspect_id' })

    if (upsertErr) {
      failures.push(`${person.ims_reference}: ${upsertErr.message}`)
      continue
    }
    existing ? updated++ : created++

    if (anyRegistryChange) {
      const { error: regErr } = await supabase
        .from('suspects')
        .update({ ...registryPatch, updated_at: new Date().toISOString() })
        .eq('id', person.id)
      if (regErr) failures.push(`${person.ims_reference} registry: ${regErr.message}`)
      else registryFilled++
    }
  }

  // ── Report ──────────────────────────────────────────────────────────────
  console.log('\nResult')
  console.log('------')
  console.log(`  profiles created ................. ${created}`)
  console.log(`  profiles updated ................. ${updated}`)
  console.log(`  already complete, untouched ...... ${skipped}`)
  console.log(`  fields taken from real records ... ${sourceFields}`)
  console.log(`  fields generated as test data .... ${generatedFields}`)
  console.log(`  existing values preserved ........ ${preserved}`)
  console.log(`  registry identity gaps filled .... ${registryFilled}`)
  if (failures.length) {
    console.log(`\n  ${failures.length} failures:`)
    for (const f of failures.slice(0, 20)) console.log(`      ${f}`)
  }
  if (!DRY) console.log('\nNow verify with: node scripts/audit-persons.js')
  process.exit(failures.length ? 1 : 0)
}

main().catch(err => {
  console.error('\nEnrichment failed:', err.message)
  process.exit(1)
})
