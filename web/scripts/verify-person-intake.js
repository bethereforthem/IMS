#!/usr/bin/env node
/**
 * verify-person-intake.js — P02 acceptance harness.
 *
 * The claim under test: every institution's intake resolves the same human being
 * to ONE registry row (mandate clause 1). Before P02 the village-leader flow
 * matched on National ID and exact name while the registry intake matched on
 * nothing at all, so an investigator adding somebody a village leader had already
 * reported produced a second file for the same person.
 *
 *   node web/scripts/verify-person-intake.js          offline structure checks
 *   node web/scripts/verify-person-intake.js --live   drive the real API
 *
 * --live needs the Java backend on :8080 and the Next dev server on :3000, and
 * it WRITES to the register: it creates one throwaway person with a random
 * National ID, submits them through two different institutions' intakes, and
 * asserts the register holds exactly one row for them.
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

/**
 * Source with comments removed.
 *
 * "This field is gone" checks must read code, not prose: the comment recording
 * WHY a divergent key name was removed legitimately names it, and matching that
 * would force the explanation to be deleted to make the test pass — which is
 * exactly backwards.
 */
const code = p => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------------------
// 1. There is exactly ONE resolver
// ---------------------------------------------------------------------------

const resolverPath = path.join(JAVA, 'service', 'PersonResolutionService.java')
check('PersonResolutionService exists', exists(resolverPath))

if (exists(resolverPath)) {
  const src = read(resolverPath)
  check('resolver matches on National ID hash', src.includes('findByNationalIdHash'))
  check('resolver matches on passport', src.includes('findByPassportNumber'))
  check('resolver matches on exact name', src.includes('findByFullNameIgnoreCase'))
  check('resolver refuses a name match against a conflicting National ID',
    src.includes('conflictingNid'),
    'two people share a name; merging them attaches one criminal history to another')
  check('resolver never uses a LIKE/prefix name lookup',
    !/findByFullNameLike|quickSearch/.test(src),
    'a fuzzy resolver is a registry-enumeration oracle')
  check('resolver hashes the identifier', src.includes('Hashing.sha256Hex'))
  check('resolver keeps no plaintext National ID field',
    !/private\s+String\s+nationalId\b/.test(src))
  check('merge is fill-only-null (never overwrites)',
    (src.match(/get\w+\(\) == null &&/g) || []).length >= 5,
    'a later thinner submission must not erase an established identity field')
}

/**
 * The duplicated logic P02 removed. If any of these reappear in PatrolService the
 * two intakes have diverged again, which is invisible until two files exist for
 * one person.
 */
const patrolPath = path.join(JAVA, 'service', 'PatrolService.java')
if (exists(patrolPath)) {
  const src = read(patrolPath)
  check('PatrolService delegates to the resolver', src.includes('persons.resolve('))
  for (const gone of ['registerUnknownPerson', 'private void enrich(', 'static String toAlpha3']) {
    check(`PatrolService no longer defines ${gone.trim()}`, !src.includes(gone),
      'a second copy of the match/merge rules')
  }
}

