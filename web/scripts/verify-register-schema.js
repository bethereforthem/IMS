#!/usr/bin/env node
/**
 * verify-register-schema.js — P01 acceptance harness.
 *
 * Offline by default: parses database/national_register_migration.sql and asserts
 * every table, column, index, enum value, trigger and RLS policy the foundation
 * promises is actually declared; asserts the TypeScript types and Java entities
 * agree with the SQL column-for-column; and asserts the two RBAC matrices are
 * identical.
 *
 *   node web/scripts/verify-register-schema.js
 *   node web/scripts/verify-register-schema.js --live    (also probes Supabase)
 *
 * --live probes each new table through PostgREST with a REAL column, never `id`.
 * Several tables in this schema have no id column (system_controls.key,
 * agent_availability.agent_id, watchlist_entries' composite PK) and an id probe
 * false-negatives on them; the habit matters more than this file.
 *
 * Until the migration is applied by hand in the Supabase SQL editor, --live is
 * EXPECTED to report all four tables missing. That is not a failure of this
 * task — it is the reason the report tells you to go and run it.
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const SQL_FILE = path.join(ROOT, 'database', 'national_register_migration.sql')
const TYPES_FILE = path.join(ROOT, 'web', 'src', 'types', 'index.ts')
const TS_RBAC = path.join(ROOT, 'web', 'src', 'lib', 'rbac.ts')
const JAVA_RBAC = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims', 'security', 'Rbac.java')
const DOMAIN_DIR = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims', 'domain')
const REPO_DIR = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims', 'repository')

const LIVE = process.argv.includes('--live')

let pass = 0
const failures = []
const notes = []

function check(label, condition, detail) {
  if (condition) {
    pass++
  } else {
    failures.push(detail ? `${label} — ${detail}` : label)
  }
}

// ---------------------------------------------------------------------------
// Parse the migration
// ---------------------------------------------------------------------------

if (!fs.existsSync(SQL_FILE)) {
  console.error(`FATAL: ${SQL_FILE} does not exist`)
  process.exit(1)
}
const sql = fs.readFileSync(SQL_FILE, 'utf8')

/** table -> Set(columns), parsed the same way audit-schema.js does. */
function parseTables(source) {
  const out = {}
  const tblRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\s*\)\s*;/gi
  let m
  while ((m = tblRe.exec(source))) {
    const cols = new Set()
    for (const line of m[2].split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('--')) continue
      if (/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT|EXCLUDE)\b/i.test(t)) continue
      const cm = t.match(/^"?(\w+)"?\s+/)
      if (cm) cols.add(cm[1])
    }
    out[m[1]] = cols
  }
  return out
}

