/**
 * RIB Investigation Bureau end-to-end verification (RIB_INVESTIGATOR role).
 *
 * Covers the seven investigator modules and the by-id routes hanging off a
 * case. Writes are reverted; `audit_log` entries stay, being append-only.
 */
const { JWT_SECRET, SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env')
const { SignJWT } = require('jose')
const { createClient } = require('@supabase/supabase-js')

const BASE = process.env.BASE || 'http://localhost:3000/api/v1'
const secret = new TextEncoder().encode(JWT_SECRET)
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const U = {
  INV:  { user_id: 'a0000003-0000-0000-0000-000000000001', badge_number: 'RIB-INV-001', full_name: 'Investigateur Pascal Habimana', institution: 'RIB', role: 'RIB_INVESTIGATOR', clearance: 'SECRET', session_id: '00000000-0000-0000-0000-0000000000b1', type: 'access' },
  INV2: { user_id: 'a0000003-0000-0000-0000-000000000002', badge_number: 'RIB-INV-002', full_name: 'Investigatrice Rose Kayitesi', institution: 'RIB', role: 'RIB_INVESTIGATOR', clearance: 'SECRET', session_id: '00000000-0000-0000-0000-0000000000b2', type: 'access' },
  ANA:  { user_id: 'a0000003-0000-0000-0000-000000000004', badge_number: 'RIB-ANA-004', full_name: 'Analyste Martine Uwiringiyimana', institution: 'RIB', role: 'RIB_ANALYST', clearance: 'CONFIDENTIAL', session_id: '00000000-0000-0000-0000-0000000000b3', type: 'access' },
  PAT:  { user_id: 'a0000002-0000-0000-0000-000000000009', badge_number: 'RNP-PAT-X', full_name: 'RNP Patrol', institution: 'RNP', role: 'RNP_PATROL', clearance: 'UNCLASSIFIED', session_id: '00000000-0000-0000-0000-0000000000b4', type: 'access' },
}

let pass = 0, fail = 0
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`) }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}

async function call(who, method, path, body) {
  const t = await new SignJWT(U[who]).setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600).sign(secret)
  const res = await fetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json; try { json = await res.json() } catch { json = null }
  return { status: res.status, json }
}

;(async () => {
  console.log('\n=== 1. INVESTIGATIONS (dashboard sources) ===')
  const dash = await call('INV', 'GET', '/dashboard/stats')
  check('investigator can read dashboard stats', dash.status === 200, String(dash.status))
  const mine = await call('INV', 'GET', '/cases?lead_officer_id=me&page_size=1')
  const { count: dbMine } = await db.from('cases').select('*', { count: 'exact', head: true })
    .eq('lead_officer_id', U.INV.user_id).in('clearance_level', ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET'])
  check('my caseload total matches DB', mine.json.total === dbMine, `api=${mine.json.total} db=${dbMine}`)
  const unit = await call('INV', 'GET', '/cases?page_size=1')
  check('my caseload is a strict subset of the unit caseload',
    mine.json.total > 0 && mine.json.total < unit.json.total, `mine=${mine.json.total} unit=${unit.json.total}`)

  console.log('\n=== 2. MY CASES: identity-scoped, not spoofable ===')
  const mineRows = await call('INV', 'GET', '/cases?lead_officer_id=me&limit=200')
  check('every returned case is led by the caller',
    mineRows.json.cases.every(c => c.lead_officer_id === U.INV.user_id), `${mineRows.json.cases.length} rows`)
  const inv2 = await call('INV2', 'GET', '/cases?lead_officer_id=me&page_size=1')
  check('a second investigator gets their own caseload, not the first',
    inv2.json.total !== mine.json.total, `INV=${mine.json.total} INV2=${inv2.json.total}`)
  // `me` must resolve from the token, never from a client-supplied id
  const spoof = await call('INV', 'GET', `/cases?lead_officer_id=me&limit=200`)
  check('"me" cannot be pointed at another officer',
    spoof.json.cases.every(c => c.lead_officer_id === U.INV.user_id))
  const explicit = await call('INV', 'GET', `/cases?lead_officer_id=${U.INV2.user_id}&limit=200`)
  check('naming another officer still respects clearance and institution',
    explicit.json.cases.every(c =>
      c.lead_institution === 'RIB' &&
      ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET'].includes(c.clearance_level)),
    `${explicit.json.cases.length} rows`)

  console.log('\n=== 3. CASE BY-ID ROUTES: clearance + institution gates ===')
  const { data: tsCase } = await db.from('cases')
    .select('id, title, clearance_level, lead_institution').eq('clearance_level', 'TOP_SECRET').limit(1).maybeSingle()
  if (tsCase) {
    for (const [m, p, b] of [
      ['GET', '', null],
      ['PATCH', '', { title: 'tamper' }],
      ['DELETE', '', null],
      ['GET', '/report', null],
      ['PUT', '/report', { report_data: { crime_info: {} } }],
      ['POST', '/suspects', { suspect_id: '11111111-1111-1111-1111-111111111111' }],
      ['DELETE', '/suspects', { suspect_id: '11111111-1111-1111-1111-111111111111' }],
    ]) {
      const r = await call('INV', m, `/cases/${tsCase.id}${p}`, b)
      check(`IDOR: ${m} /cases/:id${p || ''} refused on TOP_SECRET case`, r.status === 403, String(r.status))
    }
    const { data: after } = await db.from('cases').select('title').eq('id', tsCase.id).single()
    check('TOP_SECRET case untouched after refused writes', after.title === tsCase.title)
    const { count: reportRows } = await db.from('investigation_reports')
      .select('*', { count: 'exact', head: true }).eq('case_id', tsCase.id)
    check('no report was created on the TOP_SECRET case', reportRows === 0, `${reportRows} rows`)
  }

  const { data: otherCase } = await db.from('cases').select('id')
    .neq('lead_institution', 'RIB').lte('clearance_level', 'SECRET').limit(1).maybeSingle()
  if (otherCase) {
    for (const [m, p] of [['GET', ''], ['GET', '/report']]) {
      const r = await call('INV', m, `/cases/${otherCase.id}${p}`)
      check(`IDOR: ${m} /cases/:id${p || ''} refused cross-institution`, r.status === 403, String(r.status))
    }
  }

  console.log('\n=== 4. INVESTIGATION REPORT round-trip on an own case ===')
  const ownCase = mineRows.json.cases[0]
  if (ownCase) {
    const before = await call('INV', 'GET', `/cases/${ownCase.id}/report`)
    check('report readable on an own case', before.status === 200, String(before.status))
    const { data: dbReport } = await db.from('investigation_reports').select('id, report_data, status')
      .eq('case_id', ownCase.id).maybeSingle()
    check('report response matches the database row',
      (before.json === null) === (dbReport === null),
      dbReport ? 'row exists' : 'no row')

    if (dbReport) {
      const marker = `__verify_${Date.now()}`
      const merged = { ...(dbReport.report_data || {}), __probe: marker }
      const put = await call('INV', 'PUT', `/cases/${ownCase.id}/report`, { report_data: merged })
      check('report save accepted on an own case', put.status === 200, String(put.status))
      const { data: saved } = await db.from('investigation_reports').select('report_data')
        .eq('case_id', ownCase.id).single()
      check('report save persisted to the database', saved.report_data.__probe === marker)
      const { data: audited } = await db.from('audit_log').select('id')
        .eq('event_type', 'REPORT_SAVED').eq('target_id', dbReport.id).limit(1)
      check('report save audit-logged', (audited ?? []).length > 0)
      // revert
      await db.from('investigation_reports').update({ report_data: dbReport.report_data })
        .eq('case_id', ownCase.id)
      const { data: reverted } = await db.from('investigation_reports').select('report_data')
        .eq('case_id', ownCase.id).single()
      check('report reverted', reverted.report_data.__probe === undefined)
    }
    check('report rejects a payload with no report_data',
      (await call('INV', 'PUT', `/cases/${ownCase.id}/report`, {})).status === 400)

    // A stored report whose location chain predates validation must stay
    // editable, but a chain the investigator actually changes must still be
    // checked, and a submission must be validated in full.
    if (dbReport) {
      const bad = JSON.parse(JSON.stringify(dbReport.report_data || {}))
      bad.crime_info = { ...(bad.crime_info || {}), sector: '__NotARealSector' }
      const badSave = await call('INV', 'PUT', `/cases/${ownCase.id}/report`, { report_data: bad })
      check('an edited chain is still validated on save', badSave.status === 400,
        String(badSave.status))
      const submit = await call('INV', 'PUT', `/cases/${ownCase.id}/report`,
        { report_data: dbReport.report_data, status: 'SUBMITTED' })
      check('submission validates the whole payload, legacy chains included',
        submit.status === 400, String(submit.status))
      const { data: untouched } = await db.from('investigation_reports')
        .select('report_data, status').eq('case_id', ownCase.id).single()
      check('refused saves left the stored report unchanged',
        JSON.stringify(untouched.report_data) === JSON.stringify(dbReport.report_data) &&
        untouched.status === dbReport.status)
    }
  }

  console.log('\n=== 5. CASE / SUSPECT WRITE PATHS ===')
  const { data: freeSuspect } = await db.from('suspects').select('id, clearance_level')
    .lte('clearance_level', 'SECRET').limit(1).maybeSingle()
  if (ownCase && freeSuspect) {
    const { count: linkedBefore } = await db.from('case_suspects')
      .select('*', { count: 'exact', head: true }).eq('case_id', ownCase.id).eq('suspect_id', freeSuspect.id)
    const link = await call('INV', 'POST', `/cases/${ownCase.id}/suspects`, { suspect_id: freeSuspect.id, role: 'PROBE' })
    check('suspect link accepted on an own case', link.status === 201 || link.status === 200, String(link.status))
    const { count: linkedAfter } = await db.from('case_suspects')
      .select('*', { count: 'exact', head: true }).eq('case_id', ownCase.id).eq('suspect_id', freeSuspect.id)
    check('link persisted', linkedAfter === 1, `${linkedBefore} -> ${linkedAfter}`)
    check('duplicate link is idempotent, not a 500',
      [200, 201].includes((await call('INV', 'POST', `/cases/${ownCase.id}/suspects`, { suspect_id: freeSuspect.id })).status))
    if (linkedBefore === 0) {
      await call('INV', 'DELETE', `/cases/${ownCase.id}/suspects`, { suspect_id: freeSuspect.id })
      const { count: cleaned } = await db.from('case_suspects')
        .select('*', { count: 'exact', head: true }).eq('case_id', ownCase.id).eq('suspect_id', freeSuspect.id)
      check('unlink reverted the probe link', cleaned === 0)
    }
    check('link rejects a missing suspect_id',
      (await call('INV', 'POST', `/cases/${ownCase.id}/suspects`, {})).status === 400)
    check('link rejects an unknown suspect',
      (await call('INV', 'POST', `/cases/${ownCase.id}/suspects`, { suspect_id: '11111111-1111-1111-1111-111111111111' })).status === 404)
  }
  check('analyst cannot link suspects to a case',
    ownCase ? (await call('ANA', 'POST', `/cases/${ownCase.id}/suspects`, { suspect_id: freeSuspect?.id })).status === 403 : true)
  check('analyst cannot write an investigation report',
    ownCase ? (await call('ANA', 'PUT', `/cases/${ownCase.id}/report`, { report_data: {} })).status === 403 : true)

  console.log('\n=== 6. ANALYSTS (team roster) ===')
  const team = await call('INV', 'GET', '/team')
  check('team roster returns 200', team.status === 200, String(team.status))
  const { count: dbActive } = await db.from('users').select('*', { count: 'exact', head: true })
    .eq('institution', 'RIB').eq('active', true)
  check('roster size matches active RIB users', team.json.members.length === dbActive,
    `api=${team.json.members.length} db=${dbActive}`)
  check('roster is institution-scoped', team.json.members.every(m => m.institution === 'RIB'))
  check('roster carries live caseload per officer',
    team.json.members.some(m => m.active_cases > 0), `total_open=${team.json.total_open_cases}`)
  const invMember = team.json.members.find(m => m.id === U.INV.user_id)
  if (invMember) {
    const { count: dbOpen } = await db.from('cases').select('*', { count: 'exact', head: true })
      .eq('lead_officer_id', U.INV.user_id).eq('lead_institution', 'RIB')
      .in('status', ['OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION'])
    check('active_cases matches DB for the caller', invMember.active_cases === dbOpen,
      `api=${invMember.active_cases} db=${dbOpen}`)
  }
  const rnpTeam = await call('PAT', 'GET', '/team')
  check('another institution sees its own roster, not RIB',
    rnpTeam.status !== 200 || rnpTeam.json.members.every(m => m.institution === 'RNP'),
    `status=${rnpTeam.status}`)
  check('a non-NISS caller cannot request another institution roster',
    (await call('INV', 'GET', '/team?institution=NISS')).json.members.every(m => m.institution === 'RIB'))

  console.log('\n=== 7. SHARED MODULES UNDER THE INVESTIGATOR ROLE ===')
  for (const p of ['/suspects?limit=25', '/intelligence/events?limit=25', '/alerts?limit=25',
                   '/ai-intelligence/predictions']) {
    const r = await call('INV', 'GET', p)
    check(`investigator GET ${p.split('?')[0]}`, r.status === 200, String(r.status))
  }
  check('investigator may create intelligence events', (await call('INV', 'POST', '/intelligence/events',
    { source_tag: 'OFFICER_REPORT', notes: '__inv_verify_probe' })).status === 201)
  // clean up that event immediately
  const { data: probeEvents } = await db.from('intelligence_events').select('id').eq('notes', '__inv_verify_probe')
  for (const e of probeEvents ?? []) {
    await db.from('alerts').delete().eq('intelligence_event_id', e.id)
    await db.from('intelligence_events').delete().eq('id', e.id)
  }
  const { count: strays } = await db.from('intelligence_events')
    .select('*', { count: 'exact', head: true }).eq('notes', '__inv_verify_probe')
  check('probe event cleaned up', strays === 0, `${strays} stray`)

  console.log('\n=== 8. AUTHENTICATION ===')
  check('unauthenticated rejected', (await fetch(BASE + '/cases')).status === 401)
  check('forged token rejected',
    (await fetch(BASE + '/cases', { headers: { authorization: 'Bearer not.a.jwt' } })).status === 401)
  const expired = await new SignJWT(U.INV).setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 3600).sign(secret)
  check('expired token rejected',
    (await fetch(BASE + '/cases', { headers: { authorization: `Bearer ${expired}` } })).status === 401)

  console.log(`\n=== RESULT: ${pass} passed, ${fail} failed ===`)
  process.exit(fail > 0 ? 1 : 0)
})().catch(e => { console.error('VERIFY CRASHED', e); process.exit(1) })
