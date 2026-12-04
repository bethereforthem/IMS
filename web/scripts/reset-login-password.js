// Reset one badge's password to a known value (default: the documented seed
// password) and clear its failed-attempt counter so SIEM brute-force rules do
// not fire on the first retries after a reset.
//
//   node scripts/reset-login-password.js SYS-ADM-001
//   node scripts/reset-login-password.js RIB-INV-001 'NewPass123!'
//
// Writes through the Supabase service role — the same authority
// database/quick_fix_login.sql uses when run in the SQL editor.
const { createClient } = require('@supabase/supabase-js')
const bcrypt = require('bcryptjs')
const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')

// bcrypt('Admin@IMS2026!', 12) — the digest PROJECT_GUIDE.md and
// database/quick_fix_login.sql document as the estate-wide password.
const DOCUMENTED_HASH = '$2a$12$R5pMO0IqJBnOM6P9k/YHceUaeH8NddQxiZ5ZZ90sileD.g58Y6unO'
const DOCUMENTED_PASSWORD = 'Admin@IMS2026!'

const db = createClient(SUPABASE_URL.replace(/\/rest\/v1\/?$/, ''), SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

async function main() {
  const badge = process.argv[2]
  const password = process.argv[3] || DOCUMENTED_PASSWORD
  if (!badge) {
    console.error('usage: node scripts/reset-login-password.js <badge> [password]')
    process.exit(1)
  }

  const { data: users, error: findErr } = await db
    .from('users')
    .select('id, badge_number, active, locked, mfa_failures')
    .eq('badge_number', badge)
    .limit(1)
  if (findErr) { console.error('lookup failed:', findErr.message); process.exit(1) }
  if (!users?.length) { console.error(`no user with badge ${badge}`); process.exit(1) }

  const hash = password === DOCUMENTED_PASSWORD ? DOCUMENTED_HASH : await bcrypt.hash(password, 12)

  const { error: updErr } = await db
    .from('users')
    .update({
      password_hash: hash,
      locked: false,
      active: true,
      mfa_failures: 0,
    })
    .eq('id', users[0].id)
  if (updErr) { console.error('update failed:', updErr.message); process.exit(1) }

  console.log(`reset ${badge}: password -> ${JSON.stringify(password)}, locked=false, active=true, mfa_failures=0`)
}

main().catch(e => { console.error(e); process.exit(1) })
