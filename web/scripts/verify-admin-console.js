/**
 * Exercise the SYSTEM_ADMIN console against the running backend.
 *
 * Covers what was added: opening accounts with a role, clearance and institution;
 * changing role and clearance together; and the backup catalogue with its restore
 * planner.
 *
 * Two rules this script holds to, because it runs against the live database:
 *
 *   1. It creates its own throwaway SYSTEM_ADMIN rather than resetting anybody's
 *      password, and deletes it (and every account it opened) in a finally block.
 *   2. It NEVER performs a real restore. Restore is exercised in `dry_run` mode
 *      only — the mode that runs the checksum, the schema comparison and the
 *      lockout guard but writes nothing. A genuine restore would empty every
 *      table in the estate, and that is not something a test may do.
 *
 *   node scripts/verify-admin-console.js
 */
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const API = process.env.IMS_API ?? 'http://localhost:8080/api/v1'
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const TEMP_BADGE = 'ZZZ-VERIFY-ADMIN'
const TEMP_EMAIL = 'zzz.verify.admin@ims.invalid'
const TEMP_PASSWORD = 'Verify@Console2026!'

let pass = 0
let fail = 0
const created = []          // badge numbers this run opened through the API
const backupsMade = []

function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function call(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* non-JSON (a file download) */ }
  return { status: res.status, json, text }
}

async function login(badge, password) {
  const r = await call('POST', '/auth/login', null, { badge_number: badge, password })
  return r.json?.access_token ?? null
}

