#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * verify-ml-pipeline.js — P13 acceptance harness.
 *
 *   node web/scripts/verify-ml-pipeline.js           static + snapshot + python suite
 *   node web/scripts/verify-ml-pipeline.js --live    also assert over the live database
 *   node web/scripts/verify-ml-pipeline.js --no-py   skip the Python suite
 *
 * The property under test: **no number reaches an officer without an account of
 * where it came from, and no person reaches ml/data at all.**
 *
 * The snapshot scan here is a deliberate second implementation of the rule in
 * ml/config/deny_columns.json. ml/ims_ml/deident.py enforces it on the way out;
 * this re-derives it from the same JSON, in a different language, over the files
 * that actually landed on disk. A de-identification guarantee checked only by
 * the code that produced the data is not a guarantee — it is that code agreeing
 * with itself.
 *
 * An empty result is reported as proving nothing rather than counted as a pass:
 * a scan that finds no identifiers because it found no files has tested nothing.
 */

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..', '..')
const ML = path.join(ROOT, 'ml')
const WEB = path.join(ROOT, 'web', 'src')

const LIVE = process.argv.includes('--live')
const SKIP_PY = process.argv.includes('--no-py')

let passed = 0
let failed = 0
const failures = []

function ok(name, detail = '') {
  passed++
  console.log(`  \x1b[32mPASS\x1b[0m ${name}${detail ? `  — ${detail}` : ''}`)
}
function bad(name, detail = '') {
  failed++
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`  \x1b[31mFAIL\x1b[0m ${name}${detail ? `  — ${detail}` : ''}`)
}
function check(cond, name, detail = '') {
  if (cond) ok(name, detail)
  else bad(name, detail)
  return !!cond
}
function section(title) {
  console.log(`\n\x1b[1m${title}\x1b[0m`)
}
function read(p) {
  return fs.readFileSync(p, 'utf8')
}
function exists(p) {
  return fs.existsSync(p)
}

// ── 1. the ml/ tree ──────────────────────────────────────────────────────────

section('1. ml/ tree and reproducibility entrypoints')

const REQUIRED = [
  'README.md', 'requirements.txt', 'RESULTS.md', 'FAIRNESS.md', 'MODEL_CARD.md',
  'config/default.yaml', 'config/deny_columns.json',
  'data/extract.py', 'data/DATA_SOURCES.md',
  'features/spatiotemporal.py', 'features/linkage.py', 'features/escalation.py',
  'features/feedback.py',
  'models/baselines.py', 'models/heuristic.py', 'models/registry.py',
  'training/train_task_a.py', 'training/train_task_b.py', 'training/train_task_c.py',
  'evaluation/splits.py', 'evaluation/metrics.py',
  'serving/publish.py', 'serving/scorer.py', 'serving/resolve_feedback.py',
  'tests/run_tests.py',
  'notebooks/README.md',
]
for (const rel of REQUIRED) {
  check(exists(path.join(ML, rel)), `ml/${rel} exists`)
}

check(
  read(path.join(ML, 'requirements.txt')).split('\n').filter(l => l.trim() && !l.startsWith('#'))
    .every(l => l.includes('==')),
  'every requirement is pinned to an exact version',
)

// ── 2. the snapshot contains nothing identifying ─────────────────────────────

section('2. snapshot de-identification (independent re-check)')

const rules = JSON.parse(read(path.join(ML, 'config', 'deny_columns.json')))
const exemptions = new Set(Object.keys(rules.column_exemptions || {}).filter(k => !k.startsWith('_')))
const snapRoot = path.join(ML, 'data', 'snapshots')

let snapshotDir = null
if (exists(snapRoot)) {
  const dirs = fs.readdirSync(snapRoot)
    .map(d => path.join(snapRoot, d))
    .filter(d => fs.statSync(d).isDirectory() && exists(path.join(d, 'manifest.json')))
    .sort()
  snapshotDir = dirs[dirs.length - 1] || null
}

