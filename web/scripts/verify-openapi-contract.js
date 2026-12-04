/**
 * verify-openapi-contract.js — check the spec against the running API.
 *
 * Static validation proves the document is well-formed. This proves it is
 * *true*: for a sample of documented operations it issues real requests and
 * confirms the API answers with the status codes and response shapes the spec
 * promises. Read-only — it never mutates data.
 *
 *   npm run dev            (in one terminal)
 *   node scripts/verify-openapi-contract.js
 */
const { JWT_SECRET } = require('./env')
const { SignJWT } = require('jose')
const spec = require('../src/generated/openapi.json')

const BASE = process.env.BASE || 'http://localhost:3000/api/v1'
const secret = new TextEncoder().encode(JWT_SECRET)

const USERS = {
  INV: { user_id: 'a0000003-0000-0000-0000-000000000001', badge_number: 'RIB-INV-001', full_name: 'Investigateur Pascal Habimana', institution: 'RIB', role: 'RIB_INVESTIGATOR', clearance: 'SECRET', session_id: '00000000-0000-0000-0000-0000000000c1', type: 'access' },
  PAT: { user_id: 'a0000002-0000-0000-0000-000000000009', badge_number: 'RNP-PAT-X', full_name: 'RNP Patrol', institution: 'RNP', role: 'RNP_PATROL', clearance: 'UNCLASSIFIED', session_id: '00000000-0000-0000-0000-0000000000c2', type: 'access' },
}

let pass = 0, fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function token(who) {
  return new SignJWT(USERS[who]).setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600).sign(secret)
}

async function call(who, method, path, body) {
  const headers = { 'content-type': 'application/json' }
  if (who) headers.authorization = `Bearer ${await token(who)}`
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  let json; try { json = await res.json() } catch { json = null }
  return { status: res.status, json }
}

/** The operation object for `METHOD /path` as written in the spec. */
function op(method, path) {
  return spec.paths?.[path]?.[method.toLowerCase()]
}

/** Does the spec say this operation can return this status? */
function documents(method, path, code) {
  return Boolean(op(method, path)?.responses?.[String(code)])
}

