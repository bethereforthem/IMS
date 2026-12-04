#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * seed-suspect-profiles.js — give every suspect a complete, synthetic profile.
 *
 *   node web/scripts/seed-suspect-profiles.js --dry-run   # report, change nothing
 *   node web/scripts/seed-suspect-profiles.js             # fill gaps only
 *   node web/scripts/seed-suspect-profiles.js --overwrite # also replace existing values
 *   node web/scripts/seed-suspect-profiles.js --no-photos # skip avatar download
 *
 * Purpose: a training/《demo》register where no field is blank, so every screen,
 * search path and report has something to render.
 *
 * ── THREE RULES THIS SCRIPT FOLLOWS ────────────────────────────────────────
 *
 * 1. IT IS DETERMINISTIC. Every value is derived from the suspect's UUID, so a
 *    second run produces identical data. Re-running is therefore safe and does
 *    not churn the audit trail.
 *
 * 2. IT DOES NOT OVERWRITE REAL DATA by default. Only null/empty columns are
 *    filled. Two suspects already carry hand-entered profiles and they are left
 *    exactly as they are unless --overwrite is passed.
 *
 * 3. IT LABELS ITSELF AS FAKE. `data_source` and every entry in `field_sources`
 *    are set to 'TEST_DATA'. The system already defines this vocabulary —
 *    PersonProfile.java calls the SOURCE/TEST_DATA distinction "a safety
 *    property rather than metadata" — and 'SOURCE' asserts that an officer
 *    filled in a form about a real person. Writing that over invented data
 *    would turn a demo fixture into something that reads as evidence. This is
 *    the one rule here that is not about convenience.
 *
 * National ID: a valid 16-digit number is generated, its SHA-256 goes to
 * `national_id_hash` (so identity matching works), and a MASK goes to
 * `national_id_masked` for display. The full number is never persisted.
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { connect } = require('./lib/pgclient')
const S = require('./lib/synthetic')

const PHOTO_DIR = path.join(__dirname, '..', 'public', 'suspect-photos')
const PUBLIC_PREFIX = '/suspect-photos'
const LOCATIONS = require('../src/generated/rw-locations.json')

const DRY = process.argv.includes('--dry-run')
const OVERWRITE = process.argv.includes('--overwrite')
const NO_PHOTOS = process.argv.includes('--no-photos')

// ── portraits ───────────────────────────────────────────────────────────────
// Generated avatars, not photographs. A synthetic register must not put a real
// person's face on a fabricated criminal record, and a generated portrait also
// lets gender and skin tone be chosen to match the name — which a random
// photoreal face generator cannot do.
const HAIR_F = ['bob', 'bun', 'curly', 'curvy', 'dreads', 'fro', 'froBand', 'bigHair', 'straight01', 'longButNotTooLong']
const HAIR_M = ['dreads01', 'dreads02', 'frizzle', 'shortCurly', 'shortFlat', 'shortRound', 'shortWaved', 'theCaesar', 'sides', 'shaggy']
// Brown through deep brown. The register is 100% Rwandan nationals.
const SKIN = ['614335', 'ae5d29', 'd08b5b']

function avatarUrl(sus, gender) {
  const seed = encodeURIComponent(`${sus.ims_reference}-${sus.full_name}`)
  const tops = (gender === 'F' ? HAIR_F : HAIR_M).join(',')
  const q = [
    `seed=${seed}`, 'size=256', `skinColor=${SKIN.join(',')}`,
    'hairColor=2c1b18,4a312c', `top=${tops}`,
    // Neutral expression: this stands in for a custody photograph, and the
    // default set includes winks, tears and hearts.
    'eyes=default,squint,side', 'mouth=default,serious', 'eyebrows=default,defaultNatural,flatNatural',
    gender === 'F' ? 'facialHairProbability=0' : 'facialHairProbability=40',
    'facialHair=beardLight,beardMedium,moustacheFancy',
    'accessoriesProbability=10', 'backgroundColor=b6e3f4,c0aede,d1d4f9',
  ].join('&')
  return `https://api.dicebear.com/9.x/avataaars/png?${q}`
}

/** Filesystem-safe filename that still reads as the person's name. */
function photoName(sus) {
  const safe = (sus.full_name || `${sus.first_name} ${sus.last_name}`)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')   // strip accents for portability
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
  // The reference is appended because two suspects can share a name and a photo
  // file must map back to exactly one record.
  return `${safe}_${sus.ims_reference}.png`
}

