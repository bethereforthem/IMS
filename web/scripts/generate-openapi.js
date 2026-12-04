#!/usr/bin/env node
/**
 * generate-openapi.js — build an OpenAPI 3.0.3 spec from the real route files.
 *
 * Walks src/app/api/v1/ **\/route.ts, and for every exported HTTP method reads:
 *   - the permission string passed to withAuth(handler, 'perm:name')
 *   - the banner comment above the export        → summary / description
 *   - searchParams.get('x') calls                → query parameters
 *   - [id] folder segments                       → path parameters
 *   - await req.json() destructuring / body.x    → request body fields
 *
 * Structure and behaviour come from the code; wording, examples and schemas come
 * from the documentation overlay in openapi-operations.js, merged per operation.
 * Anything the overlay describes that no longer exists in the code is reported as
 * drift and fails the build, so the docs cannot rot silently.
 *
 * Output: src/generated/openapi.json  (served by GET /api/v1/openapi)
 *
 *   node scripts/generate-openapi.js
 */
const fs = require('fs')
const path = require('path')
const { schemas } = require('./openapi-components')
const { operations: DOCS } = require('./openapi-operations')

const WEB_ROOT = path.resolve(__dirname, '..')
const API_ROOT = path.join(WEB_ROOT, 'src', 'app', 'api', 'v1')
const OUT_FILE = path.join(WEB_ROOT, 'src', 'generated', 'openapi.json')

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

// ── Source scanning helpers ─────────────────────────────────────────────────
// A tiny string/comment-aware scanner. We cannot use a regex to find the end of
// a withAuth(...) call because handler bodies contain nested parens, and both
// strings and comments contain unbalanced ones.

// A `/` starts a regex literal (rather than division) only when the previous
// significant character cannot end an operand. Routes contain things like
// String(v).replace(/"/g, '""') — without this the `"` inside the regex would
// be read as a string opener and paren counting would drift.
const REGEX_ALLOWED_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '^', '<', '>', '~', '\n'])

/**
 * If a literal or comment starts at `i`, return the index of its last character;
 * otherwise return -1. `prev` is the last significant character seen.
 */
function skipLiteral(src, i, prev) {
  const c = src[i]
  const next = src[i + 1]

  if (c === '/' && next === '/') {                  // line comment
    const end = src.indexOf('\n', i)
    return end === -1 ? src.length - 1 : end
  }
  if (c === '/' && next === '*') {                  // block comment
    const end = src.indexOf('*/', i + 2)
    return end === -1 ? src.length - 1 : end + 1
  }
  if (c === "'" || c === '"' || c === '`') {        // string / template literal
    let j = i + 1
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue }
      if (src[j] === c) return j
      j++
    }
    return src.length - 1
  }
  if (c === '/' && REGEX_ALLOWED_PREV.has(prev)) {  // regex literal
    let j = i + 1
    let inClass = false
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue }
      if (src[j] === '\n') return -1                // not a regex after all
      if (src[j] === '[') inClass = true
      else if (src[j] === ']') inClass = false
      else if (src[j] === '/' && !inClass) {
        while (j + 1 < src.length && /[a-z]/.test(src[j + 1])) j++
        return j
      }
      j++
    }
    return -1
  }
  return -1
}

/** Walk from an opening paren to its match, skipping strings, comments, regexes. */
function matchParen(src, openIdx) {
  let depth = 0
  let prev = ''
  for (let i = openIdx; i < src.length; i++) {
    const skipped = skipLiteral(src, i, prev)
    if (skipped !== -1) { i = skipped; prev = 'x'; continue }

    const c = src[i]
    if (c === '(') depth++
    else if (c === ')') {
      depth--
      if (depth === 0) return i
    }
    if (!/\s/.test(c)) prev = c
    else if (c === '\n') prev = '\n'
  }
  return -1
}

/** Split a call's argument text on top-level commas (same skipping rules). */
function topLevelSplit(src) {
  const parts = []
  let depth = 0
  let start = 0
  let prev = ''
  for (let i = 0; i < src.length; i++) {
    const skipped = skipLiteral(src, i, prev)
    if (skipped !== -1) { i = skipped; prev = 'x'; continue }

    const c = src[i]
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) { parts.push(src.slice(start, i)); start = i + 1 }

    if (!/\s/.test(c)) prev = c
    else if (c === '\n') prev = '\n'
  }
  parts.push(src.slice(start))
  return parts
}

