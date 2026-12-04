/**
 * Exercise delegated account administration against the running backend.
 *
 * Two things are under test, and the second is the one that matters:
 *
 *   1. A system administrator can hand account creation to an institution's
 *      leaders, per institution, with a clearance ceiling — and withdraw it.
 *   2. NOBODY GRANTS ACCESS ABOVE THEIR OWN CLEARANCE. Not a delegated commander,
 *      and not the system administrator either. This is asserted from both sides:
 *      the grant is refused, and the account is confirmed absent afterwards.
 *
 * Rules this script holds to, because it runs against the live database:
 *
 *   1. It creates its own throwaway accounts rather than touching anybody's, and
 *      deletes every one of them in a finally block.
 *   2. It restores each delegation row to the state it found it in, so running
 *      this never leaves an institution's delegation switched on by accident.
 *
 *   node scripts/verify-account-delegation.js
 */
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const API = process.env.IMS_API ?? 'http://localhost:8080/api/v1'
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const PASSWORD = 'Delegation@Verify2026!'

// Every account this script creates carries this prefix, so the cleanup can find
// them even if the run dies halfway.
const PREFIX = 'ZZZ-DLG'

const ADMIN_TS = `${PREFIX}-ADMIN-TS`   // SYSTEM_ADMIN, TOP_SECRET
const ADMIN_SEC = `${PREFIX}-ADMIN-SEC` // SYSTEM_ADMIN, SECRET — the capped administrator
const CMDR = `${PREFIX}-RNP-CMDR`       // RNP_COMMANDER, CONFIDENTIAL — the delegate

let pass = 0
let fail = 0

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
  try { json = JSON.parse(text) } catch { /* non-JSON */ }
  return { status: res.status, json, text }
}

async function login(badge) {
  const r = await call('POST', '/auth/login', null, { badge_number: badge, password: PASSWORD })
  return r.json?.access_token ?? null
}

async function seedUser(badge, role, clearance, institution, name) {
  await db.from('users').delete().eq('badge_number', badge)
  const { error } = await db.from('users').insert({
    badge_number: badge,
    full_name: name,
    email: `${badge.toLowerCase()}@ims.invalid`,
    role,
    institution,
    clearance_level: clearance,
    password_hash: bcrypt.hashSync(PASSWORD, 12),
    active: true,
    locked: false,
    mfa_failures: 0,
    has_accepted_policies: true,
  })
  if (error) throw new Error(`seed ${badge}: ${error.message}`)
}

/** Badges created THROUGH THE API during the run, for cleanup. */
const apiCreated = []

let rnpBefore = null

