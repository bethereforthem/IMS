# ml/ — the Sentinel prediction layer

An honest, evaluated ML pipeline for Sentinel:
a de-identified dataset, reproducible training, measured baselines, and a
serving path that replaces the deployed heuristic only where it beats it.

**The headline result is a negative one.** On the corpus available today, no
learned model beats a simple evaluated baseline on any framing that survives
scrutiny, and two of the three tasks cannot be evaluated at all. The deployed
scorer is therefore a baseline, not a model. Read [RESULTS.md](RESULTS.md) for
the numbers and [FAIRNESS.md](FAIRNESS.md) for what is deliberately not built.

---

## Reproduce everything from scratch

```bash
python -m venv .venv
.venv/Scripts/activate            # Windows;  source .venv/bin/activate elsewhere
pip install -r ml/requirements.txt

python ml/data/extract.py         # de-identified snapshot -> ml/data/snapshots/
python ml/training/run_all.py     # all three tasks, decisions, metrics reports
python ml/tests/run_tests.py      # verification suite
```

Reads `IMS_DB_URL`, `IMS_DB_USERNAME` and `IMS_DB_PASSWORD` from `backend/.env` —
the local PostgreSQL the backend uses. Hosts outside `IMS_DB_ALLOWED_HOSTS`
(default: this machine) and hosted services abroad are refused.

Runs on CPU in a few minutes. There is no GPU path and no deep learning: the
corpus is ~150 events, and anything heavier would be theatre.

Every result is pinned by three things recorded in each report — the **snapshot
id**, the **config hash**, and the **seed**. Same three, same numbers;
`tests/test_reproducibility.py` asserts it to 1e-12 per row.

## Serve predictions

```bash
# once: apply database/migrations/20260831_ml_prediction_provenance.sql
python ml/serving/publish.py --institution RNP --dry-run
python ml/serving/publish.py --institution RNP
python ml/serving/resolve_feedback.py          # ground-truth the feedback loop
```

`publish.py` writes `ai_prediction_runs`, `ai_predictions` and
`ai_insight_cache`, which the existing Next.js endpoints already read.
**No Python is ever in the request path** — a slow or broken model cannot stall
an officer's page load. It refuses to publish if the provenance columns are
missing.

## Verify

```bash
node web/scripts/verify-ml-pipeline.js          # static + snapshot + Python suite
node web/scripts/verify-ml-pipeline.js --live   # also assert over the database
```

The snapshot scan is deliberately implemented **twice** — once in Python where
the data is written, once in JavaScript over the files that landed on disk, both
reading the same `config/deny_columns.json`. A de-identification guarantee
checked only by the code that produced the data is that code agreeing with
itself.

---

## Layout

```
ml/
  config/
    default.yaml          every knob that changes a number in RESULTS.md
    deny_columns.json     SINGLE SOURCE OF TRUTH for what may never leave the DB
  ims_ml/                 shared core: config, PostgREST client, de-identification,
                          geography, timestamp parsing
  data/
    extract.py            DB -> versioned, de-identified snapshot + manifest
    DATA_SOURCES.md       every source, its licence, and honest applicability
    reference/            district centroids
    snapshots/            gitignored — restricted data
  features/               one module per task; every statistic strictly backward-looking
  models/
    heuristic.py          faithful port of web/src/lib/crimeAnalysis.ts
    baselines.py          the bar a model must clear
    registry.py           the candidate lineup
    calibrated.py         Platt scaling on a nested TEMPORAL holdout
  evaluation/
    splits.py             rolling origin; the only split used anywhere
    metrics.py            AP, calibration, per-district, block bootstrap, ship rule
    reports/              committed metrics reports (JSON + Markdown)
  training/               train_task_{a,b,c}.py, run_all.py
  serving/                publish.py, scorer.py, resolve_feedback.py
  tests/                  run_tests.py
  RESULTS.md              what beat what, by how much, and the recommendation
  FAIRNESS.md             proxies, exclusions, and what a false positive costs
  MODEL_CARD.md           the one scorer that is actually served
```

## The three tasks

| | question | verdict |
|---|---|---|
| **A** | Will an incident be recorded in this district next week? | Ship the **baseline**; no model beat it |
| **B** | Will this subject reappear in a later case? | **No-ship** — 6 positives among 22 eligible |
| **C** | Will this community report escalate? | **No-ship** — zero positives under all four candidate labels |

## Design decisions worth knowing before changing anything

- **Temporal splits only.** A random split on this panel puts a district's
  adjacent weeks on both sides and produces a meaningless number. `splits.py`
  explains it; `tests/test_no_leakage.py` proves the property behaviourally by
  perturbing the future and checking past features do not move. That test has
  already caught two real leaks — see RESULTS.md §1.
- **Empty weeks are rows.** A district-week with no incidents is an observation.
  Building the panel from observed events alone silently changes the question to
  "given an incident occurred, where?".
- **Pooled metrics are checked against the weeks that vary.** A test week with
  no positives anywhere rewards a scorer for detecting a *reporting outage*, not
  a crime pattern. This distinction reversed Task A's verdict.
- **Average precision, not accuracy or ROC AUC alone.** At a 12% base rate, ROC
  is flattered by the negative class. AP is always quoted against the no-skill
  line.
- **Calibration is a first-class metric.** The number shown to an officer is a
  claim. An uncalibrated 70% that means 27% is a lie with a uniform on.
- **Baselines include the deployed heuristic.** `models/heuristic.py` ports
  `crimeAnalysis.ts` so the comparison is against what officers see today.
- **A documented negative result is a completed task.** Shipping an unvalidated
  model into a national security system is the failure mode this package exists
  to avoid.

## If you are picking this up later

Start with [RESULTS.md](RESULTS.md) §2 — the register stopped receiving
community reports and cases after 11 July 2026, and that matters more than
anything in the models. It also explains the production "No spatial clusters
found" failure exactly: a 14-day decay half-life applied to data seven weeks
old leaves no grid cell above the hot-cell threshold.
