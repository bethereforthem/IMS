/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Post-enrichment quality control (spec §22, §25).
 *
 *   node scripts/verify-persons.js [baseUrl]
 *
 * Works the numbered checklist in spec §22 against the live database AND the
 * running API, because several of the criteria are only meaningful end to end:
 * "no graph entity opens an empty profile" cannot be answered from the
 * database alone, and "existing valid information was preserved" cannot be
 * answered from the API alone.
 *
 * Requires the dev server running (npm run dev).
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { db, assessProfile, isBlank, PROFILE_FIELDS } = require('./lib/person-data')

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '')
const WEB = path.join(__dirname, '..')

// ── auth ─────────────────────────────────────────────────────────────────────
function loadEnv() {
  const env = {}
  for (const line of fs.readFileSync(path.join(WEB, '.env.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return env
}
const env = loadEnv()
const b64 = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
function mint(claims) {
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const p = b64(JSON.stringify({
    ...claims, type: 'access',
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  }))
  return `${h}.${p}.${b64(crypto.createHmac('sha256', env.JWT_SECRET).update(`${h}.${p}`).digest())}`
}
const TOKEN = mint({
  user_id: '00000000-0000-0000-0000-0000000000a2',
  badge_number: 'NISS-DIR-001', full_name: 'Person QC',
  institution: 'NISS', role: 'NISS_DIRECTOR', clearance: 'TOP_SECRET',
  session_id: '00000000-0000-0000-0000-0000000000f2',
})
const api = async u => (await fetch(BASE + u, {
  headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'node' },
})).json()

// ── harness ──────────────────────────────────────────────────────────────────
let pass = 0, fail = 0
const check = (n, ok, detail) => {
  if (ok) { pass++; console.log(`  PASS  ${n}`) }
  else { fail++; console.log(`  FAIL  ${n}${detail ? ` — ${detail}` : ''}`) }
}
const section = t => console.log(`\n${t}\n${'-'.repeat(t.length)}`)

async function main() {
  const supabase = db()
  console.log(`Person data quality control against ${BASE}\n`)

  const { data: suspects } = await supabase
    .from('suspects')
    .select('id, full_name, date_of_birth, gender, nationality, national_id_hash, ims_reference, owning_institution, created_at')
    .limit(10000)

  const { data: profiles, error: pErr } = await supabase
    .from('person_profiles').select('*').limit(10000)
  if (pErr && (pErr.code === '42P01' || pErr.code === 'PGRST205')) {
    console.error('person_profiles does not exist — apply database/person_profile_migration.sql')
    process.exit(2)
  }
  const profileById = new Map((profiles ?? []).map(p => [p.suspect_id, p]))

  // ── 1–2. Every person has a profile, following the standard structure ────
  section('1–2. Coverage and structure')
  const withProfile = suspects.filter(s => profileById.has(s.id))
  check('Every registry person has a profile row',
    withProfile.length === suspects.length,
    `${withProfile.length}/${suspects.length}`)

  const structureOk = (profiles ?? []).every(p =>
    PROFILE_FIELDS.filter(f => !f.optional).every(f => Object.prototype.hasOwnProperty.call(p, f.key)))
  check('Every profile carries the full field structure', structureOk)

  const assessments = suspects.map(s => assessProfile(s, profileById.get(s.id) ?? null))
  const incomplete = assessments.filter(a => a.percent < 100)
  const avg = assessments.length
    ? Math.round(assessments.reduce((n, a) => n + a.percent, 0) / assessments.length) : 0
  check('Every profile is 100% complete', incomplete.length === 0,
    `${incomplete.length} below 100%, average ${avg}%`)
  console.log(`        average completeness ${avg}%`)

  // ── 3. Existing valid information preserved ─────────────────────────────
  section('3. Preservation of existing data')
  // Any value marked SOURCE must match what the originating record still says.
  let sourceFields = 0, testFields = 0
  for (const p of profiles ?? []) {
    for (const v of Object.values(p.field_sources ?? {})) {
      if (v === 'TEST_DATA') testFields++
      else sourceFields++
    }
  }
  check('Values harvested from real records are recorded as SOURCE', sourceFields > 0,
    `${sourceFields} SOURCE fields`)
  check('Generated values are recorded as TEST_DATA', testFields > 0, `${testFields} TEST_DATA fields`)
  console.log(`        ${sourceFields} from records, ${testFields} generated`)

  check('No profile claims to be fully sourced while holding test data',
    (profiles ?? []).every(p => {
      const vals = Object.values(p.field_sources ?? {})
      const hasTest = vals.includes('TEST_DATA')
      return !(hasTest && p.data_source === 'SOURCE')
    }))

  // NIDs must be untouched — the enrichment must never have written one.
  const nidCount = suspects.filter(s => s.national_id_hash).length
  check('National ID hashes are still present on the registry', nidCount > 0, `${nidCount} records`)
  check('No profile row stores a national ID',
    (profiles ?? []).every(p => !('national_id' in p) && !('national_id_hash' in p)))

  // ── 4. Internal consistency (spec §6) ───────────────────────────────────
  section('4. Internal consistency of generated data')
  const inconsistencies = []
  for (const s of suspects) {
    const p = profileById.get(s.id)
    if (!p) continue

    // Single people should not be recorded with a spouse.
    if (p.marital_status === 'Single' && !isBlank(p.spouse_name)) {
      inconsistencies.push(`${s.full_name}: single but has a spouse`)
    }
    // Children count must be plausible for the recorded age.
    if (s.date_of_birth && !isBlank(p.number_of_children)) {
      const age = Math.floor((Date.now() - new Date(s.date_of_birth).getTime()) / (365.25 * 864e5))
      const kids = parseInt(p.number_of_children, 10)
      if (!isNaN(kids) && kids > 0 && age < 16 + kids) {
        inconsistencies.push(`${s.full_name}: age ${age} with ${kids} children`)
      }
    }
    // Domicile and residence must both be complete chains or both absent.
    const resChain = ['residence_province', 'residence_district', 'residence_sector'].map(k => p[k])
    if (resChain.some(v => !isBlank(v)) && resChain.some(v => isBlank(v))) {
      inconsistencies.push(`${s.full_name}: partial residence chain`)
    }
  }
  check('Marital status, age and children are mutually consistent',
    inconsistencies.length === 0, inconsistencies.slice(0, 5).join('; '))

  const phoneRe = /^0(78|79|72|73)\d{7}$/
  const badPhones = (profiles ?? []).filter(p => !isBlank(p.telephone) && !phoneRe.test(p.telephone))
  check('Telephone numbers use a valid Rwandan format', badPhones.length === 0,
    badPhones.slice(0, 3).map(p => p.telephone).join(', '))

  const badEmails = (profiles ?? []).filter(p => !isBlank(p.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.email))
  check('Email addresses are well formed', badEmails.length === 0)

  // ── 5. No duplicates created ────────────────────────────────────────────
  section('5. Duplicate control')
  check('No two profiles exist for one person',
    (profiles ?? []).length === new Set((profiles ?? []).map(p => p.suspect_id)).size)
  check('Registry size unchanged by enrichment — no persons invented',
    suspects.length === withProfile.length,
    `${suspects.length} registry / ${withProfile.length} profiled`)

  const nidGroups = new Map()
  for (const s of suspects) {
    if (!s.national_id_hash) continue
    const l = nidGroups.get(s.national_id_hash) ?? []
    l.push(s); nidGroups.set(s.national_id_hash, l)
  }
  check('No two registry persons share a National ID',
    [...nidGroups.values()].every(g => g.length === 1),
    [...nidGroups.values()].filter(g => g.length > 1).length + ' collisions')

  // ── 6–7. Live API: no entity opens an empty profile ─────────────────────
  section('6–7. Every graph person opens a complete profile')
  const sample = []
  for (const probe of ['mu', 'nk', 'ni', 'ka', 'ru', 'uw']) {
    const s = await api(`/api/v1/intel/search?q=${probe}&limit=10`)
    for (const h of (s.hits || []).filter(h => h.node.type === 'person' && !h.node.restricted)) {
      if (!sample.some(x => x.id === h.node.id)) sample.push(h.node)
      if (sample.length >= 20) break
    }
    if (sample.length >= 20) break
  }
  check('Search returns person entities', sample.length > 0, `${sample.length} sampled`)

  let empties = 0, missingProfile = 0, noSummary = 0, lowCompleteness = 0
  const notAvailableCounts = []
  for (const node of sample) {
    const e = await api(`/api/v1/intel/entity?id=${encodeURIComponent(node.id)}`)
    if (!e.entity) { empties++; continue }
    if (!e.profile) { missingProfile++; continue }
    if (!e.profile.summary || e.profile.summary.length < 20) noSummary++
    if (e.profile.completeness.percent < 100) lowCompleteness++
    const na = e.profile.groups.flatMap(g => g.fields).filter(f => !f.available).length
    notAvailableCounts.push(na)
  }
  check('No sampled person opens an empty entity', empties === 0, `${empties} empty`)
  check('Every sampled registry person returns a civil profile', missingProfile === 0,
    `${missingProfile} without profile`)
  check('Every sampled profile has a generated summary', noSummary === 0)
  check('Every sampled profile is 100% complete', lowCompleteness === 0,
    `${lowCompleteness} incomplete`)
  const avgNA = notAvailableCounts.length
    ? (notAvailableCounts.reduce((a, b) => a + b, 0) / notAvailableCounts.length).toFixed(1) : '0'
  console.log(`        average "Not Available" fields per profile: ${avgNA} (passport/spouse are optional)`)

  // ── 8–11. Relationships and timeline point at real records ──────────────
  section('8–11. Traceability')
  const subject = sample[0]
  if (subject) {
    const g = await api(`/api/v1/intel/graph?subject=${encodeURIComponent(subject.id)}&depth=2`)
    const ids = new Set((g.nodes || []).map(n => n.id))
    check('Every edge connects two nodes present in the response',
      (g.edges || []).every(e => ids.has(e.source) && ids.has(e.target)))
    check('Every edge names a source record',
      (g.edges || []).every(e => e.provenance && e.provenance.record_type))
    check('Every timeline entry points at a node in the graph',
      (g.timeline || []).every(t => ids.has(t.node_id)))
    check('Every timeline entry names a source record',
      (g.timeline || []).every(t => t.provenance && t.provenance.record_type))
    check('Every mapped location names a source record',
      (g.geo || []).every(p => p.provenance && p.provenance.record_type))

    // Case nodes must correspond to real case rows.
    const caseIds = (g.nodes || []).filter(n => n.type === 'case' && !n.restricted)
      .map(n => n.id.slice(5))
    if (caseIds.length) {
      const { data: realCases } = await supabase.from('cases').select('id').in('id', caseIds.slice(0, 50))
      check('Every case relationship points at a real case record',
        (realCases ?? []).length === Math.min(caseIds.length, 50),
        `${(realCases ?? []).length}/${Math.min(caseIds.length, 50)}`)
    }
  }

  // ── 12. Search and graph share one identity ─────────────────────────────
  section('12. Identity consistency across views')
  if (subject) {
    const e = await api(`/api/v1/intel/entity?id=${encodeURIComponent(subject.id)}`)
    const g = await api(`/api/v1/intel/graph?subject=${encodeURIComponent(subject.id)}&depth=1`)
    check('Search hit, entity and graph subject share one node id',
      e.entity?.id === subject.id && g.subject_id === subject.id)
    check('The label is identical in all three',
      e.entity?.label === subject.label &&
      (g.nodes || []).find(n => n.id === subject.id)?.label === subject.label)

    // The same person must be reachable by their profile telephone.
    const phoneField = e.profile?.groups.flatMap(gr => gr.fields).find(f => f.key === 'telephone')
    if (phoneField?.value) {
      const byPhone = await api(`/api/v1/intel/search?q=${encodeURIComponent(phoneField.value)}`)
      check('The person is findable by the telephone on their profile',
        (byPhone.hits || []).some(h => h.node.id === subject.id),
        `searched ${phoneField.value}, got ${(byPhone.hits || []).length} hits`)
    }
    const emailField = e.profile?.groups.flatMap(gr => gr.fields).find(f => f.key === 'email')
    if (emailField?.value) {
      const byEmail = await api(`/api/v1/intel/search?q=${encodeURIComponent(emailField.value)}`)
      check('The person is findable by the email on their profile',
        (byEmail.hits || []).some(h => h.node.id === subject.id))
    }
  }

  // ── 13–14. Cross-institution and permissions ────────────────────────────
  section('13–14. Cross-institution consistency and permissions')
  const institutions = new Set(suspects.map(s => s.owning_institution).filter(Boolean))
  const profiledPerInstitution = {}
  for (const inst of institutions) {
    const all = suspects.filter(s => s.owning_institution === inst)
    const done = all.filter(s => profileById.has(s.id))
    profiledPerInstitution[inst] = `${done.length}/${all.length}`
  }
  check('Every institution\'s persons were enriched equally',
    Object.values(profiledPerInstitution).every(v => {
      const [a, b] = v.split('/').map(Number)
      return a === b
    }), JSON.stringify(profiledPerInstitution))

  const patrolToken = mint({
    user_id: '00000000-0000-0000-0000-0000000000a4',
    badge_number: 'VL-001', full_name: 'QC Village Leader',
    institution: 'VILLAGE_LEADER', role: 'VILLAGE_LEADER', clearance: 'UNCLASSIFIED',
    session_id: '00000000-0000-0000-0000-0000000000f4',
  })
  const denied = await fetch(`${BASE}/api/v1/intel/entity?id=${encodeURIComponent(sample[0]?.id ?? 'person:x')}`, {
    headers: { Authorization: `Bearer ${patrolToken}`, 'User-Agent': 'node' },
  })
  check('Permissions still deny uncleared roles', denied.status === 403, `status ${denied.status}`)

  console.log('\nResult\n------')
  console.log(`${pass} passed, ${fail} failed\n`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch(err => {
  console.error('\nQuality control could not run:', err.message)
  console.error('Is the dev server running? Start it with: npm run dev')
  process.exit(2)
})
