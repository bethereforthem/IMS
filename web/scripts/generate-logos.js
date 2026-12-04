#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * generate-logos.js — publish the institution crests into web/public/logos/.
 *
 *   node scripts/generate-logos.js          copy + write the manifest
 *   node scripts/generate-logos.js --check  report only, write nothing
 *
 * Source: <repo>/IMS logos/   (outside web/, so Next cannot serve it directly)
 * Output: web/public/logos/<key>.<ext>      served at /logos/<key>.<ext>
 *         web/src/generated/logo-manifest.json
 *
 * Why this exists rather than a hardcoded path per institution:
 *
 * The source filenames are inconsistent and human-maintained —
 * "NISS logo.png", "RCS-LOGO.png", "RNP_logo-removebg-preview.png",
 * "Symbol of Rwanda.jpg". A lookup like `${institution} logo.png` breaks on four
 * of the seven. This matches on the institution TOKEN inside the filename
 * instead, so the folder can be reorganised, files can be renamed, and a crest
 * can be replaced with a better copy without anyone touching TypeScript.
 *
 * Everything it decides is reported. An institution with no crest is listed as
 * missing rather than silently omitted, because the header falls back to a
 * wordmark and a silent fallback looks like a rendering bug.
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const SRC = path.join(ROOT, 'IMS logos')
const OUT_DIR = path.join(__dirname, '..', 'public', 'logos')
const MANIFEST = path.join(__dirname, '..', 'src', 'generated', 'logo-manifest.json')

const CHECK_ONLY = process.argv.includes('--check')

// Matched in order, first hit wins. `rwanda` is checked FIRST: the national
// crest is "Symbol of Rwanda.jpg", and several institution crests spell out
// "Rwanda National Police" / "Rwanda Investigation Bureau" in their own
// filenames. Matching `rwanda` last would be fine today, but matching it first
// on the distinctive `symbol` token is what actually makes it unambiguous.
const RULES = [
  { key: 'rwanda',         tokens: ['symbolofrwanda', 'coatofarms', 'symbol'] },
  { key: 'NISS',           tokens: ['niss'] },
  { key: 'RNP',            tokens: ['rnp', 'nationalpolice'] },
  { key: 'RIB',            tokens: ['rib', 'investigationbureau'] },
  { key: 'RDF',            tokens: ['rdf', 'defenceforce', 'defenseforce'] },
  { key: 'RCS',            tokens: ['rcs', 'correctionalservice'] },
  { key: 'VILLAGE_LEADER', tokens: ['village', 'umudugudu'] },
  // The INTERPOL liaison desk's institution is INTERNATIONAL in the database
  // enum, so the key is INTERNATIONAL while the filename says Interpol. Matching
  // on both keeps either naming working.
  { key: 'INTERNATIONAL',  tokens: ['interpol', 'international'] },
]

// Every institution the app can resolve a user into (see src/lib/rbac.ts
// institutionForRole). SYSTEM has no crest of its own and is expected to fall
// back to the national symbol.
const INSTITUTIONS = ['NISS', 'RNP', 'RIB', 'RDF', 'RCS', 'VILLAGE_LEADER', 'INTERNATIONAL']

const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '')

function classify(filename) {
  const stem = norm(path.basename(filename, path.extname(filename)))
  for (const rule of RULES) {
    if (rule.tokens.some(t => stem.includes(t))) return rule.key
  }
  return null
}

function main() {
  if (!fs.existsSync(SRC)) {
    console.error(`No logo source directory at ${SRC}`)
    process.exit(1)
  }

  const files = fs.readdirSync(SRC).filter(f => /\.(png|jpe?g|svg|webp)$/i.test(f))
  const assigned = new Map()   // key -> {file, ext}
  const collisions = []
  const unmatched = []

  for (const file of files.sort()) {
    const key = classify(file)
    if (!key) { unmatched.push(file); continue }
    if (assigned.has(key)) { collisions.push({ key, kept: assigned.get(key).file, ignored: file }); continue }
    assigned.set(key, { file, ext: path.extname(file).toLowerCase() })
  }

  console.log(`Source: ${SRC}`)
  console.log(`${files.length} image file(s), ${assigned.size} matched\n`)

  const manifest = { generated_from: 'IMS logos/', logos: {}, missing: [], warnings: [] }

  if (!CHECK_ONLY) fs.mkdirSync(OUT_DIR, { recursive: true })

  for (const [key, { file, ext }] of [...assigned].sort()) {
    const outName = `${key.toLowerCase()}${ext}`
    const srcPath = path.join(SRC, file)
    const bytes = fs.statSync(srcPath).size

    if (!CHECK_ONLY) fs.copyFileSync(srcPath, path.join(OUT_DIR, outName))

    manifest.logos[key] = { src: `/logos/${outName}`, source_file: file, bytes }
    console.log(`  ${key.padEnd(16)} ${file.padEnd(34)} -> /logos/${outName}`)

    // A JPEG cannot carry transparency. These crests are placed on a literal
    // white tile in the header for exactly this reason (see lib/branding.ts),
    // but it is still worth saying out loud — a JPEG exported from a
    // transparent source usually has a checkerboard baked into the pixels.
    if (/\.jpe?g$/.test(ext)) {
      const w = `${file}: JPEG has no alpha channel — if it was exported from a transparent source, the transparency checkerboard is now real pixels. Prefer PNG or SVG.`
      manifest.warnings.push(w)
    }
    if (bytes > 250_000) {
      manifest.warnings.push(
        `${file}: ${(bytes / 1024).toFixed(0)} KB is large for a header crest rendered at ~40px. Consider an SVG or a downscaled PNG.`
      )
    }
  }

  for (const inst of INSTITUTIONS) {
    if (!assigned.has(inst)) {
      manifest.missing.push(inst)
      console.log(`  ${inst.padEnd(16)} (no crest — header falls back to a wordmark)`)
    }
  }
  if (!assigned.has('rwanda')) {
    manifest.missing.push('rwanda')
    console.log(`  ${'rwanda'.padEnd(16)} MISSING — the national symbol appears for every user`)
  }

  for (const c of collisions) {
    const w = `${c.key}: two files matched, kept "${c.kept}", ignored "${c.ignored}"`
    manifest.warnings.push(w)
  }
  for (const f of unmatched) {
    const w = `"${f}" matched no institution and was not published`
    manifest.warnings.push(w)
  }

  if (manifest.warnings.length) {
    console.log('\nWarnings:')
    for (const w of manifest.warnings) console.log(`  - ${w}`)
  }

  if (!CHECK_ONLY) {
    fs.mkdirSync(path.dirname(MANIFEST), { recursive: true })
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n')
    console.log(`\nWrote ${path.relative(ROOT, MANIFEST)}`)
    console.log(`Published ${assigned.size} file(s) to ${path.relative(ROOT, OUT_DIR)}`)
  }

  // A missing national symbol is not fatal — the header degrades — but it is
  // visible to every user of every institution, so it must not pass quietly.
  if (manifest.missing.includes('rwanda')) {
    console.error('\nERROR: the national symbol is missing; every header will show a fallback.')
    process.exit(1)
  }
}

main()