async function downloadPhoto(sus, gender) {
  const file = path.join(PHOTO_DIR, photoName(sus))
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    const buf = fs.readFileSync(file)
    return { file, buf, cached: true }
  }
  const res = await fetch(avatarUrl(sus, gender))
  if (!res.ok) throw new Error(`avatar HTTP ${res.status} for ${sus.ims_reference}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (!DRY) fs.writeFileSync(file, buf)
  return { file, buf, cached: false }
}

// ── per-suspect data ────────────────────────────────────────────────────────
function buildProfile(sus, gender) {
  const seed = sus.id
  const r = S.rng(seed + ':profile')
  const birth = S.place(S.rng(seed + ':birth'), LOCATIONS)
  const residence = S.place(S.rng(seed + ':res'), LOCATIONS)
  // Most people are domiciled where they live; a minority are not, which is what
  // makes the domicile fields worth having at all.
  const domicile = S.chance(r, 70) ? residence : S.place(S.rng(seed + ':dom'), LOCATIONS)

  const married = S.chance(S.rng(seed + ':marital'), 55)
  const marital = married ? 'Married' : S.pick(S.rng(seed + ':ms'), MARITAL_UNMARRIED)
  const spouseGiven = gender === 'F' ? S.MALE_GIVEN : S.FEMALE_GIVEN

  const first = (sus.first_name || 'x').split(/\s+/)[0].toLowerCase()
  const last = (sus.last_name || 'x').split(/\s+/)[0].toLowerCase()
  const strip = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')

  return {
    party_status: S.pick(S.rng(seed + ':party'), S.PARTY),
    father_name: `${S.pick(S.rng(seed + ':fa'), S.MALE_GIVEN)} ${S.pick(S.rng(seed + ':fas'), S.KIN_SURNAMES)}`,
    mother_name: `${S.pick(S.rng(seed + ':mo'), S.FEMALE_GIVEN)} ${S.pick(S.rng(seed + ':mos'), S.KIN_SURNAMES)}`,
    spouse_name: married
      ? `${S.pick(S.rng(seed + ':sp'), spouseGiven)} ${S.pick(S.rng(seed + ':sps'), S.KIN_SURNAMES)}`
      : 'None',
    birth_country: birth.country, birth_province: birth.province, birth_district: birth.district,
    birth_sector: birth.sector, birth_cell: birth.cell, birth_village: birth.village,
    residence_country: residence.country, residence_province: residence.province,
    residence_district: residence.district, residence_sector: residence.sector,
    residence_cell: residence.cell, residence_village: residence.village,
    domicile_country: domicile.country, domicile_province: domicile.province,
    domicile_district: domicile.district, domicile_sector: domicile.sector,
    domicile_cell: domicile.cell, domicile_village: domicile.village,
    telephone: S.telephone(seed),
    email: `${strip(first)}.${strip(last)}@example.rw`,
    alternative_contact: S.telephone(seed, 'alt'),
    marital_status: marital,
    profession: S.pick(S.rng(seed + ':prof'), S.PROFESSIONS),
    education_level: S.pick(S.rng(seed + ':edu'), S.EDUCATION),
    number_of_children: String(married ? S.int(S.rng(seed + ':kids'), 0, 6) : S.int(S.rng(seed + ':kids'), 0, 2)),
    properties: S.pick(S.rng(seed + ':prop'), S.PROPERTIES),
    health_status: S.pick(S.rng(seed + ':health'), S.HEALTH),
  }
}
const MARITAL_UNMARRIED = ['Single', 'Divorced', 'Widowed', 'Separated']

function buildSuspectFields(sus, gender) {
  const seed = sus.id
  const r = S.rng(seed + ':phys')
  const height = gender === 'F' ? S.int(r, 150, 175) : S.int(r, 162, 190)
  const weight = gender === 'F' ? S.int(r, 48, 88) : S.int(r, 55, 100)
  const build = S.pick(S.rng(seed + ':build'), S.BUILD)
  const complexion = S.pick(S.rng(seed + ':comp'), S.COMPLEXION)
  const hair = S.pick(S.rng(seed + ':hair'), S.HAIR)
  const nid = S.nationalId(seed)

  // Every file carries at least one alias and one associate. Left probabilistic
  // these read more naturally, but the brief was that no field is blank on any
  // record — a screen that renders "—" for a third of the register cannot be
  // demonstrated or tested properly.
  const aliasR = S.rng(seed + ':alias')
  const aliases = [S.pick(aliasR, S.KIN_SURNAMES)]
  if (S.chance(aliasR, 45)) {
    aliases.push(`"${S.pick(aliasR, ['Gito', 'Rasta', 'Chairman', 'Petit', 'Kaka', 'Bosco', 'Major', 'Mzee', 'Shorty'])}"`)
  }

  const assocR = S.rng(seed + ':assoc')
  const known_associates = Array.from({ length: S.int(assocR, 1, 3) }, () =>
    `${S.pick(assocR, [...S.MALE_GIVEN, ...S.FEMALE_GIVEN])} ${S.pick(assocR, S.KIN_SURNAMES)}`)

  return {
    gender,
    height_cm: height,
    weight_kg: weight,
    eye_color: S.pick(S.rng(seed + ':eye'), S.EYES),
    physical_description:
      `${gender === 'F' ? 'Female' : 'Male'}, ${build} build, ${complexion} complexion, ` +
      `${hair} hair, approx. ${height} cm and ${weight} kg.`,
    distinguishing_marks: S.pick(S.rng(seed + ':mark'), S.MARKS),
    // Rwandan passport format: 'PC' + 6 digits.
    passport_number: `PC${S.int(S.rng(seed + ':ppn'), 100000, 999999)}`,
    // Birth date for the two records that have none. 18–65 at time of writing.
    date_of_birth: new Date(Date.UTC(
      2026 - S.int(S.rng(seed + ':age'), 18, 65),
      S.int(S.rng(seed + ':mon'), 0, 11),
      S.int(S.rng(seed + ':day'), 1, 28))).toISOString().slice(0, 10),
    aliases,
    known_associates,
    national_id_hash: S.nidHash(nid),
    national_id_masked: S.nidMask(nid),
    ...interpol(sus, seed),
  }
}

/**
 * INTERPOL notice and file number — deliberately NOT given to everyone.
 *
 * These two are the one place where "fill every field" and "make the data
 * usable" pull against each other. An INTERPOL notice asserts that a person is
 * wanted internationally. Stamping one on all 101 records would not produce a
 * fuller register, it would destroy the field: "show me the INTERPOL cases"
 * would return everybody, and the INTERPOL officer's screens would be
 * untestable precisely because nothing distinguishes a flagged subject from an
 * ordinary one.
 *
 * So a notice is issued where the record already justifies one — flagged status,
 * an outstanding warrant, or a high threat level — which is roughly a fifth of
 * the register and leaves the field meaningful to search on.
 */
function interpol(sus, seed) {
  const warrantsIt = sus.status === 'INTERPOL_FLAGGED' || sus.status === 'WANTED'
    || (sus.threat_level ?? 0) >= 4
  if (!warrantsIt) return { interpol_file_no: null, interpol_notice: null }
  const r = S.rng(seed + ':interpol')
  // Red = wanted for prosecution; Blue = locate/identify; Yellow = missing.
  const notice = sus.status === 'INTERPOL_FLAGGED' ? 'RED' : S.pick(r, ['RED', 'BLUE', 'YELLOW'])
  return {
    interpol_file_no: `${2020 + S.int(r, 0, 6)}/${S.int(r, 10000, 99999)}`,
    interpol_notice: notice,
  }
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  if (!fs.existsSync(PHOTO_DIR)) fs.mkdirSync(PHOTO_DIR, { recursive: true })

  const client = await connect()
  const { rows: suspects } = await client.query(`
    select s.*, (p.suspect_id is not null) as has_profile
    from suspects s left join person_profiles p on p.suspect_id = s.id
    order by s.ims_reference`)

  console.log(`${suspects.length} suspects${DRY ? '  (DRY RUN — nothing will be written)' : ''}`)
  console.log(`photos -> ${PHOTO_DIR}\n`)

  const stats = { photos: 0, cached: 0, suspectsUpdated: 0, profiles: 0, media: 0, genderInferred: 0, skipped: 0 }

  for (const sus of suspects) {
    let gender = sus.gender
    if (!gender) { gender = S.inferGender(sus.first_name, sus.last_name, sus.id); stats.genderInferred++ }

    // ── portrait ────────────────────────────────────────────────────────────
    let sha = sus.mugshot_sha256
    let photoFile = null
    if (!NO_PHOTOS) {
      const { file, buf, cached } = await downloadPhoto(sus, gender)
      photoFile = file
      sha = crypto.createHash('sha256').update(buf).digest('hex')
      cached ? stats.cached++ : stats.photos++
    }

    if (DRY) continue

    // ── suspects ────────────────────────────────────────────────────────────
    const gen = buildSuspectFields(sus, gender)
    // COALESCE keeps whatever is already there unless --overwrite. An empty
    // array counts as absent: `aliases = '{}'` is a gap, not a decision.
    const keep = (col, val) => OVERWRITE ? val
      : (sus[col] === null || sus[col] === undefined || sus[col] === ''
        || (Array.isArray(sus[col]) && sus[col].length === 0) ? val : sus[col])

    await client.query(`
      update suspects set
        gender = $2, height_cm = $3, weight_kg = $4, eye_color = $5,
        physical_description = $6, distinguishing_marks = $7, passport_number = $8,
        aliases = $9, known_associates = $10,
        national_id_hash = $11, national_id_masked = $12,
        date_of_birth = $13, interpol_file_no = $14, interpol_notice = $15,
        mugshot_sha256 = $16, updated_at = now()
      where id = $1`, [
      sus.id,
      keep('gender', gen.gender),
      keep('height_cm', gen.height_cm),
      keep('weight_kg', gen.weight_kg),
      keep('eye_color', gen.eye_color),
      keep('physical_description', gen.physical_description),
      keep('distinguishing_marks', gen.distinguishing_marks),
      keep('passport_number', gen.passport_number),
      keep('aliases', gen.aliases),
      keep('known_associates', gen.known_associates),
      keep('national_id_hash', gen.national_id_hash),
      keep('national_id_masked', gen.national_id_masked),
      keep('date_of_birth', gen.date_of_birth),
      // Not gap-filled from the generator when the record does not warrant a
      // notice: `interpol()` returns null there, and keep() would then leave any
      // existing value alone, which is what we want.
      gen.interpol_file_no === null ? sus.interpol_file_no : keep('interpol_file_no', gen.interpol_file_no),
      gen.interpol_notice === null ? sus.interpol_notice : keep('interpol_notice', gen.interpol_notice),
      sha ?? sus.mugshot_sha256,
    ])
    stats.suspectsUpdated++

    // ── person_profiles ─────────────────────────────────────────────────────
    const p = buildProfile(sus, gender)
    const cols = Object.keys(p)
    // Every generated field is marked TEST_DATA. See rule 3 in the header.
    const fieldSources = Object.fromEntries(cols.map(k => [k, 'TEST_DATA']))
    const placeholders = cols.map((_, i) => `$${i + 2}`).join(', ')
    // Gap-fill happens PER COLUMN, not per row. The two hand-entered profiles
    // were being skipped whole, which left their null country/contact columns
    // blank — the very gaps this is meant to close. COALESCE keeps every value
    // an officer actually typed and fills only what is missing beside it.
    // `field_sources` is merged the same way, so a hand-entered field keeps its
    // SOURCE marking while the columns filled around it are marked TEST_DATA.
    const updates = cols.map(c =>
      OVERWRITE ? `${c} = excluded.${c}`
        : `${c} = coalesce(nullif(person_profiles.${c}, ''), excluded.${c})`).join(', ')
    await client.query(`
      insert into person_profiles (suspect_id, ${cols.join(', ')},
        field_sources, data_source, generated_at, generated_by)
      values ($1, ${placeholders}, $${cols.length + 2}, 'TEST_DATA', now(), 'seed-suspect-profiles.js')
      on conflict (suspect_id) do update set ${updates},
        field_sources = excluded.field_sources || person_profiles.field_sources,
        data_source = case when person_profiles.data_source = 'SOURCE'
                           then 'MIXED' else excluded.data_source end,
        generated_at = coalesce(person_profiles.generated_at, excluded.generated_at),
        generated_by = coalesce(person_profiles.generated_by, excluded.generated_by),
        updated_at = now()`,
    [sus.id, ...cols.map(c => p[c]), JSON.stringify(fieldSources)])
    if (sus.has_profile) stats.skipped++; else stats.profiles++

    // ── person_media ────────────────────────────────────────────────────────
    if (photoFile) {
      const storagePath = `${PUBLIC_PREFIX}/${photoName(sus)}`
      // The unique key is (storage_bucket, storage_path), so a re-run updates
      // the same row rather than accumulating duplicates for one face.
      await client.query(`
        insert into person_media (suspect_id, media_type, capture_source,
          storage_bucket, storage_path, mime_type, size_bytes, sha256,
          is_primary, clearance_level, notes)
        values ($1, 'FACE', 'UPLOAD', 'public-local', $2, 'image/png', $3, $4,
          true, $5, 'Synthetic portrait — generated avatar, not a photograph of any real person.')
        on conflict (storage_bucket, storage_path) do update set
          sha256 = excluded.sha256, size_bytes = excluded.size_bytes,
          is_primary = true, updated_at = now()`,
      [sus.id, storagePath, fs.statSync(photoFile).size, sha, sus.clearance_level])
      stats.media++
    }
  }

  await client.end()

  console.log('\n── summary ──')
  console.log(`  portraits downloaded   ${stats.photos}`)
  console.log(`  portraits already on disk ${stats.cached}`)
  console.log(`  gender inferred        ${stats.genderInferred}`)
  console.log(`  suspects updated       ${stats.suspectsUpdated}`)
  console.log(`  profiles created       ${stats.profiles}`)
  console.log(`  profiles gap-filled    ${stats.skipped}${stats.skipped ? '  (pre-existing; typed values kept, blanks filled)' : ''}`)
  console.log(`  media rows             ${stats.media}`)
}

main().catch(e => { console.error(e); process.exit(1) })