/** Collect the contiguous // comment block immediately above `index`. */
function bannerAbove(src, index) {
  const before = src.slice(0, index).split('\n')
  const lines = []
  for (let i = before.length - 2; i >= 0; i--) {
    const line = before[i].trim()
    if (line === '') { if (lines.length) break; continue }
    if (!line.startsWith('//')) break
    lines.unshift(line.replace(/^\/+\s?/, '').trim())
  }
  return lines
    .filter(l => l && !/^[-=─_]{3,}$/.test(l))
    .filter(l => !/^(GET|POST|PUT|PATCH|DELETE)\s+\/api\//i.test(l))
}

// ── Route discovery ─────────────────────────────────────────────────────────

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, acc)
    else if (entry.name === 'route.ts') acc.push(full)
  }
  return acc
}

/** src/app/api/v1/suspects/[id]/warrants/route.ts → /suspects/{id}/warrants */
function urlPathOf(file) {
  const rel = path.relative(API_ROOT, path.dirname(file)).split(path.sep).join('/')
  const segments = rel === '' ? [] : rel.split('/')
  return '/' + segments.map(s => (s.startsWith('[') ? `{${s.slice(1, -1).replace(/^\.\.\./, '')}}` : s)).join('/')
}

function tagOf(urlPath) {
  const first = urlPath.split('/').filter(Boolean)[0]
  return first ? first.replace(/[{}]/g, '') : 'root'
}

// ── Per-method extraction ───────────────────────────────────────────────────

/**
 * Status codes this handler actually returns.
 *
 * The generator used to attach a fixed 400/401/403/500 set to every operation,
 * which documented failures that could not happen and omitted the 404s, 409s and
 * 415s that could. `body` is the handler source only, so a GET no longer inherits
 * the POST's codes from the same file.
 */
function extractStatusCodes(body, isPublic) {
  const codes = new Set()
  for (const m of body.matchAll(/apiError\s*\([^;]*?,\s*(\d{3})\s*\)/g)) codes.add(Number(m[1]))
  for (const m of body.matchAll(/status:\s*(\d{3})\s*\}/g)) codes.add(Number(m[1]))
  for (const m of body.matchAll(/apiError\s*\(\s*[a-zA-Z_.]+\.status\s*\)/g)) { codes.add(403); codes.add(503) }
  // Success codes: apiSuccess(data, 201) / NextResponse.json(x, { status: 201 })
  const success = new Set()
  for (const m of body.matchAll(/apiSuccess\s*\([\s\S]*?,\s*(20\d)\s*\)/g)) success.add(Number(m[1]))
  for (const c of success) codes.delete(c)
  // Auth is enforced by withAuth before the handler runs, so 401 is universal on
  // guarded routes and never appears in the handler body itself.
  if (!isPublic) codes.add(401)
  return { errors: [...codes].sort((a, b) => a - b), success: [...success].sort() }
}

function extractQueryParams(body) {
  const names = new Set()
  const re = /searchParams\.get\(\s*['"]([^'"]+)['"]\s*\)/g
  let m
  while ((m = re.exec(body))) names.add(m[1])
  if (/getPagination\s*\(/.test(body)) { names.add('page'); names.add('page_size') }
  return [...names]
}

function extractBodyFields(body) {
  if (!/await\s+req\.json\(\)/.test(body)) return null
  const names = new Set()

  // const { a, b: c = 1, d } = body   /  = await req.json()
  const destructure = /(?:const|let)\s*\{([^}]+)\}\s*=\s*(?:body|await\s+req\.json\(\))/g
  let m
  while ((m = destructure.exec(body))) {
    for (const raw of m[1].split(',')) {
      const name = raw.split(':')[0].split('=')[0].trim().replace(/^\.\.\./, '')
      if (/^[A-Za-z_]\w*$/.test(name)) names.add(name)
    }
  }

  // body.fieldName
  const dotted = /\bbody\.([A-Za-z_]\w*)/g
  while ((m = dotted.exec(body))) names.add(m[1])

  return [...names]
}

