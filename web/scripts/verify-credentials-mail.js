/**
 * Exercise credential delivery against the running backend.
 *
 * What this covers, end to end:
 *   - an account opened with NO password is opened with the standard temporary
 *     one, and that password actually signs in;
 *   - the create and reset replies never contain the word "password", let alone
 *     a password;
 *   - the temporary password is refused as a *new* password, so "change it after
 *     you sign in" cannot be satisfied by typing back what was e-mailed;
 *   - changing your own password keeps your own session and kills the others;
 *   - the frontend's copy of the temporary password matches the backend's.
 *
 * It follows the same two rules as `verify-admin-console.js`, because it runs
 * against the live database: it creates its own throwaway accounts, and it
 * deletes every one of them in a finally block. It never touches a real one.
 *
 * Mail delivery itself is NOT asserted. There is no inbox to read from here, and
 * an SMTP failure is deliberately not an error — `email_sent: false` is a
 * supported outcome, and the account must exist either way. That is asserted
 * instead: creation succeeds whether or not the letter went out.
 *
 *   node scripts/verify-credentials-mail.js
 */
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const fs = require('fs')
const path = require('path')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const API = process.env.IMS_API ?? 'http://localhost:8080/api/v1'
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

/** Must equal AdminService.DEFAULT_INITIAL_PASSWORD. Checked below, not assumed. */
const TEMPORARY = 'Password@123'

const ADMIN_BADGE = 'ZZZ-VERIFY-CRED-ADMIN'
const ADMIN_EMAIL = 'zzz.verify.cred.admin@ims.invalid'
const ADMIN_PASSWORD = 'Verify@Cred2026!'

const NEW_BADGE = 'ZZZ-VERIFY-CRED-USER'
const NEW_EMAIL = 'zzz.verify.cred.user@ims.invalid'

const CHOSEN = 'Chosen@Verify2026!'
const REPLACEMENT = 'Replaced@Verify2026!'
const REPLACEMENT_2 = 'ReplacedAgain@Verify2026!'

let pass = 0
let fail = 0
const badges = [ADMIN_BADGE, NEW_BADGE]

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

async function login(badge, password) {
  const r = await call('POST', '/auth/login', null, { badge_number: badge, password })
  return r.json?.access_token ?? null
}

