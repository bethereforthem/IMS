# Model card — `baseline_district_history`

The only scorer served to officers. Everything else evaluated in this package is
documented in `RESULTS.md` and **not deployed**.

| | |
|---|---|
| **Version** | `task_a-baseline_district_history-20260831_9a00298a46e9` |
| **Kind** | Evaluated baseline (not a learned model) |
| **Task** | Will at least one incident be recorded in this district next week? |
| **Output** | One calibrated probability per district per week |
| **Trained on** | Snapshot `20260831_9a00298a46e9`, window 2026-05-01 → 2026-08-22 |
| **Evaluation** | Rolling-origin temporal split, 11 folds, 330 out-of-sample rows |
| **Owner** | IMS prediction layer (`ml/`) |
| **Reproduce** | `python ml/training/run_all.py` |

---

## What it does

For district *d* in week *t*, the score is *d*'s own observed rate of
incident-weeks, shrunk toward the national rate in proportion to how little
local history exists:

```
p = (hist_rate * n + national_rate * 4) / (n + 4)
```

`hist_rate` is the share of *d*'s prior weeks containing at least one recorded
incident; `n` is the count of prior incidents; the constant 4 is the shrinkage
strength. Every quantity is computed from weeks strictly before *t*.

That is the whole model. It has no learned parameters, which is the point: it
can be explained to the officer acting on it in one sentence, and the number it
outputs is checkable by hand against the register.

## Measured performance

Pooled out-of-sample, rolling-origin, 330 district-weeks (36 positive, 12.4%
base rate):

| metric | value | comparison |
|---|---|---|
| Average precision | **0.1478** | no-skill line 0.1428; deployed heuristic 0.1279 |
| ROC AUC | **0.6056** | deployed heuristic 0.5297 (chance) |
| Brier score | **0.1023** | deployed heuristic 0.1113 (lower is better) |
| Expected calibration error | **0.021** | limit for deployment 0.15 |

**This is a weak model, and the numbers say so.** An AP of 0.148 against a
0.143 no-skill line is a lift of 1.04×. Its ranking ability is modest
(AUC 0.61) and its advantage over the deployed heuristic is **+0.020 AP with a
95% CI of [−0.024, +0.054] — which includes zero**.

It is deployed because it is never worse than the incumbent, is well calibrated,
always produces output, and is explainable — not because it is good. See
`RESULTS.md` §6 for the full argument.

## Intended use

- **Advisory** allocation of routine patrol attention across districts, one week
  ahead.
- Read alongside the contributing factors and the data window shown with every
  prediction.

## Out of scope — do not use for

- **Any decision about an individual.** It contains no person-level information
  and predicts nothing about any person.
- **Justifying a stop, search, detention, or any adverse action.** Stated in
  every served explanation and in the UI beneath every prediction.
- **Sub-district targeting.** The unit is the district. Predictions are drawn at
  the district administrative centre with a 15 km radius, deliberately —
  see `FAIRNESS.md` §3.
- **Resource decisions with lasting consequences** (staffing, budget, station
  siting). It has 17 weeks of evidence.
- **Claiming a crime rate.** It predicts whether an incident will be *recorded*,
  which depends on reporting as much as on offending.

## Limitations

1. **Sample size dominates everything.** ~150 events over 17 weeks. Every
   negative result in `RESULTS.md` is a sample-size result.
2. **The training window contains a five-week reporting outage** (2026-07-14 →
   2026-08-11, nothing recorded anywhere). The model's history features reflect
   that gap.
3. **Counts are not population-normalised.** Kigali's ranking at the top is
   partly density and partly reporting infrastructure. `FAIRNESS.md` §2.
4. **Confidences cluster in the 5–40% range.** Correct, not a defect: at a 12%
   base rate most district-weeks genuinely contain nothing. A top-ranked
   district is still more likely than not to see nothing recorded, and the
   served explanation says so.
5. **No seasonality.** Every calendar feature was rejected for want of a full
   annual cycle.
6. **Feedback accuracy is unmeasured.** Zero commander submissions exist. The
   panel shows "not yet measured" rather than a default.

## Ethical considerations

Summarised from `FAIRNESS.md`:

- District identity is **excluded** as a feature to limit the
  patrol → more-recorded-incidents → higher-score feedback loop. `hist_rate`
  carries the information in a form that updates with coverage.
- No names, national IDs, photographs or free text reach `ml/data`; identifiers
  are HMAC surrogates and coordinates are degraded to ~1.1 km.
- Predictions are placed at administrative centres, never at the centroid of
  observed incidents — with 1–2 community reports per district, an empirical
  centroid would circle a reported person's home.
- The two tasks that would score named individuals (B and C) are **not
  deployed**.

## Monitoring and review

Retrain and re-evaluate with `python ml/training/run_all.py` when any of:

- the reporting gap is resolved and new data accrues;
- ~50 commander feedback windows have been resolved by
  `ml/serving/resolve_feedback.py`;
- six months elapse.

Review triggers requiring a **human fairness review**, not just a rerun, are
listed in `FAIRNESS.md` §7.

The decision rules in `config/default.yaml` are unchanged and apply
mechanically. If a learned model clears them on a larger corpus — including the
`require_gain_within_varying_buckets` condition — this card is replaced.
