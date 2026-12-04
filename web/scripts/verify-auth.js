// End-to-end check of the authentication flow against a running dev server.
//
//   node scripts/verify-auth.js [badge] [password]
//
// Covers the whole session lifecycle a browser goes through — sign in, call an
// authenticated endpoint, rotate the refresh token, confirm the old one is dead,
// sign out — plus the rejection paths, which are the ones that regress silently.
// Read-only apart from the sessions the sign-ins themselves create.
const BASE = process.env.IMS_BASE_URL || 'http://localhost:3000/api/v1'
const BADGE = process.argv[2] || 'SYS-ADM-001'
const PASSWORD = process.argv[3] || 'Admin@IMS2026!'

let pass = 0
let fail = 0

function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  PASS  ${name}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
}

async function call(path, body, token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await res.json() } catch { /* empty body */ }
  return { status: res.status, data }
}

function decode(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))
  } catch { return null }
}

async function main() {
  console.log(`auth flow against ${BASE} as ${BADGE}\n`)

  // ── Sign in ────────────────────────────────────────────────────────────────
  const login = await call('/auth/login', { badge_number: BADGE, password: PASSWORD })
  check('login returns 200', login.status === 200, `got ${login.status} ${login.data?.error ?? ''}`)
  if (login.status !== 200) {
    console.log('\nCannot continue without a session.')
    process.exit(1)
  }

  const access = login.data.access_token
  const refresh = login.data.refresh_token
  check('login returns both tokens', !!access && !!refresh)

  const claims = decode(access)
  check('access token decodes', !!claims)
  check('access token is type=access', claims?.type === 'access')
  for (const claim of ['user_id', 'badge_number', 'full_name', 'institution', 'role', 'clearance', 'session_id']) {
    check(`access token carries ${claim}`, claims?.[claim] !== undefined && claims?.[claim] !== null)
  }
  check('login user payload matches token', login.data.user?.badge_number === claims?.badge_number)

  // ── Rejection paths ────────────────────────────────────────────────────────
  const badPw = await call('/auth/login', { badge_number: BADGE, password: 'definitely-not-the-password' })
  check('wrong password → 401', badPw.status === 401, `got ${badPw.status}`)
  check('wrong password carries an error message', typeof badPw.data?.error === 'string')

  const noBadge = await call('/auth/login', { badge_number: 'ZZZ-NOPE-999', password: 'x' })
  check('unknown badge → 401', noBadge.status === 401, `got ${noBadge.status}`)
  check(
    'unknown badge is not distinguishable from wrong password',
    noBadge.data?.error === badPw.data?.error,
    `"${noBadge.data?.error}" vs "${badPw.data?.error}"`,
  )

  const missing = await call('/auth/login', { badge_number: BADGE })
  check('missing password → 400', missing.status === 400, `got ${missing.status}`)

  // ── Authenticated request ──────────────────────────────────────────────────
  const me = await call('/dashboard/account', undefined, access)
  check('access token is accepted by an API route', me.status === 200, `got ${me.status} ${me.data?.error ?? ''}`)

  const anon = await call('/dashboard/account')
  check('same route without a token → 401', anon.status === 401, `got ${anon.status}`)

  // ── Rotation ───────────────────────────────────────────────────────────────
  const rotated = await call('/auth/refresh', { refresh_token: refresh })
  check('refresh returns 200', rotated.status === 200, `got ${rotated.status} ${rotated.data?.error ?? ''}`)
  const newAccess = rotated.data?.access_token
  const newRefresh = rotated.data?.refresh_token
  check('refresh issues a new access token', !!newAccess && newAccess !== access)
  check('refresh rotates the refresh token', !!newRefresh && newRefresh !== refresh)

  const rotatedClaims = decode(newAccess || '')
  // A refresh must not silently change who the operator is: the RBAC matrix and
  // every institution-scoped query key off these two claims.
  check(
    'refreshed token keeps the same institution',
    rotatedClaims?.institution === claims?.institution,
    `${claims?.institution} → ${rotatedClaims?.institution}`,
  )
  check(
    'refreshed token keeps the same role',
    rotatedClaims?.role === claims?.role,
    `${claims?.role} → ${rotatedClaims?.role}`,
  )

  const replay = await call('/auth/refresh', { refresh_token: refresh })
  check('the spent refresh token is rejected', replay.status === 401, `got ${replay.status}`)

  const asAccess = await call('/auth/refresh', { refresh_token: newAccess })
  check('an access token is rejected as a refresh token', asAccess.status === 401, `got ${asAccess.status}`)

  // ── Sign out ───────────────────────────────────────────────────────────────
  const out = await call('/auth/logout', {}, newAccess)
  check('logout returns 2xx', out.status >= 200 && out.status < 300, `got ${out.status}`)

  const afterLogout = await call('/auth/refresh', { refresh_token: newRefresh })
  check('refresh token is dead after logout', afterLogout.status === 401, `got ${afterLogout.status}`)

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