;(async () => {
  console.log('\n=== 1. SPEC AND CODE AGREE ON WHAT EXISTS ===')
  // The permission recorded in the spec must be the one the API enforces.
  const permSamples = [
    ['GET', '/cases', 'cases:read', 'PAT'],
    ['GET', '/intelligence/events', 'source_attribution:read', 'PAT'],
    ['GET', '/ai-intelligence/predictions', 'ai_intelligence:read', 'PAT'],
  ]
  for (const [m, p, perm, deniedRole] of permSamples) {
    const o = op(m, p)
    check(`${m} ${p} spec records permission "${perm}"`,
      o?.['x-required-permission'] === perm, `spec says ${o?.['x-required-permission']}`)
    const r = await call(deniedRole, m, p + '?limit=1')
    check(`${m} ${p} really returns 403 for a role without it`,
      r.status === 403 && documents(m, p, 403), `got ${r.status}`)
  }

  console.log('\n=== 2. AUTHENTICATION MATCHES THE SPEC ===')
  // Operations with security: [] must be reachable without a token; everything
  // else must reject one.
  const publicOps = []
  const guardedOps = []
  for (const [p, methods] of Object.entries(spec.paths)) {
    for (const [m, o] of Object.entries(methods)) {
      (Array.isArray(o.security) && o.security.length === 0 ? publicOps : guardedOps).push([m.toUpperCase(), p])
    }
  }
  check('spec marks exactly the auth endpoints as public',
    publicOps.length === 3 && publicOps.every(([, p]) => p.startsWith('/auth/')),
    publicOps.map(([m, p]) => `${m} ${p}`).join(', '))

  for (const [m, p] of [['GET', '/cases'], ['GET', '/suspects'], ['GET', '/team'], ['GET', '/openapi']]) {
    const r = await call(null, m, p)
    check(`${m} ${p} rejects an unauthenticated call with 401`,
      r.status === 401 && documents(m, p, 401), `got ${r.status}`)
  }
  // A public endpoint must not demand a token — it should fail validation instead.
  const login = await call(null, 'POST', '/auth/login', {})
  check('POST /auth/login is reachable without a token', login.status !== 401, `got ${login.status}`)
  check('POST /auth/login returns the documented 400 for a missing body',
    login.status === 400 && documents('POST', '/auth/login', 400), `got ${login.status}`)

  console.log('\n=== 3. DOCUMENTED ERROR CODES ARE REAL ===')
  const errorCases = [
    ['POST', '/cases', { }, 400, 'required fields missing'],
    ['POST', '/suspects', { first_name: 'x' }, 400, 'required fields missing'],
    ['GET', '/cases/11111111-1111-1111-1111-111111111111', null, 404, 'unknown id'],
    ['GET', '/suspects/11111111-1111-1111-1111-111111111111', null, 404, 'unknown id'],
    ['GET', '/corrections/11111111-1111-1111-1111-111111111111', null, 404, 'unknown id'],
  ]
  for (const [m, p, body, code, why] of errorCases) {
    const r = await call('INV', m, p, body)
    const specPath = p.replace(/\/[0-9a-f-]{36}/i, '/{id}')
    check(`${m} ${specPath} returns ${code} (${why})`, r.status === code, `got ${r.status}`)
    check(`${m} ${specPath} documents ${code}`, documents(m, specPath, code))
  }

  console.log('\n=== 4. ERROR ENVELOPE MATCHES THE Error SCHEMA ===')
  const errSchema = spec.components.schemas.Error
  const bad = await call('INV', 'POST', '/cases', {})
  check('error body has every required property of Error',
    errSchema.required.every(k => k in (bad.json ?? {})),
    `required=[${errSchema.required}] got=[${Object.keys(bad.json ?? {})}]`)
  check('error.timestamp is a valid ISO date-time',
    !isNaN(new Date(bad.json?.timestamp ?? '').getTime()), bad.json?.timestamp)

  console.log('\n=== 5. SUCCESS SHAPES MATCH THE DOCUMENTED SCHEMAS ===')
  /** Resolve a $ref / allOf into the flat set of documented property names. */
  function propsOf(schema, seen = new Set()) {
    if (!schema) return new Set()
    if (schema.$ref) {
      if (seen.has(schema.$ref)) return new Set()
      seen.add(schema.$ref)
      const name = schema.$ref.split('/').pop()
      return propsOf(spec.components.schemas[name], seen)
    }
    const out = new Set(Object.keys(schema.properties ?? {}))
    for (const sub of schema.allOf ?? []) for (const k of propsOf(sub, seen)) out.add(k)
    return out
  }

  const shapeCases = [
    ['GET', '/cases?limit=1', '/cases', 'cases'],
    ['GET', '/suspects?limit=1', '/suspects', 'suspects'],
    ['GET', '/intelligence/events?limit=1', '/intelligence/events', 'events'],
    ['GET', '/corrections?limit=1', '/corrections', 'records'],
    ['GET', '/alerts?limit=1', '/alerts', 'alerts'],
  ]
  for (const [m, url, specPath, key] of shapeCases) {
    const r = await call('INV', m, url)
    if (r.status !== 200) { check(`${m} ${specPath} responds 200`, false, `got ${r.status}`); continue }
    const schema = op(m, specPath).responses['200'].content['application/json'].schema
    const envelope = propsOf(schema)
    check(`${m} ${specPath} envelope matches the spec`,
      envelope.has(key) && envelope.has('total'),
      `documented: ${[...envelope].join(', ')}`)
    // Whatever the spec promises in the envelope must actually be returned —
    // including the paging fields, where they are documented.
    const missing = [...envelope].filter(k => !(k in r.json))
    check(`${m} ${specPath} returns every documented envelope key`,
      missing.length === 0,
      missing.length ? `missing from response: ${missing.join(', ')}` : `got: ${Object.keys(r.json).join(', ')}`)

    // Every property the API returns on an item should be documented.
    const item = r.json[key]?.[0]
    if (item) {
      const itemSchemaName = schema.allOf
        ? schema.allOf.find(s => s.properties?.[key])?.properties[key].items.$ref
        : schema.properties[key].items.$ref
      const documented = propsOf({ $ref: itemSchemaName })
      const undocumented = Object.keys(item).filter(k => !documented.has(k) && k !== 'suspects')
      check(`${m} ${specPath} item fields are all documented in ${itemSchemaName?.split('/').pop()}`,
        undocumented.length === 0,
        undocumented.length ? `undocumented: ${undocumented.join(', ')}` : `${documented.size} fields`)
    }
  }

  console.log('\n=== 6. QUERY PARAMETERS THE SPEC PROMISES ACTUALLY WORK ===')
  const paramCases = [
    ['/cases?status=OPEN&limit=5', 'cases', c => c.status === 'OPEN', 'status filter'],
    ['/cases?lead_officer_id=me&limit=5', 'cases', c => c.lead_officer_id === USERS.INV.user_id, 'lead_officer_id=me'],
    ['/suspects?status=WANTED&limit=5', 'suspects', s => s.status === 'WANTED', 'status filter'],
    ['/intelligence/events?criminal_record_found=true&limit=5', 'events', e => e.criminal_record_found === true, 'criminal_record_found'],
    ['/corrections?custody_status=SENTENCED&limit=5', 'records', r => r.status === 'SENTENCED', 'custody_status filter'],
  ]
  for (const [url, key, predicate, label] of paramCases) {
    const r = await call('INV', 'GET', url)
    const rows = r.json?.[key] ?? []
    check(`${label} behaves as documented`, r.status === 200 && rows.every(predicate), `${rows.length} rows`)
  }

  console.log('\n=== 7. ENUMS IN THE SPEC MATCH REAL DATA ===')
  const enumChecks = [
    ['/suspects?limit=100', 'suspects', 'status', 'Suspect', 'status'],
    ['/cases?limit=100', 'cases', 'status', 'Case', 'status'],
    ['/corrections?limit=100', 'records', 'custody_status', 'CorrectionsRecord', 'custody_status'],
    ['/alerts?limit=100', 'alerts', 'severity', 'Alert', 'severity'],
  ]
  for (const [url, key, field, schemaName, prop] of enumChecks) {
    const r = await call('INV', 'GET', url)
    const allowed = new Set(spec.components.schemas[schemaName].properties[prop].enum ?? [])
    const seenVals = [...new Set((r.json?.[key] ?? []).map(x => x[field]).filter(Boolean))]
    const unknown = seenVals.filter(v => !allowed.has(v))
    check(`${schemaName}.${prop} enum covers every value in the database`,
      unknown.length === 0, unknown.length ? `missing from enum: ${unknown.join(', ')}` : `${seenVals.length} distinct values`)
  }

  console.log(`\n=== RESULT: ${pass} passed, ${fail} failed ===`)
  process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('CONTRACT CHECK CRASHED', e); process.exit(1) })