function parseFile(file) {
  const src = fs.readFileSync(file, 'utf8')
  const urlPath = urlPathOf(file)
  const operations = []

  // 1. withAuth-wrapped handlers (the overwhelming majority)
  const guarded = new RegExp(`export\\s+const\\s+(${METHODS.join('|')})\\s*=\\s*withAuth\\s*\\(`, 'g')
  const seen = new Set()
  let m
  while ((m = guarded.exec(src))) {
    const method = m[1]
    const openIdx = src.indexOf('(', m.index + m[0].length - 1)
    const closeIdx = matchParen(src, openIdx)
    if (closeIdx === -1) {
      console.warn(`  ! unbalanced withAuth( in ${path.relative(WEB_ROOT, file)} (${method})`)
      continue
    }
    const args = src.slice(openIdx + 1, closeIdx)
    const parts = topLevelSplit(args)
    const last = parts.length > 1 ? parts[parts.length - 1].trim() : ''
    const permMatch = last.match(/^(['"])(.+?)\1$/)

    seen.add(method)
    operations.push({
      method,
      permission: permMatch ? permMatch[2] : null,
      public: false,
      banner: bannerAbove(src, m.index),
      query: extractQueryParams(args),
      bodyFields: extractBodyFields(args),
      codes: extractStatusCodes(args, false),
    })
  }

  // 2. Unguarded exports (public endpoints such as /auth/login)
  const bare = new RegExp(
    `export\\s+(?:const\\s+(${METHODS.join('|')})\\s*=|async\\s+function\\s+(${METHODS.join('|')})\\b)`,
    'g'
  )
  while ((m = bare.exec(src))) {
    const method = m[1] || m[2]
    if (seen.has(method)) continue
    seen.add(method)
    const tail = src.slice(m.index)
    operations.push({
      method,
      permission: null,
      public: true,
      banner: bannerAbove(src, m.index),
      query: extractQueryParams(tail),
      bodyFields: extractBodyFields(tail),
      codes: extractStatusCodes(tail, true),
    })
  }

  return { urlPath, operations }
}

// ── Spec assembly ───────────────────────────────────────────────────────────

/** Tag order and copy. Tags not listed here fall back to a bare name. */
const TAG_INFO = {
  auth: 'Sign-in, token refresh and sign-out. Start here: every other endpoint needs the token this returns.',
  dashboard: 'Cross-module counters for the landing dashboards.',
  suspects: 'Persons of interest — the central identity records the rest of the system links to.',
  cases: 'Investigation cases, their reports and their suspect rosters.',
  intelligence: 'The central intelligence feed: observations from all eight source channels.',
  alerts: 'Dispatched alerts, acknowledgement and cross-institution forwarding.',
  corrections: 'Rwanda Correctional Service — custody records, population statistics and the custody activity feed.',
  warrants: 'Judicial warrants issued against suspects.',
  'ai-intelligence': 'Crime-pattern analysis: hotspot predictions, narrative insights and accuracy feedback.',
  'field-reports': 'Incident reports filed by officers in the field, with media upload and assignment.',
  patrol: 'Field screening — national ID checks, person screening, officer verification and community reports.',
  border: 'Border post traveller verification and its audit log.',
  location: 'Geolocated sighting history. Gated by a dedicated location permission tier.',
  geo: 'Geocoding and routing helpers backed by an upstream provider.',
  team: 'Institution roster with live per-officer caseload.',
  search: 'Federated search across suspects, cases and events.',
  audit: 'The append-only audit trail — every read, write and refused access.',
  siem: 'Security monitoring events raised by detection rules.',
  policies: 'Mandatory policy acceptance for the signed-in officer.',
  partners: 'International partner agencies for cross-border queries.',
  infrastructure: 'CCTV edge camera nodes.',
  admin: 'Administrator portal: users, sessions, permissions, system controls, lockdown and analytics.',
  openapi: 'This specification.',
}

const RESPONSE_REFS = {
  400: '#/components/responses/BadRequest',
  401: '#/components/responses/Unauthorized',
  403: '#/components/responses/Forbidden',
  404: '#/components/responses/NotFound',
  409: '#/components/responses/Conflict',
  413: '#/components/responses/PayloadTooLarge',
  415: '#/components/responses/UnsupportedMediaType',
  422: '#/components/responses/ValidationError',
  500: '#/components/responses/ServerError',
  502: '#/components/responses/BadGateway',
  503: '#/components/responses/ServiceUnavailable',
}

/** Guess a query parameter schema from its name when the overlay is silent. */
function inferQuerySchema(name) {
  if (/^(page|page_size|limit|offset|days|hours)$/.test(name)) return { type: 'integer' }
  if (/^(is_|has_|requires_|criminal_record_found|alert_generated|active|reviewed|cleared|force|mandatory)/.test(name)) {
    return { type: 'boolean' }
  }
  if (/(_id)$/.test(name)) return { type: 'string', format: 'uuid' }
  if (/^(since|from|to|before|after)$/.test(name)) return { type: 'string', format: 'date-time' }
  return { type: 'string' }
}

function jsonContent(schema, example) {
  const media = { schema }
  if (example !== undefined) media.example = example
  return { 'application/json': media }
}

function build(routes) {
  const paths = {}
  const tags = new Set()
  const documentedKeys = new Set()
  let opCount = 0
  let publicCount = 0
  let docCount = 0
  const undocumented = []
  const permissions = new Set()

  for (const { urlPath, operations } of routes.sort((a, b) => a.urlPath.localeCompare(b.urlPath))) {
    if (!operations.length) continue
    const tag = tagOf(urlPath)
    tags.add(tag)
    paths[urlPath] = paths[urlPath] || {}

    for (const op of operations) {
      opCount++
      if (op.public) publicCount++
      if (op.permission) permissions.add(op.permission)

      const key = `${op.method} ${urlPath}`
      const doc = DOCS[key]
      if (doc) { docCount++; documentedKeys.add(key) } else { undocumented.push(key) }

      // ── Parameters ───────────────────────────────────────────────────────
      const docParams = doc?.params ?? {}
      const pathParams = [...urlPath.matchAll(/\{(\w+)\}/g)].map(x => {
        const spec = docParams[x[1]]
        const described = typeof spec === 'string' ? { description: spec } : (spec ?? {})
        return {
          name: x[1],
          in: 'path',
          required: true,
          description: described.description ?? `Identifier of the target record.`,
          schema: described.schema ?? { type: 'string', format: 'uuid' },
          example: described.example ?? '3f7c1e94-2a5b-4d18-9c3e-6b0a71d24f85',
        }
      })

      // Query parameters the code reads, plus any the overlay documents that the
      // scanner cannot see (aliases handled inside helpers, for example).
      const queryNames = [...new Set([
        ...op.query,
        ...Object.keys(docParams).filter(n => !urlPath.includes(`{${n}}`)),
      ])].sort()

      const queryParams = queryNames.map(name => {
        const spec = docParams[name]
        const described = typeof spec === 'string' ? { description: spec } : (spec ?? {})
        const param = {
          name,
          in: 'query',
          required: false,
          description: described.description ?? `Filter by ${name.replace(/_/g, ' ')}.`,
          schema: described.schema ?? inferQuerySchema(name),
        }
        if (described.example !== undefined) param.example = described.example
        return param
      })

      const parameters = [...pathParams, ...queryParams]

      // ── Description ──────────────────────────────────────────────────────
      const access = op.permission
        ? `**Authentication:** Bearer token required. **Permission:** \`${op.permission}\`.`
        : op.public
        ? '**Authentication:** none — this is a public endpoint.'
        : '**Authentication:** Bearer token required. No specific permission beyond a valid session.'

      const description = [access, doc?.description ?? op.banner.join(' ')]
        .filter(Boolean)
        .join('\n\n')

      // ── Responses ────────────────────────────────────────────────────────
      const responses = {}
      const docResponses = doc?.responses ?? {}
      const successCodes = op.codes.success.length ? op.codes.success : [200]

      for (const code of successCodes) {
        const d = docResponses[code] ?? docResponses[String(code)]
        responses[code] = {
          description: d?.description ?? 'Success.',
          content: jsonContent(d?.schema ?? { type: 'object' }, d?.example),
        }
      }
      // A documented success code the scanner did not spot (e.g. the idempotent
      // 200 alongside a 201) is still worth publishing.
      for (const code of Object.keys(docResponses)) {
        if (Number(code) < 300 && !responses[code]) {
          const d = docResponses[code]
          responses[code] = {
            description: d.description,
            content: jsonContent(d.schema ?? { type: 'object' }, d.example),
          }
        }
      }

      const errorCodes = [...new Set([
        ...op.codes.errors,
        ...Object.keys(docResponses).map(Number).filter(c => c >= 400),
      ])].sort((a, b) => a - b)

      for (const code of errorCodes) {
        const d = docResponses[code] ?? docResponses[String(code)]
        if (d?.description) {
          responses[code] = {
            description: d.description,
            content: jsonContent({ $ref: '#/components/schemas/Error' }),
          }
        } else if (RESPONSE_REFS[code]) {
          responses[code] = { $ref: RESPONSE_REFS[code] }
        }
      }

      // ── Operation ────────────────────────────────────────────────────────
      const operation = {
        tags: [tag],
        summary: doc?.summary ?? op.banner[0] ?? `${op.method} ${urlPath}`,
        description,
        operationId: `${op.method.toLowerCase()}${urlPath.replace(/[/{}-]/g, '_')}`,
        parameters: parameters.length ? parameters : undefined,
        security: op.public ? [] : [{ bearerAuth: [] }],
        responses,
      }
      if (doc?.deprecated) operation.deprecated = true
      if (op.permission) operation['x-required-permission'] = op.permission

      // ── Request body ─────────────────────────────────────────────────────
      if (doc?.body) {
        const b = doc.body
        const contentType = b.contentType ?? 'application/json'
        const schema = {
          type: 'object',
          properties: b.properties ?? {},
          ...(b.required?.length ? { required: b.required } : {}),
        }
        const media = { schema }
        if (b.example !== undefined) media.example = b.example
        operation.requestBody = {
          required: (b.required?.length ?? 0) > 0,
          description: b.description,
          content: { [contentType]: media },
        }
      } else if (op.bodyFields && !doc) {
        // Only fall back for operations the overlay does not cover. A documented
        // operation that declares no `body` genuinely takes none — trust it over
        // the scanner, which cannot tell an optional body from a required one.
        // Undocumented body: publish the field names the handler reads rather
        // than an opaque object, and say so.
        const properties = {}
        for (const f of op.bodyFields) properties[f] = { type: 'string' }
        operation.requestBody = {
          required: true,
          description: 'Field names detected in the handler. Types are not yet documented for this endpoint.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: Object.keys(properties).length ? properties : undefined,
                additionalProperties: true,
              },
            },
          },
        }
      }

      paths[urlPath][op.method.toLowerCase()] = operation
    }
  }

  // Documentation describing an endpoint that no longer exists is drift.
  const orphaned = Object.keys(DOCS).filter(k => !documentedKeys.has(k))

  const errorResponse = desc => ({
    description: desc,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  })

  return {
    spec: {
      openapi: '3.0.3',
      info: {
        title: 'Sentinel API',
        version: '3.0.0',
        description: [
          '**Classification: RESTRICTED — Authorized Personnel Only.**',
          '',
          'The backend API for Sentinel, the national intelligence platform: a shared',
          'intelligence surface across NISS, RNP, RIB, RDF, RCS and the village-leader',
          'community reporting network.',
          '',
          '## Getting a token',
          '1. `POST /auth/login` with your **badge number** and password. Note that the',
          '   login identifier is a badge number, not an email address.',
          '2. The response carries `access_token`, `refresh_token` and your role,',
          '   institution and clearance.',
          '3. Send `Authorization: Bearer <access_token>` on every other endpoint.',
          '4. `POST /auth/refresh` rotates the pair before the access token expires.',
          '   Refresh tokens are single use.',
          '',
          '## Trying an endpoint here',
          'Press **Authorize** and paste your `access_token`, then use **Try it out** on',
          'any operation. Requests from this page go to the live API and are subject to',
          'exactly the same permission, clearance and audit rules as the main UI —',
          'nothing here is a sandbox.',
          '',
          '## How access is decided',
          'Three independent checks run on every request, in this order:',
          '',
          '- **Authentication** — a valid, unexpired, unrevoked bearer token.',
          '- **Permission** — the operation\'s `x-required-permission`, granted per role',
          '  in `src/lib/rbac.ts`. Failing this returns `403`.',
          '- **Clearance and ownership** — classified records (suspects, cases,',
          '  intelligence events) are filtered to your clearance level, and cases are',
          '  additionally scoped to your own institution unless you are NISS or RNP.',
          '  Listings silently omit what you may not see; asking for such a record',
          '  directly by id returns `403` and writes the refusal to the audit log.',
          '',
          '## Conventions',
          '- **Errors** always return `{ "error": string, "timestamp": string }`.',
          '- **Lists** return `{ <items>, total, page, page_size }`. `total` counts rows',
          '  matching your filters *after* clearance scoping, so it is safe to display.',
          '- **Paging** accepts `page` + `page_size` (max 200); `limit` and `offset` are',
          '  accepted as aliases.',
          '- **Deletes** are soft wherever a record has evidential value — cases are',
          '  archived, suspects flagged, inmates released. Nothing is physically removed.',
          '',
          'Generated from the route handlers in `src/app/api/v1/` by',
          '`scripts/generate-openapi.js`. Do not edit the JSON by hand — change the route',
          'or `scripts/openapi-operations.js` and re-run the script.',
        ].join('\n'),
        contact: { name: 'Sentinel Platform Team' },
      },
      servers: [
        { url: '/api/v1', description: 'This host' },
        { url: 'http://localhost:3000/api/v1', description: 'Local development' },
      ],
      tags: [...tags].sort().map(name => ({
        name,
        ...(TAG_INFO[name] ? { description: TAG_INFO[name] } : {}),
      })),
      paths,
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
            description:
              'JWT access token from `POST /auth/login`. Press **Authorize** and paste ' +
              'the raw token — Swagger UI adds the `Bearer ` prefix for you.',
          },
        },
        schemas,
        responses: {
          BadRequest: errorResponse('The request was rejected — a required field is missing, malformed, or failed validation.'),
          Unauthorized: errorResponse('No bearer token was supplied, or it is invalid, expired or revoked.'),
          Forbidden: errorResponse('Authenticated, but your role lacks the required permission, or the record is above your clearance or belongs to another institution.'),
          NotFound: errorResponse('No record exists with the supplied identifier.'),
          Conflict: errorResponse('The request conflicts with the current state of the record.'),
          PayloadTooLarge: errorResponse('The uploaded file exceeds the maximum permitted size.'),
          UnsupportedMediaType: errorResponse('The uploaded file type is not accepted by this endpoint.'),
          ValidationError: errorResponse('The request body was well-formed but semantically invalid.'),
          ServerError: errorResponse('An unexpected server error. The details are logged server-side and deliberately not returned.'),
          BadGateway: errorResponse('An upstream provider (geocoding, routing) failed or timed out.'),
          ServiceUnavailable: errorResponse('The system, your institution, or this service has been locked by an administrator.'),
        },
      },
      security: [{ bearerAuth: [] }],
    },
    stats: {
      opCount, publicCount, docCount,
      undocumented, orphaned,
      permissions: [...permissions].sort(),
      pathCount: Object.keys(paths).length,
      tagCount: tags.size,
      schemaCount: Object.keys(schemas).length,
    },
  }
}

