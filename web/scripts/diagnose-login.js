// Diagnose why /api/v1/auth/login rejects a badge: reports account state and
// tests the stored bcrypt hash against the documented seed passwords.
// Read-only — changes nothing.
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

const db = createClient(SUPABASE_URL.replace(/\/rest\/v1\/?$/, ''), SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

// Ordered most-likely first. `Admin@IMS2026!` is what quick_fix_login.sql wrote
// over every row, so it is what the live project actually holds; the seed SQL's
// `IMS@Sample2026!` only survives on a database those seeds ran against last.
const CANDIDATES = [
  'Admin@IMS2026!',
  'IMS@Sample2026!',
  'IMS@Sample2025!',
  'Sample@2026!',
  'Password123!',
  'ChangeMe123!',
]

async function main() {
  const { data: users, error } = await db
    .from('users')
    .select('badge_number, full_name, role, active, locked, mfa_failures, password_hash')
    .order('badge_number')

  if (error) {
    console.error('query failed:', error.message)
    process.exit(1)
  }

  console.log(`${users.length} user rows\n`)
  const header = 'badge'.padEnd(16) + 'active'.padEnd(8) + 'locked'.padEnd(8) +
    'fails'.padEnd(7) + 'hash'.padEnd(10) + 'password'
  console.log(header)
  console.log('-'.repeat(header.length + 10))

  for (const u of users) {
    const hash = u.password_hash ?? ''
    const prefix = hash.slice(0, 4) || '(none)'
    let match = '—'
    if (/^\$2[aby]\$/.test(hash)) {
      for (const c of CANDIDATES) {
        if (await bcrypt.compare(c, hash)) { match = c; break }
      }
      if (match === '—') match = 'NO CANDIDATE MATCHES'
    } else {
      match = 'NOT A BCRYPT HASH'
    }
    console.log(
      String(u.badge_number).padEnd(16) +
      String(u.active).padEnd(8) +
      String(u.locked).padEnd(8) +
      String(u.mfa_failures ?? 0).padEnd(7) +
      prefix.padEnd(10) +
      match
    )
  }
}

main().catch(e => { console.error(e); process.exit(1) })