;(async () => {
  console.log('\nSYSTEM_ADMIN console verification\n')

  // ── Bootstrap: a throwaway administrator ────────────────────────────────
  await db.from('users').delete().eq('badge_number', TEMP_BADGE)
  const { error: insErr } = await db.from('users').insert({
    badge_number: TEMP_BADGE,
    full_name: 'Verification Administrator',
    email: TEMP_EMAIL,
    role: 'SYSTEM_ADMIN',
    institution: 'NISS',
    clearance_level: 'TOP_SECRET',
    password_hash: bcrypt.hashSync(TEMP_PASSWORD, 12),
    active: true,
    locked: false,
    has_accepted_policies: true,
  })
  if (insErr) { console.error('could not create the temporary admin:', insErr.message); process.exit(1) }

  try {
    const admin = await login(TEMP_BADGE, TEMP_PASSWORD)
    check('temporary SYSTEM_ADMIN can sign in', !!admin)
    if (!admin) throw new Error('no admin token — the rest cannot run')

    const officer = await login('INT-LIA-001', 'Interpol@IMS2026!')
    check('non-admin token available for the negative tests', !!officer)

    // ── Account creation ──────────────────────────────────────────────────
    console.log('\nOpening accounts')

    const newBadge = 'ZZZ-VERIFY-PAT-1'
    let r = await call('POST', '/admin/users', admin, {
      full_name: 'Verification Patrol Officer',
      badge_number: newBadge,
      email: 'zzz.verify.patrol@ims.invalid',
      role: 'RNP_PATROL',
      clearance_level: 'UNCLASSIFIED',
      password: 'Patrol@Verify2026!',
    })
    if (r.status === 200) created.push(newBadge)
    check('creates an account', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`)
    check('institution derived from the role', r.json?.user?.institution === 'RNP',
      String(r.json?.user?.institution))
    check('clearance stored as given', r.json?.user?.clearance_level === 'UNCLASSIFIED',
      String(r.json?.user?.clearance_level))
    check('no password field echoed back',
      r.json && !JSON.stringify(r.json).toLowerCase().includes('password'))

    const newId = r.json?.user?.id

    r = await call('POST', '/admin/users', admin, {
      full_name: 'Dupe', badge_number: newBadge, email: 'other@ims.invalid',
      role: 'RNP_PATROL', clearance_level: 'UNCLASSIFIED', password: 'Another@Pass2026!',
    })
    check('duplicate badge is a 409', r.status === 409, `${r.status} ${r.text.slice(0, 120)}`)

    r = await call('POST', '/admin/users', admin, {
      full_name: 'Mismatch', badge_number: 'ZZZ-VERIFY-X1', email: 'x1@ims.invalid',
      role: 'RNP_COMMANDER', institution: 'NISS',
      clearance_level: 'SECRET', password: 'Mismatch@Pass2026!',
    })
    check('role/institution mismatch is rejected', r.status === 400, `${r.status} ${r.text.slice(0, 140)}`)

    r = await call('POST', '/admin/users', admin, {
      full_name: 'Weak', badge_number: 'ZZZ-VERIFY-X2', email: 'x2@ims.invalid',
      role: 'RNP_PATROL', clearance_level: 'UNCLASSIFIED', password: 'short',
    })
    check('short password is rejected', r.status === 400)

    r = await call('POST', '/admin/users', admin, {
      full_name: 'Bad clearance', badge_number: 'ZZZ-VERIFY-X3', email: 'x3@ims.invalid',
      role: 'RNP_PATROL', clearance_level: 'COSMIC', password: 'Cosmic@Pass2026!',
    })
    check('unknown clearance is rejected', r.status === 400)

    r = await call('POST', '/admin/users', officer, {
      full_name: 'Should not exist', badge_number: 'ZZZ-VERIFY-X4', email: 'x4@ims.invalid',
      role: 'RNP_PATROL', clearance_level: 'UNCLASSIFIED', password: 'Nope@Pass2026!',
    })
    check('a non-admin cannot create accounts', r.status === 403, String(r.status))

    // The new account must actually work.
    const newToken = await login(newBadge, 'Patrol@Verify2026!')
    check('the created account can sign in', !!newToken)

    // ── Role and clearance ────────────────────────────────────────────────
    console.log('\nAssigning role and clearance')

    r = await call('PATCH', `/admin/users/${newId}/permissions`, admin,
      { role: 'RIB_ANALYST', clearance_level: 'SECRET' })
    check('changes role and clearance together', r.status === 200 && r.json?.updated === true,
      `${r.status} ${r.text.slice(0, 140)}`)
    check('clearance applied', r.json?.clearance_level === 'SECRET', String(r.json?.clearance_level))
    check('institution follows the role', r.json?.institution === 'RIB', String(r.json?.institution))

    r = await call('PATCH', `/admin/users/${newId}/permissions`, admin, { clearance_level: 'TOP_SECRET' })
    check('clearance alone is accepted', r.status === 200 && r.json?.clearance_level === 'TOP_SECRET',
      `${r.status} ${r.text.slice(0, 140)}`)
    check('role untouched when only clearance is sent', r.json?.role === 'RIB_ANALYST',
      String(r.json?.role))

    r = await call('PATCH', `/admin/users/${newId}/permissions`, admin, { clearance_level: 'TOP_SECRET' })
    check('re-applying the same value reports unchanged', r.json?.unchanged === true)

    r = await call('PATCH', `/admin/users/${newId}/permissions`, admin, {})
    check('empty body is rejected', r.status === 400)

    // ── Backups ───────────────────────────────────────────────────────────
    console.log('\nBackup')

    r = await call('POST', '/admin/backups', officer, { note: 'should not happen' })
    check('a non-admin cannot take a backup', r.status === 403, String(r.status))

    r = await call('POST', '/admin/backups', admin, { note: 'verification run' })
    const backupId = r.json?.id
    if (backupId) backupsMade.push(backupId)
    check('takes a backup', r.status === 200 && !!backupId, `${r.status} ${r.text.slice(0, 160)}`)
    check('backup covers several tables', (r.json?.table_count ?? 0) > 10, `tables=${r.json?.table_count}`)
    check('backup contains rows', (r.json?.row_count ?? 0) > 0, `rows=${r.json?.row_count}`)
    check('backup carries a checksum', /^[0-9a-f]{64}$/.test(String(r.json?.checksum ?? '')))
    console.log(`        (${r.json?.table_count} tables, ${r.json?.row_count} rows, ${r.json?.size_bytes} bytes)`)

    r = await call('GET', '/admin/backups', admin)
    check('catalogue lists it', Array.isArray(r.json?.backups)
      && r.json.backups.some(b => b.id === backupId))
    check('catalogue advertises the confirmation phrase', r.json?.confirmation_phrase === 'RESTORE',
      String(r.json?.confirmation_phrase))

    const dl = await fetch(`${API}/admin/backups/${backupId}/download`, {
      headers: { Authorization: `Bearer ${admin}` },
    })
    const body = await dl.text()
    check('download returns the file', dl.status === 200 && body.length > 100)
    let parsed = null
    try { parsed = JSON.parse(body) } catch { /* reported below */ }
    check('downloaded file is valid JSON with meta and tables',
      !!parsed && !!parsed.meta && !!parsed.tables)
    check('live-session tables are excluded from the snapshot',
      !!parsed && !parsed.tables.user_sessions && !parsed.tables.login_attempts
      && !parsed.tables.page_visits)
    check('users table is present in the snapshot', !!parsed?.tables?.users)

    // Path traversal on the id must not read arbitrary files.
    r = await call('GET', '/admin/backups/..%2F..%2Fpom/download', admin)
    check('traversal in the backup id is refused', r.status === 400 || r.status === 404,
      String(r.status))

    // ── Restore: PLAN ONLY. Never executed. ───────────────────────────────
    console.log('\nRestore planning (dry run only — never executed)')

    r = await call('POST', `/admin/backups/${backupId}/restore`, admin, { dry_run: true })
    check('dry run returns a plan', r.status === 200 && r.json?.dry_run === true,
      `${r.status} ${r.text.slice(0, 200)}`)
    check('plan orders every table', Array.isArray(r.json?.order) && r.json.order.length > 10,
      `order=${r.json?.order?.length}`)
    check('plan counts rows to write', (r.json?.rows_to_insert ?? 0) > 0,
      `insert=${r.json?.rows_to_insert}`)

    // Parent-first: `users` must be written before anything that really points at
    // it. `cases.lead_officer_id` and `cases.created_by` are declared foreign keys;
    // `audit_log.actor_id` deliberately is NOT (audit rows have to outlive the
    // accounts they name), so it is not a valid probe for the ordering.
    const order = r.json?.order ?? []
    const at = t => order.indexOf(t)
    check('foreign-key order puts users before cases',
      at('users') >= 0 && at('cases') >= 0 && at('users') < at('cases'),
      `users@${at('users')} cases@${at('cases')}`)
    check('foreign-key order puts suspects before case_suspects',
      at('suspects') < 0 || at('case_suspects') < 0
      || (at('suspects') < at('case_suspects') && at('cases') < at('case_suspects')),
      `suspects@${at('suspects')} cases@${at('cases')} case_suspects@${at('case_suspects')}`)

    r = await call('POST', `/admin/backups/${backupId}/restore`, admin, { dry_run: false })
    check('a real restore without the phrase is refused', r.status === 400,
      `${r.status} ${r.text.slice(0, 140)}`)

    r = await call('POST', `/admin/backups/${backupId}/restore`, admin,
      { dry_run: false, confirm: 'yes' })
    check('a real restore with the wrong phrase is refused', r.status === 400)

    r = await call('POST', `/admin/backups/${backupId}/restore`, officer, { dry_run: true })
    check('a non-admin cannot even plan a restore', r.status === 403, String(r.status))

    // The lockout guard: a snapshot that predates the caller must be refused.
    // Proven by planning a restore as an admin the backup does not contain.
    const { error: e2 } = await db.from('users').insert({
      badge_number: 'ZZZ-VERIFY-ADMIN-2',
      full_name: 'Verification Administrator Two',
      email: 'zzz.verify.admin2@ims.invalid',
      role: 'SYSTEM_ADMIN', institution: 'NISS', clearance_level: 'TOP_SECRET',
      password_hash: bcrypt.hashSync(TEMP_PASSWORD, 12),
      active: true, locked: false, has_accepted_policies: true,
    })
    if (!e2) {
      const admin2 = await login('ZZZ-VERIFY-ADMIN-2', TEMP_PASSWORD)
      const r2 = await call('POST', `/admin/backups/${backupId}/restore`, admin2, { dry_run: true })
      check('lockout guard refuses a snapshot the caller is absent from',
        r2.status === 400 && /does not exist in this backup/i.test(r2.text),
        `${r2.status} ${r2.text.slice(0, 160)}`)
      await db.from('users').delete().eq('badge_number', 'ZZZ-VERIFY-ADMIN-2')
    } else {
      check('lockout guard could be exercised', false, e2.message)
    }

  } finally {
    // ── Cleanup ───────────────────────────────────────────────────────────
    console.log('\nCleanup')
    for (const badge of [...created, TEMP_BADGE, 'ZZZ-VERIFY-ADMIN-2']) {
      const { error } = await db.from('users').delete().eq('badge_number', badge)
      console.log(`  removed ${badge}${error ? ' — FAILED: ' + error.message : ''}`)
    }
    console.log(`  backups written by this run (left on disk for inspection): ${backupsMade.join(', ') || 'none'}`)
  }

  console.log(`\n${pass} passed, ${fail} failed\n`)
  process.exit(fail === 0 ? 0 : 1)
})().catch(e => { console.error('\nHARNESS ERROR:', e.stack || e); process.exit(1) })