// ── Main ────────────────────────────────────────────────────────────────────

function main() {
  if (!fs.existsSync(API_ROOT)) {
    console.error(`API root not found: ${API_ROOT}`)
    process.exit(1)
  }

  const files = walk(API_ROOT)
  console.log(`Scanning ${files.length} route files under src/app/api/v1 …`)

  const routes = files.map(parseFile)
  const empty = routes.filter(r => !r.operations.length)
  for (const r of empty) console.warn(`  ! no HTTP exports detected: ${r.urlPath}`)

  const { spec, stats } = build(routes)

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true })
  fs.writeFileSync(OUT_FILE, JSON.stringify(spec, null, 2) + '\n', 'utf8')

  const pct = stats.opCount ? Math.round((stats.docCount / stats.opCount) * 100) : 0
  console.log(`\n  paths          ${stats.pathCount}`)
  console.log(`  operations     ${stats.opCount} (${stats.publicCount} public)`)
  console.log(`  documented     ${stats.docCount}/${stats.opCount} (${pct}%)`)
  console.log(`  tags           ${stats.tagCount}`)
  console.log(`  schemas        ${stats.schemaCount}`)
  console.log(`  permissions    ${stats.permissions.length} distinct`)

  if (stats.undocumented.length) {
    console.log(`\n  ${stats.undocumented.length} operation(s) with no entry in openapi-operations.js:`)
    for (const k of stats.undocumented) console.log(`    - ${k}`)
  }

  if (stats.orphaned.length) {
    console.error(`\n  DRIFT: ${stats.orphaned.length} documented operation(s) no longer exist in the code:`)
    for (const k of stats.orphaned) console.error(`    - ${k}`)
    console.error('\n  Remove or correct these entries in scripts/openapi-operations.js.')
    process.exitCode = 1
  }

  console.log(`\nWrote ${path.relative(WEB_ROOT, OUT_FILE)}`)
}

main()