;(async () => {
  console.log('\nCredential delivery verification\n')

  // ── 0. The two copies of the constant agree ─────────────────────────────
  // A drift here is silent and nasty: the welcome letter would name one
  // password and the account would hold another.
  console.log('The shared constant')
  const javaSrc = fs.readFileSync(path.resolve(__dirname,
    '../../backend/src/main/java/rw/gov/ims/service/AdminService.java'), 'utf8')
  const javaValue = javaSrc.match(/DEFAULT_INITIAL_PASSWORD\s*=\s*"([^"]+)"/)?.[1]
  const tsSrc = fs.readFileSync(path.resolve(__dirname, '../src/lib/credentials.ts'), 'utf8')
  const tsValue = tsSrc.match(/TEMPORARY_PASSWORD\s*=\s*'([^']+)'/)?.[1]
  check('backend declares a default initial password', !!javaValue, String(javaValue))
  check('frontend copy matches the backend', javaValue === tsValue,
    `java=${javaValue} ts=${tsValue}`)
  check('this script is testing that same value', javaValue === TEMPORARY)

  await db.from('users').delete().in('badge_number', badges)
  const { error: insErr } = await db.from('users').insert({
    badge_number: ADMIN_BADGE,
    full_name: 'Credential Verification Administrator',
    email: ADMIN_EMAIL,
    role: 'SYSTEM_ADMIN',
    institution: 'NISS',
    clearance_level: 'TOP_SECRET',
    password_hash: bcrypt.hashSync(ADMIN_PASSWORD, 12),
    active: true,
    locked: false,
    has_accepted_policies: true,
  })
  if (insErr) {
    console.error('could not create the temporary admin:', insErr.message)
    process.exit(1)
  }

  try {
    const admin = await login(ADMIN_BADGE, ADMIN_PASSWORD)
    if (!admin) { console.error('the temporary admin could not sign in'); process.exit(1) }

    // ── 1. Creating an account without choosing a password ────────────────
    console.log('\nOpening an account with no password')
    let r = await call('POST', '/admin/users', admin, {
      full_name: 'Credential Verification Operator',
      badge_number: NEW_BADGE,
      email: NEW_EMAIL,
      role: 'RNP_PATROL',
      clearance_level: 'UNCLASSIFIED',
    })
    check('the account is opened without a password field', r.status === 200,
      `${r.status} ${r.text.slice(0, 200)}`)
    check('the reply says which address the credentials went to',
      r.json?.email === NEW_EMAIL, String(r.json?.email))
    check('the reply reports whether the letter was sent',
      typeof r.json?.email_sent === 'boolean', String(r.json?.email_sent))
    check('the reply names the system default as the source',
      r.json?.credential_source === 'SYSTEM_DEFAULT', String(r.json?.credential_source))
    // The blunt check `verify-admin-console.js` also makes. Repeated here because
    // this is the endpoint most likely to grow a password-shaped field.
    check('the reply does not contain the word "password"',
      r.json && !JSON.stringify(r.json).toLowerCase().includes('password'))

    // The account existing is not the same as the account being usable. This is
    // the assertion that matters: a new operator can actually get in.
    const operator = await login(NEW_BADGE, TEMPORARY)
    check('the new operator can sign in with the temporary password', !!operator)

    // ── 2. The temporary password cannot be kept ──────────────────────────
    console.log('\nReplacing the temporary password')
    r = await call('POST', '/auth/change-password', operator, {
      current_password: TEMPORARY, new_password: TEMPORARY,
    })
    check('the temporary password is refused as a new password', r.status === 400,
      `${r.status} ${r.text.slice(0, 160)}`)

    r = await call('POST', '/auth/change-password', operator, {
      current_password: 'not-the-password', new_password: REPLACEMENT,
    })
    check('a wrong current password is a 401', r.status === 401,
      `${r.status} ${r.text.slice(0, 160)}`)

    r = await call('POST', '/auth/change-password', operator, {
      current_password: TEMPORARY, new_password: 'short',
    })
    check('a new password under 8 characters is a 400', r.status === 400,
      `${r.status} ${r.text.slice(0, 160)}`)

    // No second session on the temporary password: it was spent by the sign-in
    // above and the server now refuses it. The other-sessions rule is proved
    // further down instead, once the account stands on a password of its own.
    r = await call('POST', '/auth/change-password', operator, {
      current_password: TEMPORARY, new_password: REPLACEMENT,
    })
    check('the password changes', r.status === 200, `${r.status} ${r.text.slice(0, 200)}`)
    check('it reports how many other sessions were revoked',
      typeof r.json?.sessions_revoked === 'number', String(r.json?.sessions_revoked))
    check('the reply carries no password', r.json
      && !JSON.stringify(r.json).toLowerCase().includes('password'))

    check('the old password no longer signs in', !(await login(NEW_BADGE, TEMPORARY)))
    check('the new password does', !!(await login(NEW_BADGE, REPLACEMENT)))

    // The session that did the changing must survive — signing someone out for
    // doing the right thing is how you teach them not to.
    r = await call('GET', '/me/preferences', operator)
    check("the caller's own session still works", r.status === 200, String(r.status))

    // The other-sessions rule, on a password the operator chose. Two live sessions
    // are needed to show it, and only a self-chosen password can open two — which
    // is itself the point being made by the first check here.
    const keptSession  = await login(NEW_BADGE, REPLACEMENT)
    const otherSession = await login(NEW_BADGE, REPLACEMENT)
    check('a self-chosen password signs in more than once',
      !!keptSession && !!otherSession)

    r = await call('POST', '/auth/change-password', keptSession, {
      current_password: REPLACEMENT, new_password: REPLACEMENT_2,
    })
    check('a second change succeeds', r.status === 200, `${r.status} ${r.text.slice(0, 160)}`)

    r = await call('GET', '/me/preferences', keptSession)
    check("the changing session still works", r.status === 200, String(r.status))

    r = await call('GET', '/me/preferences', otherSession)
    check('the other session was revoked', r.status === 401, String(r.status))

    r = await call('POST', '/auth/change-password', keptSession, {
      current_password: REPLACEMENT_2, new_password: REPLACEMENT_2,
    })
    check('a password identical to the current one is refused', r.status === 400,
      `${r.status} ${r.text.slice(0, 160)}`)

    // ── 3. An administrator reset falls back to the same default ──────────
    console.log('\nAdministrative reset')
    const { data: row } = await db.from('users').select('id').eq('badge_number', NEW_BADGE).single()
    r = await call('POST', `/admin/users/${row.id}/reset`, admin, {})
    check('a reset with no password supplied succeeds', r.status === 200,
      `${r.status} ${r.text.slice(0, 200)}`)
    check('it reports the system default as the source',
      r.json?.credential_source === 'SYSTEM_DEFAULT', String(r.json?.credential_source))
    check('the reset reply carries no password', r.json
      && !JSON.stringify(r.json).toLowerCase().includes('password'))
    check('the account is back on the temporary password',
      !!(await login(NEW_BADGE, TEMPORARY)))

    r = await call('POST', `/admin/users/${row.id}/reset`, admin,
      { new_password: CHOSEN })
    check('a reset with a chosen password succeeds', r.status === 200, String(r.status))
    check('it reports the administrator as the source',
      r.json?.credential_source === 'SET_BY_ADMINISTRATOR', String(r.json?.credential_source))
    check('the chosen password signs in', !!(await login(NEW_BADGE, CHOSEN)))

    // ── 4. An issued password is spent by its first use ───────────────────
    // The reason the rule exists: both of the passwords above are known to the
    // administrator who set them, and the standard one is known estate-wide. A
    // credential somebody else holds must not stay usable because its owner
    // never got round to replacing it.
    console.log('\nSingle use')

    // CHOSEN was just issued by the reset above and has now been used once, by
    // the sign-in on the previous line.
    r = await call('POST', '/auth/login', null,
      { badge_number: NEW_BADGE, password: CHOSEN })
    check('a second sign-in on an issued password is refused', r.status === 403,
      `${r.status} ${r.text.slice(0, 160)}`)
    check('the refusal says the password was already used',
      /already been used/i.test(r.text), r.text.slice(0, 160))
    check('the refusal names no password', !/Password@123/.test(r.text))

    // Refused because it is spent, not because it stopped being correct: a wrong
    // password on the same account is still the ordinary 401, and the two must
    // not be confused for one another.
    r = await call('POST', '/auth/login', null,
      { badge_number: NEW_BADGE, password: 'not-the-password' })
    check('a wrong password is still a 401, not the spent-credential 403',
      r.status === 401, String(r.status))

    // A reset is the way back in, and it re-arms the single use.
    r = await call('POST', `/admin/users/${row.id}/reset`, admin, {})
    check('a reset restores access after the credential was spent', r.status === 200,
      String(r.status))

    const revived = await login(NEW_BADGE, TEMPORARY)
    check('the reissued password signs in once', !!revived)
    r = await call('POST', '/auth/login', null,
      { badge_number: NEW_BADGE, password: TEMPORARY })
    check('and is spent again immediately after', r.status === 403, String(r.status))

    // The token tells the client to force the change — without it the operator
    // reaches the dashboard, closes the tab, and is locked out.
    const claims = JSON.parse(
      Buffer.from(revived.split('.')[1], 'base64').toString('utf8'))
    check('the token carries must_change_password', claims.must_change_password === true,
      String(claims.must_change_password))

    // Setting your own password is what lifts the restriction, and the whole of
    // it: the new password signs in repeatedly and its token no longer asks for
    // a change.
    r = await call('POST', '/auth/change-password', revived, {
      current_password: TEMPORARY, new_password: REPLACEMENT,
    })
    check('the spent credential can still be replaced from its own session',
      r.status === 200, `${r.status} ${r.text.slice(0, 160)}`)

    const first  = await login(NEW_BADGE, REPLACEMENT)
    const second = await login(NEW_BADGE, REPLACEMENT)
    check('the self-chosen password is reusable', !!first && !!second)
    const afterClaims = JSON.parse(
      Buffer.from(first.split('.')[1], 'base64').toString('utf8'))
    check('its token no longer demands a change',
      afterClaims.must_change_password === false, String(afterClaims.must_change_password))
  } finally {
    console.log('\nCleanup')
    for (const b of badges) {
      const { error } = await db.from('users').delete().eq('badge_number', b)
      console.log(error ? `  could not remove ${b}: ${error.message}` : `  removed ${b}`)
    }
  }

  console.log(`\n${pass} passed, ${fail} failed\n`)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error('\nHARNESS ERROR:', e); process.exit(1) })