function parseEnums(source) {
  const out = {}
  const re = /CREATE\s+TYPE\s+(?:public\.)?(\w+)\s+AS\s+ENUM\s*\(([\s\S]*?)\)\s*;/gi
  let m
  while ((m = re.exec(source))) {
    out[m[1]] = new Set([...m[2].matchAll(/'([^']+)'/g)].map(x => x[1]))
  }
  return out
}

const tables = parseTables(sql)
const enums = parseEnums(sql)

// ---------------------------------------------------------------------------
// 1. Enums
// ---------------------------------------------------------------------------

const EXPECTED_ENUMS = {
  register_record_type: ['DESERTION', 'TRANSIT', 'CONVOCATION_NONCOMPLIANCE',
    'COMMUNITY_THREAT', 'NATIONAL_SECURITY', 'CRIMINAL_CASE'],
  desertion_status: ['DESERTED', 'RETURNED', 'APPREHENDED', 'DECEASED', 'CLEARED'],
  transit_status: ['PLANNED', 'IN_TRANSIT', 'ARRIVED', 'ABORTED'],
  convocation_status: ['ISSUED', 'COMPLIED', 'NON_COMPLIANT', 'CLEARED_INNOCENT', 'ESCALATED_TO_CASE'],
  person_media_type: ['FACE', 'ID_DOCUMENT', 'PASSPORT', 'SCENE', 'OTHER'],
  media_capture_source: ['MOBILE_CAMERA', 'UPLOAD', 'EDGE_NODE'],
}

for (const [name, values] of Object.entries(EXPECTED_ENUMS)) {
  check(`enum ${name} declared`, !!enums[name])
  if (!enums[name]) continue
  for (const v of values) {
    check(`enum ${name} has ${v}`, enums[name].has(v))
  }
  check(`enum ${name} has no extra values`,
    enums[name].size === values.length,
    `declared ${[...enums[name]].join(',')}`)
}

// ---------------------------------------------------------------------------
// 2. Tables and the columns each mandate clause depends on
// ---------------------------------------------------------------------------

const EXPECTED_TABLES = {
  service_desertions: [
    'id', 'suspect_id', 'institution', 'service_number', 'service_rank', 'unit',
    'duty_station', 'province', 'district', 'sector', 'last_seen_on_duty',
    'declared_deserted_at', 'weapon_taken', 'weapon_description', 'equipment_taken',
    'circumstances', 'status', 'resolution_notes', 'resolved_at', 'resolved_by',
    'clearance_level', 'recorded_by', 'created_at', 'updated_at',
  ],
  transit_records: [
    'id', 'suspect_id', 'institution',
    'origin_province', 'origin_district', 'origin_sector', 'origin_description',
    'origin_lat', 'origin_lng',
    'destination_province', 'destination_district', 'destination_sector',
    'destination_description', 'destination_lat', 'destination_lng',
    'mode_of_travel', 'carrier_name', 'vehicle_plate',
    'departure_at', 'expected_arrival_at', 'actual_arrival_at',
    'purpose', 'escorting_officer_id', 'risk_assessment', 'risk_notes',
    'adverse_record_found', 'status', 'clearance_level', 'recorded_by',
    'created_at', 'updated_at',
  ],
  convocation_records: [
    'id', 'suspect_id', 'institution', 'issuing_office', 'convocation_reference',
    'issued_at', 'report_by', 'delivery_method', 'service_proof', 'subject_matter',
    'status', 'appeared_at', 'case_id', 'cleared_at', 'cleared_by',
    'clearance_reason', 'clearance_level', 'province', 'district', 'sector',
    'recorded_by', 'created_at', 'updated_at',
  ],
  person_media: [
    'id', 'suspect_id', 'media_type', 'capture_source', 'storage_bucket',
    'storage_path', 'mime_type', 'size_bytes', 'sha256', 'is_primary',
    'captured_by', 'captured_at', 'clearance_level', 'notes',
    'created_at', 'updated_at',
  ],
}

for (const [table, cols] of Object.entries(EXPECTED_TABLES)) {
  check(`table ${table} declared`, !!tables[table])
  if (!tables[table]) continue
  for (const c of cols) {
    check(`${table}.${c}`, tables[table].has(c))
  }
}

// The identity spine must not be duplicated: no new table may carry a national
// ID in any form. suspects.national_id_hash is the only NID store.
for (const [table, cols] of Object.entries(tables)) {
  for (const forbidden of ['national_id', 'national_id_hash', 'nid', 'nid_hash']) {
    check(`${table} does not store a national ID (${forbidden})`, !cols.has(forbidden))
  }
}

// Every record table references the identity spine rather than restating identity.
for (const table of ['service_desertions', 'transit_records', 'convocation_records', 'person_media']) {
  const ref = new RegExp(`suspect_id\\s+UUID\\s+NOT NULL REFERENCES public\\.suspects\\(id\\)`, 'i')
  check(`${table} references suspects(id)`, ref.test(sql.slice(sql.indexOf(`CREATE TABLE IF NOT EXISTS public.${table}`))))
}

// ---------------------------------------------------------------------------
// 3. Indexes — every dimension P09 will filter by must be indexed
// ---------------------------------------------------------------------------

const EXPECTED_INDEXES = [
  'idx_desertions_suspect', 'idx_desertions_institution', 'idx_desertions_status',
  'idx_desertions_clearance', 'idx_desertions_created', 'idx_desertions_district',
  'idx_desertions_outstanding_weapon',
  'idx_transit_suspect', 'idx_transit_institution', 'idx_transit_status',
  'idx_transit_clearance', 'idx_transit_departure', 'idx_transit_created',
  'idx_transit_origin_district', 'idx_transit_destination_district',
  'idx_convocations_suspect', 'idx_convocations_status', 'idx_convocations_institution',
  'idx_convocations_clearance', 'idx_convocations_created', 'idx_convocations_district',
  'idx_convocations_outstanding',
  'idx_person_media_suspect', 'idx_person_media_type', 'idx_person_media_sha',
  'idx_person_media_clearance', 'idx_person_media_captured',
  'idx_person_media_one_primary',
]

for (const idx of EXPECTED_INDEXES) {
  check(`index ${idx}`, sql.includes(idx))
}

check('one-primary-image constraint is a UNIQUE index, not a convention',
  /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_person_media_one_primary/i.test(sql))

// ---------------------------------------------------------------------------
// 4. Triggers, RLS, storage bucket
// ---------------------------------------------------------------------------

for (const trg of ['trg_desertions_updated_at', 'trg_transit_updated_at',
  'trg_convocations_updated_at', 'trg_person_media_updated_at']) {
  check(`trigger ${trg}`, sql.includes(trg))
}

for (const table of Object.keys(EXPECTED_TABLES)) {
  check(`RLS enabled on ${table}`,
    new RegExp(`ALTER TABLE public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`, 'i').test(sql))
}
check('4 deny_anon policies', (sql.match(/CREATE POLICY "deny_anon_/g) || []).length === 4)

// Biometric and identity-document images must not sit in a public bucket.
const bucket = sql.match(/INSERT INTO storage\.buckets[\s\S]*?;/i)
check('person-media bucket created', !!bucket && bucket[0].includes("'person-media'"))
check('person-media bucket is PRIVATE', !!bucket && /'person-media',\s*'person-media',\s*false/.test(bucket[0]),
  'a public bucket would expose faces and ID documents via unsigned URLs')
check('person-media bucket rejects video', !!bucket && !/video\//.test(bucket[0]))

// ---------------------------------------------------------------------------
// 5. Migration hygiene — additive and re-runnable
// ---------------------------------------------------------------------------

check('no DROP statements', !/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX|POLICY)\b/i.test(sql))
check('no ALTER TABLE ... DROP', !/ALTER\s+TABLE[\s\S]{0,200}?DROP\b/i.test(sql))
check('every CREATE TABLE is IF NOT EXISTS',
  (sql.match(/CREATE\s+TABLE\s+/gi) || []).length ===
  (sql.match(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+/gi) || []).length)
check('every CREATE INDEX is IF NOT EXISTS',
  (sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+/gi) || []).length ===
  (sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+/gi) || []).length)
check('every CREATE TYPE is guarded by DO/EXCEPTION',
  (sql.match(/CREATE\s+TYPE\s+/gi) || []).length ===
  (sql.match(/EXCEPTION WHEN duplicate_object THEN NULL/g) || []).length -
  (sql.match(/CREATE\s+(?:TRIGGER|POLICY)\s+/gi) || []).length)
check('bucket insert is ON CONFLICT DO NOTHING', /ON CONFLICT \(id\) DO NOTHING/i.test(sql))

// ---------------------------------------------------------------------------
// 6. TypeScript types agree with the SQL
// ---------------------------------------------------------------------------

const tsTypes = fs.readFileSync(TYPES_FILE, 'utf8')

for (const t of ['RegisterRecordType', 'DesertionStatus', 'TransitStatus',
  'ConvocationStatus', 'PersonMediaType', 'MediaCaptureSource',
  'ServiceDesertion', 'TransitRecord', 'ConvocationRecord', 'PersonMedia']) {
  check(`TS type ${t} exported`, new RegExp(`export (type|interface) ${t}\\b`).test(tsTypes))
}

// Each TS union must carry exactly the SQL enum's values — a union that drifts
// silently narrows what the UI believes is possible.
const TS_UNION_OF = {
  RegisterRecordType: 'register_record_type',
  DesertionStatus: 'desertion_status',
  TransitStatus: 'transit_status',
  ConvocationStatus: 'convocation_status',
  PersonMediaType: 'person_media_type',
  MediaCaptureSource: 'media_capture_source',
}
for (const [tsName, sqlName] of Object.entries(TS_UNION_OF)) {
  const block = tsTypes.match(new RegExp(`export type ${tsName}\\s*=([\\s\\S]*?)\\n\\n`))
  if (!block) { check(`TS union ${tsName} parsed`, false); continue }
  const members = new Set([...block[1].matchAll(/'([A-Z_]+)'/g)].map(m => m[1]))
  const sqlValues = enums[sqlName] ?? new Set()
  check(`TS ${tsName} matches SQL ${sqlName}`,
    members.size === sqlValues.size && [...sqlValues].every(v => members.has(v)),
    `TS=[${[...members].join(',')}] SQL=[${[...sqlValues].join(',')}]`)
}

// ---------------------------------------------------------------------------
// 7. Java entities and repositories agree with the SQL
// ---------------------------------------------------------------------------

const JAVA_ENTITIES = {
  'ServiceDesertion.java': 'service_desertions',
  'TransitRecord.java': 'transit_records',
  'ConvocationRecord.java': 'convocation_records',
  'PersonMedia.java': 'person_media',
}

for (const [file, table] of Object.entries(JAVA_ENTITIES)) {
  const p = path.join(DOMAIN_DIR, file)
  check(`Java entity ${file} exists`, fs.existsSync(p))
  if (!fs.existsSync(p)) continue
  const src = fs.readFileSync(p, 'utf8')
  check(`${file} maps @Table(name = "${table}")`, src.includes(`@Table(name = "${table}")`))

  // Every @Column(name = "x") must be a real column.
  const mapped = [...src.matchAll(/@Column\(name = "(\w+)"/g)].map(m => m[1])
  for (const col of mapped) {
    check(`${file} column ${table}.${col} exists in SQL`, tables[table]?.has(col))
  }
  // And every SQL column must be mapped — an unmapped column is a field the
  // application cannot read, which is how next_review silently returned null.
  for (const col of tables[table] ?? []) {
    check(`${file} maps ${table}.${col}`, mapped.includes(col))
  }

  // OffsetDateTime is correct on entities; Instant is required only on native
  // projections. Assert no projection interface crept into the entity file.
  check(`${file} declares no projection interface`, !/interface \w+Projection/.test(src))
}

for (const repo of ['ServiceDesertionRepository.java', 'TransitRecordRepository.java',
  'ConvocationRecordRepository.java', 'PersonMediaRepository.java']) {
  const p = path.join(REPO_DIR, repo)
  check(`Java repository ${repo} exists`, fs.existsSync(p))
  if (!fs.existsSync(p)) continue
  const src = fs.readFileSync(p, 'utf8')

  // stringtype=unspecified makes a bare `:param is null` untypable (42P18).
  // Every named parameter inside a native query must be cast.
  for (const q of src.matchAll(/@Query\(value = """([\s\S]*?)"""/g)) {
    const body = q[1]
    // Negative lookbehind for a colon: `c.status::text` is a Postgres cast, not
    // a bound parameter, and matching its `:text` reports every correct query
    // as a violation.
    //
    // Two failure modes are tested, rather than "is it cast somewhere", because
    // a parameter can be correctly cast in one predicate and bare in another:
    //
    //  1. `:x is null` — with stringtype=unspecified Postgres cannot type a bare
    //     parameter in a null test, so omitting that filter fails the whole query
    //     with 42P18. Must be `cast(:x as text) is null`.
    //  2. `'%' || :x || '%'` — an untyped null makes Postgres resolve
    //     `lower('%'||?||'%')` to `lower(bytea)`: "function lower(bytea) does not
    //     exist". Must be `cast(:x as text)`.
    //
    // Plain equality against a typed column (`where c.suspect_id = :suspectId`)
    // needs no cast — Postgres infers the type from the column.
    const seenParams = new Set(
      [...body.matchAll(/(?<!:):(\w+)/g)].map(p => p[1]))
    for (const name of seenParams) {
      // No lookbehind needed: the correct form is `cast(:x as text) is null`, in
      // which `:x` is followed by ` as text)`, so this pattern matches only the
      // bare one. An earlier version required whitespace before the parameter
      // and therefore missed `(:x is null` — the commonest way to write it.
      const bareNullTest = new RegExp(`:${name}\\s+is\\s+null`, 'i').test(body)
      check(`${repo}: :${name} is not a bare null test`, !bareNullTest,
        `use cast(:${name} as text) is null — a bare parameter here is 42P18`)

      const bareConcat = new RegExp(`\\|\\|\\s*:${name}\\b|:${name}\\s*\\|\\|`).test(body)
      check(`${repo}: :${name} is not bare in a concatenation`, !bareConcat,
        `use cast(:${name} as text) — an untyped null resolves to lower(bytea)`)
    }
  }
  // Arrays: stringtype=unspecified does not extend to them, so no String[] may
  // be bound against an enum array.
  check(`${repo} binds no raw String[] parameter`, !/String\[\]\s+\w+/.test(src))
}

// ---------------------------------------------------------------------------
// 8. The two RBAC matrices must be identical
// ---------------------------------------------------------------------------

const NEW_PERMISSIONS = [
  'desertion:read', 'desertion:write',
  'transit:read', 'transit:write',
  'convocation:read', 'convocation:write',
  'person_media:read', 'person_media:write',
]

function parseRoles(src, blockRe, permRe) {
  const roles = {}
  for (const m of src.matchAll(blockRe)) {
    roles[m[1]] = new Set([...m[2].matchAll(permRe)].map(x => x[1]))
  }
  return roles
}

const tsRbac = fs.readFileSync(TS_RBAC, 'utf8')
const javaRbac = fs.readFileSync(JAVA_RBAC, 'utf8')

const tsRoles = parseRoles(tsRbac, /(\w+): new Set\(\[([\s\S]*?)\]\),/g, /'([a-z_]+:[a-z_:]+)'/g)
const javaRoles = parseRoles(javaRbac, /m\.put\("(\w+)", perms\(([\s\S]*?)\)\);/g, /"([a-z_]+:[a-z_:]+)"/g)

check('both matrices define the same roles',
  Object.keys(tsRoles).length === Object.keys(javaRoles).length &&
  Object.keys(tsRoles).every(r => javaRoles[r]),
  `TS=${Object.keys(tsRoles).length} Java=${Object.keys(javaRoles).length}`)

for (const role of Object.keys(tsRoles)) {
  if (!javaRoles[role]) continue
  const ts = tsRoles[role]
  const jv = javaRoles[role]
  const onlyTs = [...ts].filter(p => !jv.has(p))
  const onlyJava = [...jv].filter(p => !ts.has(p))
  check(`${role}: TS and Java grants identical`, onlyTs.length === 0 && onlyJava.length === 0,
    `TS-only=[${onlyTs.join(',')}] Java-only=[${onlyJava.join(',')}]`)
}

for (const perm of NEW_PERMISSIONS) {
  const holders = Object.keys(tsRoles).filter(r => tsRoles[r].has(perm))
  check(`${perm} granted to at least one role`, holders.length > 0)
  notes.push(`${perm.padEnd(22)} -> ${holders.join(', ') || 'NOBODY'}`)
}

// Mandate-specific grants that must hold, stated as assertions rather than left
// to inspection of the list above.
check('every institution can record its own desertions',
  ['NISS_DIRECTOR', 'RNP_COMMANDER', 'RIB_INVESTIGATOR', 'RDF_COMMANDER', 'RCS_SUPERINTENDENT']
    .every(r => tsRoles[r]?.has('desertion:write')))
check('convocation:write is RIB-only',
  Object.keys(tsRoles).filter(r => tsRoles[r].has('convocation:write')).every(r => r.startsWith('RIB')))
check('VILLAGE_LEADER gains no register permission',
  NEW_PERMISSIONS.every(p => !tsRoles.VILLAGE_LEADER?.has(p)),
  'the community-screening endpoint would become a registry oracle')
check('RNP_PATROL cannot write desertions', !tsRoles.RNP_PATROL?.has('desertion:write'))
check('SYSTEM_ADMIN gains no operational person data',
  NEW_PERMISSIONS.every(p => !tsRoles.SYSTEM_ADMIN?.has(p)))

// ---------------------------------------------------------------------------
// 9. Live probe (optional)
// ---------------------------------------------------------------------------

async function live() {
  const envPath = path.join(ROOT, 'web', '.env.local')
  if (!fs.existsSync(envPath)) {
    notes.push('--live skipped: web/.env.local not found')
    return
  }
  const env = {}
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) env[m[1]] = m[2].trim()
  }
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    notes.push('--live skipped: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY absent')
    return
  }

  // Probe by a real column, never `id`.
  const probes = [
    ['service_desertions', 'status'],
    ['transit_records', 'status'],
    ['convocation_records', 'convocation_reference'],
    ['person_media', 'media_type'],
  ]
  let applied = 0
  for (const [table, col] of probes) {
    // Supabase rejects the secret key when the User-Agent looks like a browser.
    const res = await fetch(`${url}/rest/v1/${table}?select=${col}&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'User-Agent': 'node' },
    }).catch(e => ({ ok: false, _err: e.message }))
    if (res.ok) {
      applied++
      notes.push(`live: ${table} present`)
    } else {
      const body = res.json ? await res.json().catch(() => ({})) : {}
      notes.push(`live: ${table} ABSENT (${body.code || res.status || res._err})`)
    }
  }
  if (applied === probes.length) {
    check('live: all 4 register tables present', true)
  } else {
    notes.push('')
    notes.push(`MIGRATION NOT APPLIED — ${applied}/4 tables present.`)
    notes.push('Paste database/national_register_migration.sql into the Supabase SQL')
    notes.push('editor and run it, then re-run this script with --live.')
  }
}

// ---------------------------------------------------------------------------

;(async () => {
  if (LIVE) await live()

  console.log(`\nverify-register-schema — P01 foundation\n${'='.repeat(52)}`)
  if (notes.length) {
    console.log('\nGrants and probes:')
    for (const n of notes) console.log(`  ${n}`)
  }
  if (failures.length) {
    console.log(`\n${failures.length} FAILED:`)
    for (const f of failures) console.log(`  ✗ ${f}`)
  }
  console.log(`\n${pass} passed, ${failures.length} failed`)
  process.exit(failures.length === 0 ? 0 : 1)
})()