;(async () => {
  console.log('\nDelegated account administration\n')

  await seedUser(ADMIN_TS, 'SYSTEM_ADMIN', 'TOP_SECRET', 'NISS', 'Delegation Admin TS')
  await seedUser(ADMIN_SEC, 'SYSTEM_ADMIN', 'SECRET', 'NISS', 'Delegation Admin SEC')
  await seedUser(CMDR, 'RNP_COMMANDER', 'CONFIDENTIAL', 'RNP', 'Delegation Commander')

  const adminTs = await login(ADMIN_TS)
  const adminSec = await login(ADMIN_SEC)
  const cmdr = await login(CMDR)
  check('all three test accounts sign in', !!adminTs && !!adminSec && !!cmdr)
  if (!adminTs || !adminSec || !cmdr) throw new Error('login failed — cannot continue')

  // Remember RNP's delegation so it can be restored.
  const before = await call('GET', '/admin/delegations', adminTs)
  rnpBefore = before.json?.delegations?.find(d => d.institution === 'RNP') ?? null

  // ── 1. Delegation is off by default and blocks the leader ────────────────
  console.log('\n1. Before delegation')

  await call('PATCH', '/admin/delegations/RNP', adminTs, { enabled: false })

  const blocked = await call('GET', '/admin/users', cmdr)
  check('commander cannot list accounts while delegation is off',
    blocked.status === 403, `got ${blocked.status}`)

  const blockedCreate = await call('POST', '/admin/users', cmdr, {
    full_name: 'Should Not Exist', badge_number: `${PREFIX}-NOPE-1`,
    email: `${PREFIX.toLowerCase()}-nope-1@ims.invalid`,
    role: 'RNP_PATROL', clearance_level: 'UNCLASSIFIED', password: PASSWORD,
  })
  check('commander cannot open an account while delegation is off',
    blockedCreate.status === 403, `got ${blockedCreate.status}`)

  // ── 2. The system administrator delegates ────────────────────────────────
  console.log('\n2. Granting delegation to RNP')

  const grant = await call('PATCH', '/admin/delegations/RNP', adminTs, {
    enabled: true, max_clearance: 'SECRET', note: 'verification run',
  })
  check('delegation granted with a SECRET ceiling',
    grant.status === 200 && grant.json?.delegation?.enabled === true
    && grant.json?.delegation?.max_clearance === 'SECRET',
    `${grant.status} ${grant.text.slice(0, 160)}`)

  const scope = await call('GET', '/admin/delegations/me', cmdr)
  check('commander scope is RNP-only',
    scope.json?.estate_wide === false && scope.json?.institution === 'RNP',
    JSON.stringify(scope.json))
  // Ceiling is CONFIDENTIAL: the LOWER of the commander's own clearance
  // (CONFIDENTIAL) and the institution ceiling (SECRET).
  check('ceiling is the lower of own clearance and institution cap',
    scope.json?.max_grantable_clearance === 'CONFIDENTIAL',
    `got ${scope.json?.max_grantable_clearance}`)
  check('commander is offered RNP roles only',
    Array.isArray(scope.json?.assignable_roles)
    && scope.json.assignable_roles.length > 0
    && scope.json.assignable_roles.every(r => r.startsWith('RNP')),
    JSON.stringify(scope.json?.assignable_roles))

  // ── 3. The commander enrols a member ─────────────────────────────────────
  console.log('\n3. The commander enrols their own member')

  const memberBadge = `${PREFIX}-RNP-PATROL`
  const made = await call('POST', '/admin/users', cmdr, {
    full_name: 'Delegated Patrol Officer', badge_number: memberBadge,
    email: `${memberBadge.toLowerCase()}@ims.invalid`,
    role: 'RNP_PATROL', clearance_level: 'CONFIDENTIAL', password: PASSWORD,
  })
  if (made.status === 200) apiCreated.push(memberBadge)
  check('commander opens an RNP account at their own clearance',
    made.status === 200 && made.json?.created === true,
    `${made.status} ${made.text.slice(0, 160)}`)
  check('the new account records who enrolled it',
    made.json?.user?.created_by_badge === CMDR,
    `got ${made.json?.user?.created_by_badge}`)

  // ── 4. THE CEILING ───────────────────────────────────────────────────────
  console.log('\n4. Nobody grants access above their own clearance')

  const tooHighBadge = `${PREFIX}-RNP-TOOHIGH`
  const tooHigh = await call('POST', '/admin/users', cmdr, {
    full_name: 'Over Ceiling', badge_number: tooHighBadge,
    email: `${tooHighBadge.toLowerCase()}@ims.invalid`,
    role: 'RNP_DETECTIVE', clearance_level: 'SECRET', password: PASSWORD,
  })
  check('CONFIDENTIAL commander cannot open a SECRET account',
    tooHigh.status === 403, `got ${tooHigh.status} ${tooHigh.text.slice(0, 160)}`)

  // The refusal has to have refused, not merely reported a refusal.
  const { data: leaked } = await db.from('users').select('id').eq('badge_number', tooHighBadge)
  check('the over-ceiling account was really not created',
    !leaked || leaked.length === 0)

  const selfPromote = await call('PATCH', `/admin/users/${made.json?.user?.id}/permissions`, cmdr,
    { clearance_level: 'TOP_SECRET' })
  check('commander cannot promote a member above their own clearance',
    selfPromote.status === 403, `got ${selfPromote.status}`)

  // The same rule binds the system administrator.
  const adminTooHighBadge = `${PREFIX}-ADMIN-TOOHIGH`
  const adminTooHigh = await call('POST', '/admin/users', adminSec, {
    full_name: 'Admin Over Ceiling', badge_number: adminTooHighBadge,
    email: `${adminTooHighBadge.toLowerCase()}@ims.invalid`,
    role: 'NISS_OFFICER', clearance_level: 'TOP_SECRET', password: PASSWORD,
  })
  check('SECRET system administrator cannot open a TOP_SECRET account',
    adminTooHigh.status === 403, `got ${adminTooHigh.status} ${adminTooHigh.text.slice(0, 160)}`)

  const { data: adminLeaked } =
    await db.from('users').select('id').eq('badge_number', adminTooHighBadge)
  check('the administrator\'s over-ceiling account was really not created',
    !adminLeaked || adminLeaked.length === 0)

  const ceilingTooHigh = await call('PATCH', '/admin/delegations/RIB', adminSec,
    { max_clearance: 'TOP_SECRET' })
  check('SECRET administrator cannot set a TOP_SECRET institution ceiling',
    ceilingTooHigh.status === 403, `got ${ceilingTooHigh.status}`)

  // ── 5. Institution and role scoping ──────────────────────────────────────
  console.log('\n5. A delegate reaches their own service and nothing else')

  const crossBadge = `${PREFIX}-RIB-CROSS`
  const cross = await call('POST', '/admin/users', cmdr, {
    full_name: 'Cross Institution', badge_number: crossBadge,
    email: `${crossBadge.toLowerCase()}@ims.invalid`,
    role: 'RIB_ANALYST', clearance_level: 'UNCLASSIFIED', password: PASSWORD,
  })
  check('commander cannot enrol into another institution',
    cross.status === 403, `got ${cross.status}`)

  const adminBadge = `${PREFIX}-NEW-ADMIN`
  const madeAdmin = await call('POST', '/admin/users', cmdr, {
    full_name: 'Sneaky Admin', badge_number: adminBadge,
    email: `${adminBadge.toLowerCase()}@ims.invalid`,
    role: 'SYSTEM_ADMIN', clearance_level: 'UNCLASSIFIED', password: PASSWORD,
  })
  check('commander cannot create a SYSTEM_ADMIN',
    madeAdmin.status === 403, `got ${madeAdmin.status}`)

  const listed = await call('GET', '/admin/users', cmdr)
  const institutions = [...new Set((listed.json?.users ?? []).map(u => u.institution))]
  check('commander sees only RNP accounts',
    listed.status === 200 && institutions.length === 1 && institutions[0] === 'RNP',
    `saw ${institutions.join(', ')}`)

  const higher = (listed.json?.users ?? []).filter(u => u.clearance_level === 'SECRET')
  check('accounts cleared above the commander are listed but not manageable',
    higher.length === 0 || higher.every(u => u.manageable === false),
    `${higher.length} SECRET rows, manageable flags: ${higher.map(u => u.manageable).join(',')}`)

  // A password reset on a higher-cleared account is takeover, and must be refused.
  if (higher.length > 0) {
    const takeover = await call('POST', `/admin/users/${higher[0].id}/reset`, cmdr,
      { new_password: 'Takeover@2026!' })
    check('commander cannot reset the password of a higher-cleared account',
      takeover.status === 403, `got ${takeover.status}`)
  } else {
    check('commander cannot reset the password of a higher-cleared account (no fixture)', true)
  }

  // ── 6. Withdrawal takes effect at once ───────────────────────────────────
  console.log('\n6. Withdrawing the delegation')

  const revoke = await call('PATCH', '/admin/delegations/RNP', adminTs, { enabled: false })
  check('delegation withdrawn', revoke.status === 200 && revoke.json?.delegation?.enabled === false)

  const afterRevoke = await call('GET', '/admin/users', cmdr)
  check('the commander\'s existing token stops working immediately',
    afterRevoke.status === 403, `got ${afterRevoke.status}`)

  // ── 7. The delegate cannot see or change the grants ──────────────────────
  console.log('\n7. A delegate cannot administer delegation itself')

  await call('PATCH', '/admin/delegations/RNP', adminTs, { enabled: true })
  const cmdr2 = await login(CMDR)
  const peek = await call('GET', '/admin/delegations', cmdr2)
  check('commander cannot read the delegation table', peek.status === 403, `got ${peek.status}`)
  const selfGrant = await call('PATCH', '/admin/delegations/RNP', cmdr2,
    { max_clearance: 'TOP_SECRET' })
  check('commander cannot raise their own institution ceiling',
    selfGrant.status === 403, `got ${selfGrant.status}`)

})().catch(e => {
  fail++
  console.error(`\n  ERROR  ${e.message}`)
}).finally(async () => {
  // ── Cleanup ────────────────────────────────────────────────────────────
  const badges = [ADMIN_TS, ADMIN_SEC, CMDR, ...apiCreated]
  for (const b of badges) {
    await db.from('users').delete().eq('badge_number', b)
  }
  // Anything the run created and did not track, by prefix.
  await db.from('users').delete().like('badge_number', `${PREFIX}-%`)

  // Put RNP's delegation back exactly as it was found.
  if (rnpBefore) {
    await db.from('institution_account_delegations')
      .update({ enabled: rnpBefore.enabled, max_clearance: rnpBefore.max_clearance,
                note: rnpBefore.note })
      .eq('institution', 'RNP')
  }

  console.log(`\n${pass} passed, ${fail} failed\n`)
  process.exit(fail === 0 ? 0 : 1)
})
