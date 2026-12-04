#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * count-suspects.js — how many suspects are on the register, by institution.
 *
 *   node web/scripts/count-suspects.js
 *
 * Counts `suspects.owning_institution`, which is the institution that owns the
 * file — not the one that happens to be reading it.
 *
 * Runs with the service-role key, so this is the TRUE register total. It is
 * deliberately NOT what any officer sees on screen: list queries filter by the
 * caller's clearance, so a user's own count is always this number or lower. The
 * clearance breakdown is printed for exactly that reason — it shows how much of
 * the register each level can reach.
 *
 * Read-only.
 */

const { createClient } = require('@supabase/supabase-js')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const db = createClient(SUPABASE_URL.replace(/\/rest\/v1\/?$/, ''), SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

// Declared in schema.sql. Listed explicitly so an institution with zero suspects
// still appears as a 0 rather than silently vanishing from the report.
const INSTITUTIONS = ['RNP', 'RIB', 'RDF', 'NISS', 'RCS', 'VILLAGE_LEADER', 'INTERNATIONAL']
const CLEARANCES = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']

/** PostgREST caps a response at 1000 rows; page until the table is exhausted. */
async function fetchAll(table, columns) {
  const PAGE = 1000
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).range(from, from + PAGE - 1)
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

const bar = (n, max, width = 28) =>
  '█'.repeat(max ? Math.round((n / max) * width) : 0).padEnd(width)

function tally(rows, key) {
  const out = {}
  for (const r of rows) {
    const k = r[key] ?? '(none)'
    out[k] = (out[k] || 0) + 1
  }
  return out
}

async function main() {
  const rows = await fetchAll('suspects', 'owning_institution, status, clearance_level')
  const total = rows.length

  const byInst = tally(rows, 'owning_institution')
  const byStatus = tally(rows, 'status')
  const byClearance = tally(rows, 'clearance_level')

  console.log(`\n\x1b[1mSuspect register — ${total} record${total === 1 ? '' : 's'} system-wide\x1b[0m`)
  console.log(`${SUPABASE_URL.replace(/^https?:\/\//, '')}  ·  ${new Date().toISOString()}\n`)

  // ── by institution ─────────────────────────────────────────────────────────
  const max = Math.max(...INSTITUTIONS.map(i => byInst[i] || 0), 1)
  console.log('\x1b[1mBy owning institution\x1b[0m')
  for (const inst of INSTITUTIONS) {
    const n = byInst[inst] || 0
    const pct = total ? ((n / total) * 100).toFixed(1) : '0.0'
    console.log(`  ${inst.padEnd(15)} ${String(n).padStart(5)}  ${pct.padStart(5)}%  ${bar(n, max)}`)
  }

  // Anything the enum list above does not cover — a value added to the DB
  // without being added here would otherwise go unreported.
  const unknown = Object.keys(byInst).filter(k => !INSTITUTIONS.includes(k))
  for (const k of unknown) {
    console.log(`  \x1b[33m${k.padEnd(15)} ${String(byInst[k]).padStart(5)}  (not in the institution_type list in this script)\x1b[0m`)
  }
  console.log(`  ${'─'.repeat(15)} ${String(total).padStart(5)}  TOTAL\n`)

  // ── by status ──────────────────────────────────────────────────────────────
  console.log('\x1b[1mBy status\x1b[0m')
  for (const [k, n] of Object.entries(byStatus).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(20)} ${String(n).padStart(5)}`)
  }

  // ── by clearance ───────────────────────────────────────────────────────────
  // Why this matters: an officer only sees files at or below their own level,
  // so these are the ceilings on what each clearance can count.
  console.log('\n\x1b[1mBy clearance level\x1b[0m  (an officer sees their level and below)')
  let cumulative = 0
  for (const c of CLEARANCES) {
    const n = byClearance[c] || 0
    cumulative += n
    console.log(`  ${c.padEnd(15)} ${String(n).padStart(5)}   visible to ${c.padEnd(13)} and above: ${String(cumulative).padStart(5)}`)
  }

  // ── institution x status ───────────────────────────────────────────────────
  const statuses = Object.keys(byStatus).sort()
  console.log('\n\x1b[1mInstitution × status\x1b[0m')
  console.log(`  ${''.padEnd(15)}${statuses.map(s => s.slice(0, 9).padStart(10)).join('')}`)
  for (const inst of INSTITUTIONS) {
    const cells = statuses.map(s =>
      String(rows.filter(r => r.owning_institution === inst && r.status === s).length).padStart(10))
    console.log(`  ${inst.padEnd(15)}${cells.join('')}`)
  }

  // ── institution x clearance ────────────────────────────────────────────────
  // The one table that answers "why does my screen show a different number?".
  // Owning an institution's file is not what gates access — clearance is, and it
  // cuts across institutions. Read a row to see what one institution holds; read
  // a column to see what one clearance level can reach, everywhere.
  console.log('\n\x1b[1mInstitution × clearance\x1b[0m  (access is gated by the column, not the row)')
  console.log(`  ${''.padEnd(15)}${CLEARANCES.map(c => c.slice(0, 12).padStart(14)).join('')}${'TOTAL'.padStart(9)}`)
  for (const inst of INSTITUTIONS) {
    const cells = CLEARANCES.map(c =>
      String(rows.filter(r => r.owning_institution === inst && r.clearance_level === c).length).padStart(14))
    console.log(`  ${inst.padEnd(15)}${cells.join('')}${String(byInst[inst] || 0).padStart(9)}`)
  }
  console.log(`  ${'TOTAL'.padEnd(15)}${CLEARANCES.map(c => String(byClearance[c] || 0).padStart(14)).join('')}${String(total).padStart(9)}`)
  console.log()
}

main().catch(e => { console.error(e.message); process.exit(1) })
