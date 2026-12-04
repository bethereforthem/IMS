#!/usr/bin/env node
/**
 * validate-openapi.js — structural checks on the generated spec.
 *
 * Catches what Swagger UI would show as a silently blank panel: a `$ref` to a
 * component that does not exist, an operation with no responses, a duplicate
 * operationId, a tag used but never declared.
 *
 *   node scripts/validate-openapi.js
 */
const path = require('path')
const spec = require('../src/generated/openapi.json')

let errors = 0
let warnings = 0
const err = m => { errors++; console.error(`  ERROR   ${m}`) }
const warn = m => { warnings++; console.warn(`  WARN    ${m}`) }

// ── Every $ref resolves ─────────────────────────────────────────────────────
function resolve(ref) {
  if (!ref.startsWith('#/')) return false
  let node = spec
  for (const seg of ref.slice(2).split('/')) {
    node = node?.[seg.replace(/~1/g, '/').replace(/~0/g, '~')]
    if (node === undefined) return false
  }
  return true
}

const refs = []
;(function collect(node, trail) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) return node.forEach((v, i) => collect(v, `${trail}[${i}]`))
  for (const [k, v] of Object.entries(node)) {
    if (k === '$ref' && typeof v === 'string') refs.push({ ref: v, trail })
    else collect(v, `${trail}.${k}`)
  }
})(spec, '')

for (const { ref, trail } of refs) {
  if (!resolve(ref)) err(`broken $ref "${ref}" at ${trail}`)
}

// ── Structure ───────────────────────────────────────────────────────────────
if (spec.openapi !== '3.0.3') err(`unexpected openapi version: ${spec.openapi}`)
if (!spec.info?.title) err('info.title missing')
if (!spec.info?.version) err('info.version missing')
if (!spec.components?.securitySchemes?.bearerAuth) err('bearerAuth security scheme missing')

const declaredTags = new Set((spec.tags ?? []).map(t => t.name))
const usedTags = new Set()
const operationIds = new Map()
let opCount = 0
let bodyCount = 0
let exampleCount = 0

for (const [urlPath, methods] of Object.entries(spec.paths ?? {})) {
  const pathParamNames = [...urlPath.matchAll(/\{(\w+)\}/g)].map(m => m[1])

  for (const [method, op] of Object.entries(methods)) {
    opCount++
    const where = `${method.toUpperCase()} ${urlPath}`

    if (!op.summary) err(`${where}: no summary`)
    if (!op.description) err(`${where}: no description`)
    if (/^(GET|POST|PUT|PATCH|DELETE) \//.test(op.summary ?? '')) {
      warn(`${where}: summary is just the method and path — "${op.summary}"`)
    }

    for (const t of op.tags ?? []) usedTags.add(t)
    if (!op.tags?.length) err(`${where}: no tag`)

    if (op.operationId) {
      if (operationIds.has(op.operationId)) {
        err(`${where}: duplicate operationId "${op.operationId}" (also ${operationIds.get(op.operationId)})`)
      }
      operationIds.set(op.operationId, where)
    } else err(`${where}: no operationId`)

    // Responses
    const codes = Object.keys(op.responses ?? {})
    if (!codes.length) err(`${where}: no responses documented`)
    if (!codes.some(c => Number(c) >= 200 && Number(c) < 300)) err(`${where}: no success response`)
    for (const [code, res] of Object.entries(op.responses ?? {})) {
      if (res.$ref) continue
      if (!res.description) err(`${where}: response ${code} has no description`)
    }

    // Authenticated operations must carry the security requirement, public ones
    // must explicitly opt out with an empty array.
    if (op.security === undefined) err(`${where}: security not declared`)

    // Every declared path parameter must be documented
    for (const name of pathParamNames) {
      const found = (op.parameters ?? []).some(p => p.in === 'path' && p.name === name)
      if (!found) err(`${where}: path parameter {${name}} is not documented`)
    }
    for (const p of op.parameters ?? []) {
      if (!p.description) warn(`${where}: parameter "${p.name}" has no description`)
      if (!p.schema && !p.$ref) err(`${where}: parameter "${p.name}" has no schema`)
      if (p.in === 'path' && p.required !== true) err(`${where}: path parameter "${p.name}" must be required`)
    }

    // Request bodies
    if (op.requestBody) {
      bodyCount++
      const content = op.requestBody.content ?? {}
      if (!Object.keys(content).length) err(`${where}: requestBody has no content`)
      for (const [ct, media] of Object.entries(content)) {
        if (!media.schema) err(`${where}: requestBody ${ct} has no schema`)
        if (media.example !== undefined) exampleCount++
        const props = media.schema?.properties ?? {}
        for (const req of media.schema?.required ?? []) {
          if (!(req in props)) err(`${where}: required field "${req}" is not among the documented properties`)
        }
      }
    }
  }
}

for (const t of usedTags) if (!declaredTags.has(t)) err(`tag "${t}" is used but not declared in spec.tags`)
for (const t of declaredTags) if (!usedTags.has(t)) warn(`tag "${t}" is declared but unused`)
for (const t of spec.tags ?? []) if (!t.description) warn(`tag "${t.name}" has no description`)

// ── Schemas ─────────────────────────────────────────────────────────────────
const schemaNames = Object.keys(spec.components?.schemas ?? {})
const referenced = new Set(
  refs.filter(r => r.ref.startsWith('#/components/schemas/')).map(r => r.ref.split('/').pop())
)
for (const name of schemaNames) {
  if (!referenced.has(name)) warn(`schema "${name}" is defined but never referenced`)
}

// ── Report ──────────────────────────────────────────────────────────────────
console.log(`\nValidated ${path.relative(process.cwd(), require.resolve('../src/generated/openapi.json'))}`)
console.log(`  operations        ${opCount}`)
console.log(`  $refs checked     ${refs.length}`)
console.log(`  schemas           ${schemaNames.length}`)
console.log(`  request bodies    ${bodyCount} (${exampleCount} with examples)`)
console.log(`  tags              ${declaredTags.size}`)
console.log(`\n  errors ${errors}, warnings ${warnings}`)

process.exit(errors > 0 ? 1 : 0)
