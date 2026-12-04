/**
 * The sign-in screen must never blame the operator for a backend that is not there.
 *
 * Background: every `/api/v1` call is rewritten to the Spring Boot service, which takes
 * ~90 seconds to boot. Until it answers, the login page reported the failure with its
 * generic fallback — "Authentication failed — invalid credentials" — so a correct badge
 * and a correct password looked rejected every single morning. The credentials were
 * never wrong and were never even checked: `login_attempts` holds no row for those
 * attempts, because the request never reached the backend.
 *
 * The cases below are not invented. They are the exact shapes observed on 2026-09-03
 * against this stack, including the one that matters most: Next answers a rewrite to a
 * dead upstream with **500 and the plain-text body "Internal Server Error"**, not the
 * 502 a status-code-based check would assume. A classifier written against that
 * assumption reviews well and leaves the bug in place — which is why this runs the real
 * exported function rather than a re-implementation of it.
 *
 * ESM + type-stripping so it can import the .ts directly.
 * Run: node --experimental-strip-types scripts/verify-login-failure.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { classifyFailure } from '../src/lib/api-failure.ts'

let pass = 0, fail = 0
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log('  PASS ' + msg) }
  else { fail++; console.log('  FAIL ' + msg + (extra ? '  → ' + extra : '')) }
}
const check = (label, err, want) => {
  const got = classifyFailure(err)
  ok(got === want, `${label} → ${want}`, `got ${got}`)
}

console.log('\n1. Backend down — measured proxy behaviour')
// Verbatim from `POST /api/v1/auth/login` with port 8080 stopped.
check('Next 500 + plain-text "Internal Server Error"',
  { response: { status: 500, data: 'Internal Server Error' } }, 'unreachable')
check('proxy 502', { response: { status: 502, data: '' } }, 'unreachable')
check('proxy 503', { response: { status: 503, data: null } }, 'unreachable')
check('connection refused (no response)', { code: 'ERR_NETWORK' }, 'unreachable')
check('axios timeout', { code: 'ECONNABORTED' }, 'timeout')

console.log('\n2. Backend answered — its verdict is preserved')
// Verbatim from the Java service; note the nanosecond timestamp and `fields: null`.
check('401 Invalid credentials',
  { response: { status: 401, data: { error: 'Invalid credentials',
    timestamp: '2026-09-03T06:02:38.544319300Z', fields: null } } }, 'rejected')
check('403 account locked',
  { response: { status: 403, data: { error: 'Account is locked. Contact your security officer.' } } },
  'rejected')
check('422 validation', { response: { status: 422, data: { error: 'Bad request' } } }, 'rejected')
// A genuine fault inside Java still carries its own JSON, so it is the backend talking.
check('Java 500 with {error} body',
  { response: { status: 500, data: { error: 'Internal error' } } }, 'rejected')

console.log('\n3. The distinction the bug turned on')
// Same status, opposite meaning. If these two ever agree, the regression is back.
const dead = classifyFailure({ response: { status: 500, data: 'Internal Server Error' } })
const alive = classifyFailure({ response: { status: 500, data: { error: 'Internal error' } } })
ok(dead === 'unreachable' && alive === 'rejected',
  'a 500 from the dead proxy and a 500 from Java are told apart',
  `dead=${dead} alive=${alive}`)
ok(dead !== 'rejected',
  'a down backend is never reported as a credential rejection',
  'this is the regression that made a working password look wrong every morning')

console.log('\n4. The login screen maps each kind to an honest message')
// A correct classifier is useless if the page still falls through to login.failed,
// which is the string operators were actually reading.
const here = dirname(fileURLToPath(import.meta.url))
const page = readFileSync(join(here, '..', 'src', 'app', '(auth)', 'login', 'page.tsx'), 'utf8')
const en = readFileSync(join(here, '..', 'src', 'lib', 'i18n', 'en.ts'), 'utf8')

ok(/classifyFailure/.test(page), 'the page classifies the failure before choosing a message')
ok(/kind === 'rejected'/.test(page),
  'login.failed is reached only when the backend actually rejected the badge')
ok(/\/api\/backend-health/.test(page), 'the page polls backend readiness')
ok(/ready === false/.test(page), 'the page shows a "still starting" banner while it is down')
for (const key of ['login.unreachable', 'login.timeout', 'login.offline', 'login.starting']) {
  ok(en.includes(`'${key}'`), `en.ts defines ${key}`)
}
ok(/were not checked/.test(en),
  'the copy tells the operator their credentials were not checked')

console.log('\n5. The readiness probe is reachable')
// It must not sit under /api/v1, which the rewrite hands to the very service it checks.
ok(!/backend-health/.test(readFileSync(join(here, '..', 'next.config.js'), 'utf8')),
  'the probe is not swallowed by the /api/v1 rewrite')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
