// Guarantee the Java backend is answering before `next dev` starts.
//
// next.config.js rewrites *every* /api/v1/:path* to IMS_BACKEND_URL in the
// `beforeFiles` bucket, so the Spring Boot service on :8080 is the only backend
// there is. Start the web app on its own and every API call fails — which you
// meet as "login is broken", because login is the first request the app makes.
// Nothing is wrong with the auth code when that happens.
//
// Wired as `predev`, so `npm run dev` cannot come up without a backend behind it.
// Set IMS_SKIP_BACKEND=1 to bypass (UI-only work against a dead API).
//
// This delegates the actual launch to backend/run-backend.sh rather than
// spawning java itself. That is deliberate: on Windows a Node-spawned child does
// not reliably outlive the npm script that started it — `detached:true` silently
// drops inherited stdio (the log comes out empty), and the JVM still dies with
// its parent under a job object. bash's `nohup ... &` genuinely detaches, and
// run-backend.sh already encodes the two invariants that matter:
//   1. Run a *copy* of the jar under a fresh name. Reusing one path lets a later
//      build rewrite classes under the live JVM, which then 401s every endpoint
//      with a NoClassDefFoundError buried in the log. It looks exactly like an
//      auth bug and is not one.
//   2. Kill only the PID holding :8080, never every java.exe — the VSCode Java
//      language server and the Gradle daemons are java.exe on this machine too.
const { execFileSync, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const BACKEND = path.resolve(__dirname, '..', '..', 'backend')
const SCRIPT = path.join(BACKEND, 'run-backend.sh')
const JAR = path.join(BACKEND, 'target', 'ims-backend-3.0.0.jar')
const BASE = (process.env.IMS_BACKEND_URL || 'http://localhost:8080').replace(/\/$/, '')
const HEALTH = `${BASE}/actuator/health`

const say = m => console.log(`[backend] ${m}`)
const die = m => { console.error(`[backend] ${m}`); process.exit(1) }

// /actuator/health is permitAll in SecurityConfig and reports the datasource too,
// so it answers the question that actually matters — "can this serve a login?" —
// rather than the weaker "is something holding the port?".
async function healthy(timeoutMs = 3000) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetch(HEALTH, { signal: ac.signal })
    return res.ok && (await res.json()).status === 'UP'
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

// Must be Git Bash (MSYS). `where bash` also resolves WSL's bash in System32,
// which is a different filesystem with no taskkill and no java — it would fail
// in a confusing way inside the one script whose job is to remove confusion.
function findBash() {
  const seen = []
  if (process.env.IMS_BASH) seen.push(process.env.IMS_BASH)
  try {
    const git = execFileSync('where', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim()
    if (git) {
      const root = path.dirname(path.dirname(git))
      seen.push(path.join(root, 'bin', 'bash.exe'), path.join(root, 'usr', 'bin', 'bash.exe'))
    }
  } catch {}
  for (const pf of [process.env.ProgramFiles, process.env.ProgramW6432]) {
    if (pf) seen.push(path.join(pf, 'Git', 'bin', 'bash.exe'))
  }
  try {
    for (const b of execFileSync('where', ['bash'], { encoding: 'utf8' }).split(/\r?\n/)) {
      const t = b.trim()
      if (t && !/system32/i.test(t)) seen.push(t)
    }
  } catch {}

  for (const b of [...new Set(seen)]) {
    if (!fs.existsSync(b)) continue
    try {
      const uname = execFileSync(b, ['-c', 'uname -s'], { encoding: 'utf8' }).trim()
      if (/MINGW|MSYS/i.test(uname)) return b
    } catch {}
  }
  return null
}

async function main() {
  if (process.env.IMS_SKIP_BACKEND === '1') {
    say('IMS_SKIP_BACKEND=1 — skipping. Every /api/v1 call will fail, including login.')
    return
  }

  // IMS_RESTART_BACKEND=1 (set by start-system.cmd --build): a running backend is
  // serving the *previous* jar, so "healthy" is not "current" — restart it.
  if (!process.env.IMS_RESTART_BACKEND && await healthy()) return say(`already up at ${BASE}`)

  // A remote backend is not ours to start; say so plainly instead of booting a
  // local jar the app will not talk to.
  const host = new URL(BASE).hostname
  if (host !== 'localhost' && host !== '127.0.0.1') {
    die(`${BASE} is not answering, and it is not local — cannot start it from here.`)
  }

  const bash = findBash()
  if (!bash) {
    die('no Git Bash found (set IMS_BASH), so the backend cannot be started ' +
        `automatically.\n[backend] Start it yourself:  cd backend && ./run-backend.sh\n` +
        '[backend] Or skip the API entirely:  IMS_SKIP_BACKEND=1 npm run dev')
  }

  // run-backend.sh refuses to run without a jar; build on the first go instead of
  // failing and making the user read the message.
  const args = [SCRIPT.replace(/\\/g, '/')]
  if (!fs.existsSync(JAR)) {
    say('no jar yet — building first (needs network: packaging binds surefire)')
    args.push('--build')
  }

  say('not running — starting it')
  // One retry: the common startup failure here is not a code fault but the
  // Supabase session pooler dropping the first connection ("This connection has
  // been closed"), usually right after a previous instance was killed and its
  // server-side connections have not been reaped yet. Hikari's fail-fast turns
  // that into a dead backend, and you meet it as "login is broken".
  let started = false
  for (let attempt = 1; attempt <= 2 && !started; attempt++) {
    const r = spawnSync(bash, args, { cwd: BACKEND, stdio: 'inherit' })
    started = r.status === 0
    if (!started && attempt === 1) {
      say('start failed — retrying once in 15s (often a transient pooler drop)')
      await new Promise(res => setTimeout(res, 15000))
    }
  }
  if (!started) {
    die('run-backend.sh failed twice (output above). /api/v1 would 502 and login would look broken.')
  }

  // The script waits for "Started ImsBackendApplication"; confirm the app is
  // actually serving before handing over to next dev.
  for (let i = 0; i < 30; i++) {
    if (await healthy(2000)) return say(`up at ${BASE}`)
    await new Promise(res => setTimeout(res, 1000))
  }
  die(`started, but ${HEALTH} never reported UP — check backend/backend-out.log`)
}

main().catch(e => { console.error(e); process.exit(1) })
