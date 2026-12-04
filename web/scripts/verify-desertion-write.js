/**
 * Can every institution actually record a desertion?
 *
 * Posts what AddDesertionModal posts — including the blank-filled person_profile
 * every field of which is the empty string — for every role holding
 * desertion:write, against its OWN institution. Then reads the row back out of
 * the database to prove it persisted, linked a registry person, and raised the
 * alert at the right severity.
 *
 * WHY THIS EXISTS
 * ---------------
 * `verify-desertions.js` passes 116/116 without ever sending a POST: its checks
 * are source analysis plus read-only queries. Two bugs reached users through that
 * gap, both of the same shape — the form offering a choice the server refuses:
 *
 *   1. The five desertion pages computed the "Record Desertion" button from the
 *      role's permission alone, never from whether the register belonged to the
 *      caller's own institution. NISS and RNP read every institution's register,
 *      so their officers were shown an enabled button on RDF's page and refused
 *      on save. Fixed by `canRecordDesertionFor`.
 *   2. The modal listed CONFIDENTIAL, SECRET and TOP_SECRET to everyone, but
 *      `DesertionService.create` refuses a classification above the author's own
 *      clearance unless they hold `suspects:classify`. Every writer role except
 *      NISS_DIRECTOR was affected. Fixed by `assignableClearances`.
 *
 * Both were invisible to a harness that never pressed save. This one presses it.
 *
 * Accounts are seeded at CONFIDENTIAL — the realistic clearance for most officers
 * and the one that exposed bug 2. Seeding at TOP_SECRET hides it.
 *
 * Throwaway accounts and records; everything is removed in the finally block.
 *
 *   node scripts/verify-desertion-write.js
 */
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const API = 'http://localhost:8080/api/v1'
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

// Every role that holds desertion:write, with the institution its token resolves to.
// Institution comes from the ROLE server-side (Rbac.institutionForRole), not the column.
const WRITERS = [
  { role: 'NISS_DIRECTOR',      inst: 'NISS' },
  { role: 'NISS_OFFICER',       inst: 'NISS' },
  { role: 'RNP_COMMANDER',      inst: 'RNP'  },
  { role: 'RIB_INVESTIGATOR',   inst: 'RIB'  },
  { role: 'RDF_COMMANDER',      inst: 'RDF'  },
  { role: 'RCS_SUPERINTENDENT', inst: 'RCS'  },
]

const PASSWORD = 'ZzDesert@Verify2026!'
let pass = 0, fail = 0
const badges = [], madeDesertions = []

function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function call(method, p, token, body) {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, text }
}

// Mirrors emptyPersonProfile(): every key present, every value ''.
const PERSON_KEYS = [
  'full_name', 'national_id_or_passport', 'date_of_birth', 'sex', 'nationality',
  'marital_status', 'occupation', 'education_level', 'religion', 'ethnicity',
  'father_name', 'mother_name', 'spouse_name', 'next_of_kin_name',
  'next_of_kin_phone', 'next_of_kin_relationship',
  'telephone', 'email', 'alternate_phone',
  'res_province', 'res_district', 'res_sector', 'res_cell', 'res_village',
  'origin_province', 'origin_district', 'origin_sector', 'origin_cell', 'origin_village',
  'height_cm', 'weight_kg', 'eye_colour', 'hair_colour', 'complexion',
  'distinguishing_marks', 'blood_group', 'photo_url', 'fingerprint_url', 'notes',
]
const blankProfile = name =>
  ({ ...Object.fromEntries(PERSON_KEYS.map(k => [k, ''])), full_name: name })