if (!check(!!snapshotDir, 'a snapshot with a manifest exists',
  snapshotDir ? path.basename(snapshotDir) : 'run: python ml/data/extract.py')) {
  // Without a snapshot the scan below would pass vacuously. Say so.
  bad('snapshot scan is meaningful', 'no snapshot to scan — this section proves nothing')
} else {
  const csvs = fs.readdirSync(snapshotDir).filter(f => f.endsWith('.csv'))
  check(csvs.length > 0, 'snapshot contains CSV files', `${csvs.length} files`)

  const patterns = rules.value_patterns.map(p => ({ ...p, rx: new RegExp(p.regex) }))
  let cellsScanned = 0
  let columnsScanned = 0

  for (const file of csvs) {
    const text = read(path.join(snapshotDir, file))
    const lines = text.split(/\r?\n/).filter(l => l.length > 0)
    if (lines.length === 0) continue

    const header = parseCsvLine(lines[0])
    columnsScanned += header.length

    // (a) column names against the deny-list
    const blocked = []
    for (const col of header) {
      if (exemptions.has(col)) continue
      const hit = rules.columns.find(term => col.toLowerCase().includes(term))
      if (hit) blocked.push(`${col} (matched "${hit}")`)
    }
    check(blocked.length === 0, `${file}: no deny-listed column names`, blocked.join(', '))

    // (b) every cell against the value patterns
    const hits = []
    for (let i = 1; i < lines.length; i++) {
      const cells = parseCsvLine(lines[i])
      for (let c = 0; c < cells.length; c++) {
        const v = cells[c]
        if (!v) continue
        cellsScanned++
        for (const p of patterns) {
          if (p.rx.test(v)) {
            // Report the column and the rule, never the value itself.
            hits.push(`${header[c] ?? `col${c}`} matched ${p.name}`)
          }
        }
      }
    }
    const unique = [...new Set(hits)]
    check(unique.length === 0, `${file}: no identifying values in any cell`,
      unique.slice(0, 5).join('; '))
  }

  check(cellsScanned > 0, 'the scan actually examined data',
    `${cellsScanned} cells across ${columnsScanned} columns`)

  const manifest = JSON.parse(read(path.join(snapshotDir, 'manifest.json')))
  check(manifest.deidentification?.free_text_emitted === false,
    'manifest asserts no free text was emitted')
  check(manifest.deidentification?.images_or_embeddings_emitted === false,
    'manifest asserts no images or embeddings were emitted')
  check(!!manifest.config_hash && !!manifest.seed, 'manifest records config hash and seed',
    `${manifest.config_hash} / seed ${manifest.seed}`)
  check(Object.values(manifest.tables || {}).every(t => t.sha256),
    'manifest checksums every emitted table')

  const gitignore = exists(path.join(ML, '.gitignore')) ? read(path.join(ML, '.gitignore')) : ''
  check(gitignore.includes('data/snapshots'), 'snapshots are gitignored')
  check(gitignore.includes('.snapshot_salt'), 'the HMAC salt is gitignored')
}

// ── 3. evaluation reports carry a decision ───────────────────────────────────

section('3. every task reports a ship/no-ship decision with numbers')

const reportDir = path.join(ML, 'evaluation', 'reports')
const reports = exists(reportDir)
  ? fs.readdirSync(reportDir).filter(f => f.endsWith('.json'))
  : []

for (const task of ['task_a', 'task_b', 'task_c']) {
  const file = reports.find(f => f.startsWith(task))
  if (!check(!!file, `${task}: an evaluation report exists`,
    file || `run: python ml/training/train_${task}.py`)) continue

  const r = JSON.parse(read(path.join(reportDir, file)))
  const block = r.primary || r
  const decision = block.decision || r.decision

  check(!!decision, `${task}: report contains a decision`)
  if (decision) {
    check(typeof decision.ship === 'boolean', `${task}: decision is explicit`,
      decision.ship ? 'SHIP' : 'NO-SHIP')
    check(decision.ship || (decision.reasons || []).length > 0,
      `${task}: a no-ship names its reasons`,
      (decision.reasons || [])[0] || '')
  }
  check(!!r.snapshot?.snapshot, `${task}: report names the snapshot it used`,
    r.snapshot?.snapshot)
  check(r.seed !== undefined, `${task}: report records the seed`, String(r.seed))
}

