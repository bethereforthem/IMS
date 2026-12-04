#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * fix-crest-alpha.js — give a crest a real alpha channel.
 *
 *   node web/scripts/fix-crest-alpha.js "IMS logos/Interpol logo.webp"
 *   node web/scripts/fix-crest-alpha.js <file> --check     # report only
 *   node web/scripts/fix-crest-alpha.js <file> -o out.png
 *
 * The header renders crests as artwork alone — no white tile behind them (see
 * lib/branding.ts and verify-header.js, which asserts the tile's absence). That
 * only holds if the file itself carries transparency. Stock-site downloads
 * routinely do not: they ship the emblem over a *drawn* checkerboard, alternating
 * light squares baked into real pixels, which looks like transparency in a
 * thumbnail and becomes a grey plate the moment it lands on the dark header.
 * Both the Rwandan coat of arms and the INTERPOL crest arrived this way.
 *
 * Method: flood-fill inward from the border across light pixels only.
 * Connectivity is the whole trick — white *inside* the emblem (a globe, the
 * counters of letters) is enclosed by darker outlines, so the flood cannot reach
 * it and it stays opaque. Deleting every light pixel instead would hollow the
 * emblem out, which is the mistake this exists to avoid.
 *
 * It also reports enclosed light regions it deliberately kept. If one of those
 * is itself chequered, that area was meant to be transparent and the emblem will
 * show grey squares inside it — the one failure this method cannot fix alone.
 */
const fs = require('fs')
const path = require('path')
const sharp = require('sharp')

// Checker squares sit at ~255 and ~231; emblem ink is far darker. 205 clears
// both without being delicate.
const LIGHT = 205

async function main() {
  const args = process.argv.slice(2)
  const src = args.find(a => !a.startsWith('-'))
  const checkOnly = args.includes('--check')
  const oIdx = args.indexOf('-o')
  if (!src) {
    console.error('usage: node scripts/fix-crest-alpha.js <image> [--check] [-o out.png]')
    process.exit(1)
  }
  const srcPath = path.isAbsolute(src) ? src : path.resolve(process.cwd(), src)
  if (!fs.existsSync(srcPath)) {
    console.error(`no such file: ${srcPath}`)
    process.exit(1)
  }
  const out = oIdx >= 0 ? args[oIdx + 1] : srcPath.replace(/\.[^.]+$/, '.png')

  const meta = await sharp(srcPath).metadata()
  const { data, info } = await sharp(srcPath).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info
  const total = w * h
  const isLight = i => data[i] >= LIGHT && data[i + 1] >= LIGHT && data[i + 2] >= LIGHT

  console.log(`${path.basename(srcPath)} — ${w}x${h}, ${meta.channels} channels, hasAlpha=${meta.hasAlpha}`)

  const bg = new Uint8Array(total)
  const q = []
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const p = y * w + x
    if (bg[p] || !isLight(p * 4)) return
    bg[p] = 1
    q.push(p)
  }
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1) }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y) }
  for (let i = 0; i < q.length; i++) {
    const p = q[i], x = p % w, y = (p - x) / w
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1)
  }

  // An emblem is not a solid disc: the gaps between a laurel wreath and its ring
  // are background too, but they are enclosed, so the border flood never reaches
  // them. Leaving them opaque puts grey checker squares *inside* the crest.
  //
  // Enclosed light regions are therefore classified rather than assumed. A drawn
  // checkerboard alternates two tones (~255 and ~231); genuine white artwork is
  // one flat tone. A region carrying a real share of both is background and is
  // cleared; a uniform one is lettering or a highlight and is kept.
  let enclosedCleared = 0, regionsCleared = 0, regionsKept = 0
  const seen = new Uint8Array(total)
  for (let start = 0; start < total; start++) {
    if (bg[start] || seen[start] || !isLight(start * 4)) continue
    const region = []
    const stack = [start]
    seen[start] = 1
    let light = 0, dark = 0
    while (stack.length) {
      const p = stack.pop()
      region.push(p)
      const v = data[p * 4]
      if (v >= 250) light++
      else if (v >= 225 && v <= 240) dark++
      const x = p % w, y = (p - x) / w
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const np = ny * w + nx
        if (seen[np] || bg[np] || !isLight(np * 4)) continue
        seen[np] = 1
        stack.push(np)
      }
    }
    // Both tones well represented => a drawn checkerboard, not artwork.
    const minor = Math.min(light, dark), major = Math.max(light, dark)
    if (region.length > 200 && major > 0 && minor / major > 0.25) {
      for (const p of region) bg[p] = 1
      enclosedCleared += region.length
      regionsCleared++
    } else regionsKept++
  }

  // Coverage inside the emblem is recovered by un-premultiplying against white
  // rather than by thresholding. A lossy source leaves pale haze around every
  // edge which is light but not light enough to cross a brightness threshold, so
  // a hard cut keeps it and it shows as speckle the moment the crest lands on a
  // dark header. For ink flattened onto white the darkest channel IS the
  // coverage, so alpha follows from it exactly and the edges come out smooth.
  //
  // Un-premultiplying alone is not enough either: the checker's grey squares are
  // not white, so they would survive as faint ghosts. The flood above is what
  // identifies them as background; this only shapes what is left.
  //
  // Normalised on the 2nd percentile so the true ink reaches full opacity — the
  // single darkest pixel in a compressed image is noise, not the ink colour.
  const mins = []
  for (let p = 0; p < total; p++) {
    if (bg[p]) continue
    const i = p * 4
    mins.push(Math.min(data[i], data[i + 1], data[i + 2]))
  }
  mins.sort((a, b) => a - b)
  const inkMin = mins.length ? mins[Math.floor(mins.length * 0.02)] : 0
  const span = Math.max(1, 255 - inkMin)

  const outBuf = Buffer.from(data)
  let cleared = 0, partial = 0
  for (let p = 0; p < total; p++) {
    const i = p * 4
    if (bg[p]) { outBuf[i + 3] = 0; cleared++; continue }
    const m = Math.min(data[i], data[i + 1], data[i + 2])
    let a = Math.round(((255 - m) / span) * 255)
    if (a <= 3) a = 0
    if (a > 255) a = 255
    outBuf[i + 3] = a
    if (a === 0) { cleared++; continue }
    if (a < 255) partial++
    for (let c = 0; c < 3; c++) {
      const v = (data[i + c] - (255 - a)) * 255 / a
      outBuf[i + c] = Math.max(0, Math.min(255, Math.round(v)))
    }
  }

  let enclosed = 0, enclosedChecker = 0
  for (let p = 0; p < total; p++) {
    const i = p * 4
    if (bg[p] || !isLight(i)) continue
    enclosed++
    if (data[i] >= 225 && data[i] <= 238) enclosedChecker++
  }

  console.log(`  background cleared : ${(cleared / total * 100).toFixed(1)}%`)
  console.log(`  ink normalised at  : min-channel ${inkMin} (2nd pct)`)
  console.log(`  partial-alpha px   : ${partial}`)
  console.log(`  enclosed regions   : ${regionsCleared} cleared as checker (${enclosedCleared} px), ${regionsKept} kept as artwork`)
  console.log(`  enclosed light kept: ${(enclosed / total * 100).toFixed(1)}%`)
  if (enclosedChecker > total * 0.001) {
    console.log(`  \x1b[33mWARNING\x1b[0m ${enclosedChecker} kept pixels still look like checker squares.`)
  }

  if (checkOnly) return console.log('--check: nothing written')
  await sharp(outBuf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(out)
  console.log(`wrote ${out}`)
}

main().catch(e => { console.error(e.message); process.exit(1) })
