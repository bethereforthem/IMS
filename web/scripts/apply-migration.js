#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * apply-migration.js — run a .sql file against the live database.
 *
 *   node web/scripts/apply-migration.js database/migrations/<file>.sql
 *   node web/scripts/apply-migration.js <file>.sql --dry-run
 *
 * Exists because several migrations in this repo were written and then left
 * "awaiting hand-application" in the Supabase SQL editor, which is how a
 * migration and the live schema drift apart. Every statement runs inside ONE
 * transaction: a file that fails halfway leaves nothing behind.
 *
 * Migrations here are written to be re-runnable (IF NOT EXISTS / DROP ... IF
 * EXISTS), so applying one twice is not an error.
 */
const fs = require('fs')
const path = require('path')
const { connect } = require('./lib/pgclient')

async function main() {
  const arg = process.argv[2]
  const dryRun = process.argv.includes('--dry-run')
  if (!arg) {
    console.error('usage: node scripts/apply-migration.js <path-to.sql> [--dry-run]')
    process.exit(1)
  }

  const file = path.isAbsolute(arg) ? arg : path.resolve(process.cwd(), arg)
  if (!fs.existsSync(file)) {
    console.error(`no such file: ${file}`)
    process.exit(1)
  }
  const sql = fs.readFileSync(file, 'utf8')
  console.log(`${path.basename(file)} — ${sql.split('\n').length} lines`)

  const client = await connect()
  try {
    await client.query('begin')
    await client.query(sql)
    if (dryRun) {
      await client.query('rollback')
      console.log('DRY RUN — applied cleanly, then rolled back')
    } else {
      await client.query('commit')
      console.log('APPLIED and committed')
    }
  } catch (e) {
    await client.query('rollback').catch(() => {})
    console.error(`FAILED (rolled back): ${e.message}`)
    if (e.position) console.error(`  at character ${e.position}`)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

main().catch(e => { console.error(e.message); process.exit(1) })