// task A specifically must show the temporal-split machinery
const taskAFile = reports.find(f => f.startsWith('task_a'))
if (taskAFile) {
  const r = JSON.parse(read(path.join(reportDir, taskAFile)))
  const p = r.primary
  check((p.folds || []).length > 0, 'task_a: rolling-origin folds were evaluated',
    `${(p.folds || []).length} folds`)
  check(!!p.leakage_check, 'task_a: the split passed an in-process leakage check')
  check(!!p.results?.heuristic_deployed,
    'task_a: the DEPLOYED heuristic was evaluated as a baseline',
    p.results?.heuristic_deployed?.average_precision !== undefined
      ? `AP=${Number(p.results.heuristic_deployed.average_precision).toFixed(4)}` : '')
  check(Object.values(p.results || {}).some(v => v.calibration || v.expected_calibration_error !== undefined),
    'task_a: calibration was measured, not only accuracy')
  check((p.per_district && Object.keys(p.per_district).length > 0),
    'task_a: performance is broken down per district')
  check(!!r.sensitivity, 'task_a: a sensitivity analysis was run alongside the primary')
}

// ── 4. served predictions carry provenance ───────────────────────────────────

section('4. provenance contract (schema, publisher, UI)')

const migration = path.join(ROOT, 'database', 'migrations', '20260831_ml_prediction_provenance.sql')
if (check(exists(migration), 'provenance migration exists')) {
  const sql = read(migration)
  for (const col of ['model_version', 'prediction_kind', 'contributing_factors',
    'data_window_start', 'data_window_end']) {
    check(sql.includes(col), `migration adds ai_predictions.${col}`)
  }
  check(sql.includes('observed_incident'),
    'migration adds ground-truth resolution to ai_prediction_feedback')
}

const publishSrc = read(path.join(ML, 'serving', 'publish.py'))
for (const field of ['model_version', 'prediction_kind', 'contributing_factors',
  'data_window_start', 'data_window_end', 'confidence_score']) {
  check(publishSrc.includes(`"${field}"`), `publisher writes ${field}`)
}
check(publishSrc.includes('check_schema'),
  'publisher refuses to write before the provenance columns exist')

const panel = read(path.join(WEB, 'components', 'ai', 'AIIntelligencePanel.tsx'))
check(panel.includes('PredictionProvenance'), 'UI renders a provenance block')
check(panel.includes('model_version'), 'UI shows the model version')
check(panel.includes('contributing_factors'), 'UI shows contributing factors')
check(panel.includes('data_window_start'), 'UI shows the data window')
check(panel.includes('confidence_score'), 'UI shows the confidence')
check(panel.includes('Unattributed prediction'),
  'UI labels legacy rows that carry no provenance')
check(/advisory/i.test(panel), 'UI states predictions are advisory')

// Negative assertions run over CODE, not comments. Both files carry a comment
// explaining the fabricated-accuracy bug and quoting the expression that caused
// it — matching raw source would fail on the very documentation that records
// the fix.
const analyze = read(path.join(WEB, 'app', 'api', 'v1', 'ai-intelligence', 'analyze', 'route.ts'))
check(!/return\s+0\.7\b/.test(stripComments(analyze)),
  'analyze route no longer fabricates a 70% feedback accuracy')
check(analyze.includes('accuracy: null'),
  'analyze route reports unmeasured accuracy as null')
// The percentage may still be rendered — it must simply be GUARDED by a null
// check, so it appears only when there is a measurement behind it. Asserting the
// substring is absent would forbid the correct code along with the wrong code.
const panelCode = stripComments(panel)
check(!panelCode.includes('value: `${stats.feedback_accuracy}%`'),
  'UI no longer prints an unguarded accuracy percentage')
check(panelCode.includes('stats.feedback_accuracy == null'),
  'UI branches on whether accuracy was ever measured')
check(panelCode.includes("'not yet measured'"),
  'UI renders unmeasured accuracy as "not yet measured"')
check(panelCode.includes('feedback_sample_size'),
  'UI shows the sample size behind a measured accuracy')

const feedbackRoute = read(path.join(WEB, 'app', 'api', 'v1', 'ai-intelligence', 'feedback', 'route.ts'))
check(feedbackRoute.includes('predicted_for_start'),
  'feedback route records the window each judgement refers to')

// ── 5. the Python suite ──────────────────────────────────────────────────────