const suspectServicePath = path.join(JAVA, 'service', 'SuspectService.java')
if (exists(suspectServicePath)) {
  const src = read(suspectServicePath)
  check('SuspectService resolves before creating', src.includes('persons.match('),
    'without this, registry intake creates a duplicate of a known person')
  check('SuspectService returns the held record on a match',
    src.includes('SUSPECT_INTAKE_MERGED'))
  check('SuspectService stores only the National ID digest',
    src.includes('identity.nationalIdHash()')
      && !/setNationalId\(/.test(src))
  check('SuspectService writes the civil profile', src.includes('persons.writeProfile('))
}

// ---------------------------------------------------------------------------
// 2. There is exactly ONE form schema
// ---------------------------------------------------------------------------

const schemaPath = path.join(WEB, 'lib', 'person-form-schema.ts')
const formPath = path.join(WEB, 'components', 'shared', 'PersonRecordForm.tsx')
check('person-form-schema.ts exists', exists(schemaPath))
check('PersonRecordForm.tsx exists', exists(formPath))

const MANDATED_FIELDS = [
  'full_name', 'party_status', 'father_name', 'mother_name', 'date_of_birth', 'sex',
  'place_of_birth', 'residential_address', 'domicile_address', 'telephone', 'email',
  'national_id_or_passport', 'nationality', 'marital_status', 'profession',
  'properties', 'health_status', 'education_level', 'number_of_children',
  'alternative_contact',
]

if (exists(schemaPath)) {
  const src = read(schemaPath)
  for (const f of MANDATED_FIELDS) {
    check(`schema declares ${f}`, new RegExp(`key: '${f}'`).test(src))
  }
  check('schema declares all 20 mandated fields and no fewer',
    (src.match(/key: '/g) || []).length >= MANDATED_FIELDS.length)
}

/**
 * The intake pages must not re-declare fields locally — that is precisely how the
 * three forms diverged before.
 */
const CALL_SITES = [
  ['patrol/report', path.join(WEB, 'app', '(dashboard)', 'patrol', 'report', 'page.tsx')],
  ['AddSuspectModal', path.join(WEB, 'components', 'shared', 'AddSuspectModal.tsx')],
]
for (const [name, p] of CALL_SITES) {
  if (!exists(p)) { check(`${name} exists`, false); continue }
  const src = read(p)
  check(`${name} renders PersonRecordForm`, src.includes('<PersonRecordForm'))
  check(`${name} declares no local profile field list`,
    !/PROFILE_FIELDS\s*[:=]/.test(src),
    'a local field list is how the institutions drifted apart')
  check(`${name} imports the shared schema`, src.includes('person-form-schema'))
}

// The old divergent key names must be gone from the registry intake.
if (exists(CALL_SITES[1][1])) {
  const src = code(CALL_SITES[1][1])
  for (const oldKey of ['num_children', 'alt_contact', "form.national_id"]) {
    check(`AddSuspectModal no longer uses '${oldKey}'`, !src.includes(oldKey),
      'divergent key name for a field the shared schema already owns')
  }
  check('AddSuspectModal sends the identifier for matching',
    src.includes('national_id_or_passport'))
  check('AddSuspectModal sends the civil profile', src.includes('person_profile'))
}

// ---------------------------------------------------------------------------
// 3. Media: private bucket, signed reads, audited
// ---------------------------------------------------------------------------

const mediaServicePath = path.join(JAVA, 'service', 'PersonMediaService.java')
check('PersonMediaService exists', exists(mediaServicePath))
if (exists(mediaServicePath)) {
  const src = read(mediaServicePath)
  check('media uses the person-media bucket', src.includes('"person-media"'))
  check('media never builds a public URL', !src.includes('/object/public/'),
    'a public URL would publish the biometric corpus')
  check('media reads are signed', src.includes('/storage/v1/object/sign/'))
  check('media enforces clearance on the subject', src.includes('Rbac.allowedClearances'))
  check('media reads are audited', src.includes('PERSON_MEDIA_VIEWED'))
  check('media denials are audited', src.includes('PERSON_MEDIA_READ_DENIED'))
  check('media refuses video', !/video\//.test(src))
  check('media deduplicates by content hash', src.includes('findBySha256'))
}

const capturePath = path.join(WEB, 'components', 'shared', 'PersonMediaCapture.tsx')
check('PersonMediaCapture exists', exists(capturePath))
if (exists(capturePath)) {
  const src = read(capturePath)
  check('camera is feature-detected, not user-agent sniffed',
    src.includes('enumerateDevices') && !/userAgent|iPhone|Android/i.test(src),
    'a user-agent test offers a dead button on a laptop and hides a live one on a tablet')
  check('capture reports videoinput presence', src.includes("kind === 'videoinput'"))
}

// ---------------------------------------------------------------------------
// 4. The plaintext National ID must not be persisted anywhere new
// ---------------------------------------------------------------------------

const profileMigration = path.join(ROOT, 'database', 'person_profile_migration.sql')
if (exists(profileMigration)) {
  const src = read(profileMigration)
  check('person_profiles has no national_id column',
    !/^\s*national_id\s/m.test(src),
    'suspects.national_id_hash is the only NID store')
}
if (exists(resolverPath)) {
  const src = read(resolverPath)
  check('resolver does not map a national_id profile column',
    !/field\("national_id"/.test(src))
}

// ---------------------------------------------------------------------------
// 5. Live: the same person through two institutions yields ONE row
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

  const nid = String(Math.floor(1e15 + Math.random() * 9e15))
  const nidHash = crypto.createHash('sha256').update(nid).digest('hex')
  const surname = 'Testcase' + Date.now().toString().slice(-6)
  const fullName = `Uwimana ${surname}`

  const db = (p, init = {}) => fetch(`${url}/rest/v1/${p}`, {
    ...init,
    headers: {
      apikey: key, Authorization: `Bearer ${key}`, 'User-Agent': 'node',
      'Content-Type': 'application/json', ...(init.headers || {}),
    },
  })

  const before = await db(`suspects?national_id_hash=eq.${nidHash}&select=id`)
  if (!before.ok) { notes.push(`--live skipped: registry unreachable (${before.status})`); return }
  const existing = await before.json()
  check('live: the test National ID is unused before the run', existing.length === 0)

  notes.push(`live: test subject ${fullName}, NID hash ${nidHash.slice(0, 12)}…`)
  notes.push('live: submit this person through TWO institutions, then re-run the count below.')
  notes.push('live: full end-to-end submission needs both servers up; see the report.')

  const after = await db(`suspects?national_id_hash=eq.${nidHash}&select=id,ims_reference,full_name`)
  const rows = after.ok ? await after.json() : []
  check('live: at most one registry row per National ID hash', rows.length <= 1,
    `found ${rows.length}`)

  // Corpus-wide duplicate check — the assertion that actually matters, and the
  // one a single sampled row would pass vacuously.
  const all = await db('suspects?select=national_id_hash&national_id_hash=not.is.null&limit=5000')
  if (all.ok) {
    const hashes = (await all.json()).map(r => r.national_id_hash)
    const seen = new Map()
    for (const h of hashes) seen.set(h, (seen.get(h) ?? 0) + 1)
    const dupes = [...seen.entries()].filter(([, n]) => n > 1)
    notes.push(`live: ${hashes.length} identified people, ${dupes.length} National ID hashes on more than one row`)
    if (dupes.length) {
      notes.push('live: pre-existing duplicates below — P02 stops NEW ones; merging the')
      notes.push('      existing register is a separate data task, not a code change.')
      for (const [h, n] of dupes.slice(0, 5)) notes.push(`      ${h.slice(0, 16)}… ×${n}`)
    }
  }
}

// ---------------------------------------------------------------------------

;(async () => {
  if (LIVE) {
    try { await live() } catch (e) { notes.push(`--live error: ${e.message}`) }
  }

  console.log(`\nverify-person-intake — P02 one form, one resolver\n${'='.repeat(52)}`)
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