;(async () => {
  console.log('\nDesertion write path — every institution\n')

  for (const { role, inst } of WRITERS) {
    const badge = `ZZZ-DES-${role}`
    badges.push(badge)
    await db.from('users').delete().eq('badge_number', badge)
    const { error } = await db.from('users').insert({
      badge_number: badge,
      full_name: `Desertion Writer ${role}`,
      email: `zzz.des.${role.toLowerCase()}@ims.invalid`,
      role,
      institution: inst,
      clearance_level: 'CONFIDENTIAL',
      password_hash: bcrypt.hashSync(PASSWORD, 12),
      active: true, locked: false, has_accepted_policies: true,
    })
    if (error) { console.log(`  SKIP ${role} — seed failed: ${error.message}`); fail++; continue }
  }

  try {
    for (const { role, inst } of WRITERS) {
      console.log(`\n${inst} — ${role}`)
      const badge = `ZZZ-DES-${role}`

      const lr = await call('POST', '/auth/login', null,
        { badge_number: badge, password: PASSWORD })
      const token = lr.json?.access_token
      check('signs in', !!token, `${lr.status} ${lr.text.slice(0, 160)}`)
      if (!token) continue

      // 1. Exactly what the modal sends, unarmed, not wanted.
      const nameA = `ZZ Deserter ${role} A`
      let r = await call('POST', '/desertions', token, {
        full_name: nameA,
        institution: inst,
        service_number: `${inst}-ZZ-1`,
        service_rank: 'Sergeant',
        unit: 'Verification Unit',
        duty_station: 'HQ',
        weapon_taken: false,
        circumstances: 'Did not report for duty.',
        clearance_level: 'CONFIDENTIAL',
        mark_wanted: false,
        person_profile: blankProfile(nameA),
      })
      check('records a desertion from the modal payload', r.status === 201,
        `${r.status} ${r.text.slice(0, 300)}`)
      if (r.json?.id) madeDesertions.push(r.json.id)

      // It is not saved because the API said 201 — it is saved because the row is there.
      if (r.json?.id) {
        const { data: row } = await db.from('service_desertions')
          .select('id,institution,status,suspect_id,clearance_level')
          .eq('id', r.json.id).single()
        check('the row is in the register', !!row)
        check('it is filed under the right institution', row?.institution === inst,
          String(row?.institution))
        check('it links a registry person', !!row?.suspect_id)
        check('it is not unclassified', row?.clearance_level !== 'UNCLASSIFIED',
          String(row?.clearance_level))
      }

      // 2. Armed + wanted — the CRITICAL alert path, and the one that used to 500
      // when the alert was raised inside the transaction that created the person.
      const nameB = `ZZ Deserter ${role} B`
      r = await call('POST', '/desertions', token, {
        full_name: nameB,
        institution: inst,
        service_number: `${inst}-ZZ-2`,
        service_rank: 'Corporal',
        weapon_taken: true,
        weapon_description: 'Service rifle, serial ZZ-0001',
        clearance_level: 'CONFIDENTIAL',
        mark_wanted: true,
        person_profile: blankProfile(nameB),
      })
      check('records an armed desertion and marks them wanted', r.status === 201,
        `${r.status} ${r.text.slice(0, 300)}`)
      if (r.json?.id) {
        madeDesertions.push(r.json.id)
        const { data: row } = await db.from('service_desertions')
          .select('suspect_id,weapon_taken').eq('id', r.json.id).single()
        check('the weapon flag persisted', row?.weapon_taken === true)
        if (row?.suspect_id) {
          const { data: sus } = await db.from('suspects')
            .select('status,full_name,ims_reference').eq('id', row.suspect_id).single()
          check('the subject is WANTED on the registry', sus?.status === 'WANTED',
            String(sus?.status))
          // The generated column / trigger pair that once came back null.
          check('the generated name came back', !!sus?.full_name && sus.full_name !== 'null',
            String(sus?.full_name))
          check('the IMS reference was assigned', !!sus?.ims_reference)

          const { data: alerts } = await db.from('alerts')
            .select('severity,message').eq('suspect_id', row.suspect_id)
          check('exactly one alert was raised', (alerts?.length ?? 0) === 1,
            String(alerts?.length))
          check('an armed deserter is CRITICAL', alerts?.[0]?.severity === 'CRITICAL',
            String(alerts?.[0]?.severity))
          check('the alert names the person, not null',
            !/\bnull\b/.test(alerts?.[0]?.message ?? ''), alerts?.[0]?.message?.slice(0, 120))
        }
      }

      // 3. The clearance ceiling. These accounts are cleared to CONFIDENTIAL, so
      // TOP_SECRET is above them — refused unless the role holds suspects:classify.
      // The modal must therefore not offer it to them; `assignableClearances` is
      // the copy that decides, and zz-clear-gate proved it agrees with this.
      const mayClassify = role === 'NISS_DIRECTOR'
      r = await call('POST', '/desertions', token, {
        full_name: `ZZ Overclassified ${role}`,
        institution: inst,
        weapon_taken: false,
        clearance_level: 'TOP_SECRET',
        mark_wanted: false,
      })
      check(mayClassify
        ? 'may classify above its own clearance (holds suspects:classify)'
        : 'cannot classify above its own clearance',
        mayClassify ? r.status === 201 : r.status === 403,
        `${r.status} ${r.text.slice(0, 160)}`)
      if (r.json?.id) madeDesertions.push(r.json.id)

      // 4. The rule the UI now mirrors: never another institution's establishment.
      const other = inst === 'RNP' ? 'RDF' : 'RNP'
      r = await call('POST', '/desertions', token, {
        full_name: `ZZ Cross ${role}`,
        institution: other,
        weapon_taken: false,
        clearance_level: 'CONFIDENTIAL',
        mark_wanted: false,
      })
      check(`cannot record for ${other}`, r.status === 403, String(r.status))
      if (r.json?.id) madeDesertions.push(r.json.id)
    }
  } finally {
    console.log('\nCleanup')
    for (const id of madeDesertions) {
      const { data } = await db.from('service_desertions')
        .select('suspect_id').eq('id', id).single()
      await db.from('service_desertions').delete().eq('id', id)
      if (data?.suspect_id) {
        await db.from('alerts').delete().eq('suspect_id', data.suspect_id)
        await db.from('person_profiles').delete().eq('suspect_id', data.suspect_id)
        await db.from('suspects').delete().eq('id', data.suspect_id)
      }
    }
    for (const b of badges) await db.from('users').delete().eq('badge_number', b)
    console.log(`  removed ${madeDesertions.length} record(s) and ${badges.length} account(s)`)
  }

  console.log(`\n${pass} passed, ${fail} failed\n`)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error('\nHARNESS ERROR:', e); process.exit(1) })