if (!SKIP_PY) {
  section('5. Python verification suite (ml/tests)')
  const py = process.platform === 'win32' ? 'py' : 'python3'
  try {
    const out = execFileSync(py, [path.join(ML, 'tests', 'run_tests.py'), '--quiet'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 900000,
    })
    const m = out.match(/(\d+)\/(\d+) suites passed/)
    check(!!m && m[1] === m[2], 'all Python suites pass', m ? m[0] : out.slice(-300))
  } catch (err) {
    const out = `${err.stdout || ''}${err.stderr || ''}`
    const m = out.match(/(\d+)\/(\d+) suites passed/)
    bad('all Python suites pass', m ? m[0] : (out.trim().split('\n').slice(-4).join(' | ') || String(err)))
  }
} else {
  section('5. Python verification suite — SKIPPED (--no-py)')
}

// ── 6. live database ─────────────────────────────────────────────────────────

if (LIVE) {
  section('6. live database (--live)')
  ;(async () => {
    const { createClient } = require('@supabase/supabase-js')
    const { SERVICE_ROLE_KEY, SUPABASE_URL } = require('./env.js')
    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

    const { data: cols, error: colErr } = await db
      .from('ai_predictions')
      .select('id, model_version, prediction_kind, contributing_factors, data_window_start, data_window_end')
      .limit(1)

    if (colErr) {
      bad('ai_predictions has the provenance columns',
        `${colErr.message.slice(0, 120)} — apply database/migrations/20260831_ml_prediction_provenance.sql`)
    } else {
      ok('ai_predictions has the provenance columns')

      const { data: served } = await db
        .from('ai_predictions')
        .select('id, model_version, prediction_kind, contributing_factors, confidence_score, data_window_start')
        .in('prediction_kind', ['MODEL', 'BASELINE'])
        .limit(50)

      if (!served || served.length === 0) {
        // Not a failure: the batch job may simply not have run here. But it is
        // not a pass either, and saying "PASS" would misrepresent the evidence.
        console.log('  \x1b[33mN/A \x1b[0m no MODEL/BASELINE predictions served yet ' +
          '— run: python ml/serving/publish.py  (this section proves nothing until then)')
      } else {
        check(served.every(p => p.model_version), 'every served prediction has a model version')
        check(served.every(p => Number.isFinite(p.confidence_score)),
          'every served prediction has a numeric confidence')
        check(served.every(p => Array.isArray(p.contributing_factors) && p.contributing_factors.length > 0),
          'every served prediction has contributing factors')
        check(served.every(p => p.data_window_start), 'every served prediction has a data window')
        check(served.every(p => (p.contributing_factors || []).every(
          f => f && f.factor && f.detail && ['increases', 'decreases'].includes(f.direction))),
        'every contributing factor has the required shape')
      }
    }

    const { data: runs } = await db
      .from('ai_prediction_runs')
      .select('id, status, error_message, model_version, created_at')
      .order('created_at', { ascending: false })
      .limit(20)
    if (runs && runs.length) {
      const failedRuns = runs.filter(r => r.status === 'FAILED')
      console.log(`  \x1b[36mINFO\x1b[0m ${runs.length} recent runs, ${failedRuns.length} failed` +
        (failedRuns[0] ? ` (latest: "${failedRuns[0].error_message}")` : ''))
      check(runs.some(r => r.status === 'COMPLETED'),
        'at least one prediction run has completed')
    }

    finish()
  })().catch(err => {
    bad('live checks', String(err.message || err))
    finish()
  })
} else {
  finish()
}

function finish() {
  console.log(`\n${'='.repeat(64)}`)
  console.log(`${passed} passed, ${failed} failed`)
  if (failed) {
    console.log('\nFailures:')
    for (const f of failures) console.log(`  - ${f}`)
  }
  if (!LIVE) console.log('\n(run with --live to assert over the database as well)')
  process.exit(failed ? 1 : 0)
}

/**
 * Strip // and /* *\/ comments so a negative assertion cannot be satisfied — or
 * defeated — by prose. Crude but adequate: it is only ever used to decide
 * whether a code pattern is absent, and over-stripping can only make a check
 * stricter, never laxer.
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => l.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n')
}

/** Minimal RFC-4180 line parser — the snapshot may contain quoted commas. */
function parseCsvLine(line) {
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') inQuotes = false
      else cur += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}
