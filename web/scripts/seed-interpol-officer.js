/**
 * Create (or re-point) the INTERPOL liaison account.
 *
 * Idempotent: run it again and it resets the password and re-asserts the role,
 * institution and clearance rather than creating a second row.
 *
 * The role must already exist in the `user_role` enum — apply
 * database/migrations/20260901_interpol_officer_role.sql first, and apply it
 * WITHOUT a surrounding transaction. Postgres will add an enum value inside a
 * transaction but refuses to let that same transaction use it, so combining the
 * two fails with "unsafe use of new value of enum type".
 *
 *   node scripts/seed-interpol-officer.js [--password '<pw>']
 */
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const BADGE = 'INT-LIA-001'
const FULL_NAME = 'Capitaine Emmanuel Habimana'
const ROLE = 'INTERPOL_OFFICER'
const INSTITUTION = 'INTERNATIONAL'
// SECRET, not TOP_SECRET. The liaison files foreign records and traces them
// against domestic ones. They have no business reading Rwanda's own most
// sensitive files, and clearance is the only thing that stops them.
const CLEARANCE = 'SECRET'
const EMAIL = 'interpol.liaison@ims.gov.rw'

const passwordFlag = process.argv.indexOf('--password')
const PASSWORD = passwordFlag > -1 ? process.argv[passwordFlag + 1] : 'Interpol@IMS2026!'

;(async () => {
  // 12 rounds, matching every other account in this system.
  const password_hash = await bcrypt.hash(PASSWORD, 12)

  const { data: existing, error: findErr } = await db
    .from('users').select('id').eq('badge_number', BADGE).maybeSingle()
  if (findErr) {
    console.error('FAILED looking up the account:', findErr.message)
    process.exit(1)
  }

  const row = {
    full_name: FULL_NAME,
    role: ROLE,
    institution: INSTITUTION,
    clearance_level: CLEARANCE,
    email: EMAIL,
    password_hash,
    active: true,
    locked: false,
    mfa_failures: 0,
    has_accepted_policies: true,
    updated_at: new Date().toISOString(),
  }

  let id
  if (existing) {
    id = existing.id
    const { error } = await db.from('users').update(row).eq('id', id)
    if (error) { fail(error); return }
    console.log('updated the existing account')
  } else {
    const { data, error } = await db.from('users')
      .insert({ badge_number: BADGE, created_at: new Date().toISOString(), ...row })
      .select('id').single()
    if (error) { fail(error); return }
    id = data.id
    console.log('created the account')
  }

  console.log('')
  console.log('  Badge number  ', BADGE)
  console.log('  Password      ', PASSWORD)
  console.log('  Name          ', FULL_NAME)
  console.log('  Role          ', ROLE)
  console.log('  Institution   ', INSTITUTION)
  console.log('  Clearance     ', CLEARANCE)
  console.log('  Lands on      ', '/interpol')
  console.log('  User id       ', id)
  console.log('')
})()

function fail(error) {
  console.error('FAILED:', error.message)
  if (/invalid input value for enum user_role/.test(error.message)) {
    console.error('\nThe INTERPOL_OFFICER role is not in the user_role enum yet. Run:')
    console.error('  node <migrate> database/migrations/20260901_interpol_officer_role.sql --no-transaction')
  }
  process.exit(1)
}
