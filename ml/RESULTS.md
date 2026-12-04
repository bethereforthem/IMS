# Results

Snapshot `20260831_9a00298a46e9` · evaluation config `b6c6a5f5a70f` · seed `20260831`
Generated 2026-08-31. Reproduce with `python ml/training/run_all.py`.

> The snapshot directory name embeds the config hash **at extraction time**
> (`9a00298a46e9`); the reports record the config hash **at evaluation time**
> (`b6c6a5f5a70f`). They differ because the decision rule and two feature
> settings changed after extraction — the `extraction:` block did not, so the
> snapshot is still the right input. Both hashes are recorded in every JSON
> report so any number here can be traced to the exact settings behind it.

---

## Summary

| Task | Best baseline | Best model | Verdict |
|---|---|---|---|
| **A** — district-week incident risk | `district_history` AP **0.1478** | `poisson_occurrence` AP 0.2807 | **NO-SHIP the model.** The gain vanishes (+0.008) once weeks with no incidents anywhere are excluded, and in the dense window the model is *significantly worse* than the baseline. |
| **B** — reappearance in a later case | officer threat level AP **0.6667** | `random_forest_depth3` AP 0.6000 | **NO-SHIP.** 6 positives among 22 eligible subjects. Every model is *worse* than the officer's own rating. |
| **C** — escalation of a community report | — | — | **NO-SHIP.** Zero positives under all four candidate label definitions. Nothing to learn. |

**Recommendation: replace the deployed heuristic with the calibrated
`district_history` baseline, and deploy no learned model.** Reasoning in §6.

The binding constraint throughout is sample size, not modelling. The corpus is
~150 geolocatable events, and the register **stopped receiving community reports
and cases after 11 July 2026** — a fact that turns out to matter more than any
model in this document (§2).

---

## 1. Task A — spatio-temporal incident risk

**Question.** For each of Rwanda's 30 districts, will at least one incident be
recorded there next week?

**Panel.** 510 district-weeks (30 districts × 17 weeks), 63 positive, base rate
**12.4%**, built from 120 events. Sources: 40 community reports, 55 intelligence
events with coordinates, 38 cases whose free-text location resolved to a
district. 17 intelligence events and 13 cases were dropped for having no
resolvable district, and that is reported rather than imputed.

**Split.** Rolling origin — train on weeks `[0, k)`, test on week `k`, advance.
11 folds, 330 pooled out-of-sample rows, 36 positives. The split is verified
in-process by `evaluation/splits.assert_no_leakage`, and the features are
verified behaviourally (perturb the future, confirm past features do not move)
by `tests/test_no_leakage.py`.

**Calendar features: all rejected.** Over a 112-day corpus, `cal_month`,
`cal_is_rainy_season` and `cal_iso_week` are seasonal terms fitted to less than
one annual cycle — they measure trend, not season. `cal_has_umuganda` was
observed in 3 distinct weeks. The pipeline records each rejection with its
reason. The nine surviving features are all autoregressive or historical.

### Results (pooled, out-of-sample)

| scorer | AP | lift over base | ROC AUC | Brier | ECE |
|---|---|---|---|---|---|
| `baseline_prior` | 0.1428 | 1.00× | 0.5822 | 0.1001 | — |
| `baseline_persistence` | 0.1184 | 0.83× | 0.5346 | ranking only | — |
| **`baseline_district_history`** | **0.1478** | **1.04×** | **0.6056** | **0.1023** | 0.021 |
| `baseline_ewma` | 0.1238 | 0.87× | 0.5234 | ranking only | — |
| `heuristic_deployed` | 0.1279 | 0.90× | **0.5297** | 0.1113 | — |
| `logistic_l2` | 0.2792 | 1.96× | 0.7470 | 0.2166 | 0.26 |
| **`poisson_occurrence`** | **0.2807** | **1.97×** | 0.7586 | 0.1604 | **0.248** |
| `random_forest_depth3` | 0.2475 | 1.73× | 0.7633 | ranking only | — |
| `logistic_l2_calibrated` | 0.2160 | 1.51× | 0.6631 | 0.0939 | 0.05 |
| `poisson_occurrence_calibrated` | 0.2578 | 1.81× | 0.6968 | 0.1061 | 0.08 |
| `random_forest_depth3_calibrated` | 0.2279 | 1.60× | 0.7585 | 0.1158 | 0.10 |

`baseline_seasonal_naive` could not be computed: it needs a year-ago
observation for every test bucket and the corpus spans 112 days. Reported as
inapplicable rather than omitted.

### The finding that reverses the verdict

Taken at face value the table looks like a win: `poisson_occurrence` beats the
best baseline by **+0.1330 AP**, roughly doubling precision over the no-skill
line, with ROC AUC 0.76 against the baseline's 0.61.

**The gain is an artefact.** Six of the eleven test weeks contain *no positives
at all*:

| test week | positives (of 30 districts) |
|---|---|
| 2026-06-09 → 06-30 | 8, 13, 7, 7 |
| **2026-07-07 → 08-04** | **0, 0, 0, 0, 0** |
| 2026-08-11 | 1 |
| 2026-08-18 | 0 |

Across an all-negative week, a scorer is rewarded for predicting "nothing,
anywhere". The models have `national_lag_1` and `roll_4_mean`; when national
reporting collapses those go to zero and the models correctly predict nothing.
That is **detecting a reporting outage**, not discriminating between districts.
Pooled average precision cannot tell the two apart.

Restricting to the five weeks whose label actually varies — the question a
patrol commander has, *given that something will happen somewhere, where?* —
the gain does not survive:

| framing | model AP | baseline AP | gain | 95% CI | excludes zero |
|---|---|---|---|---|---|
| pooled, 11 weeks | 0.2807 | 0.1478 | **+0.1330** | — | — |
| **restricted, 5 varying weeks** | 0.3156 | 0.3079 | **+0.0078** | **[-0.097, +0.177]** | **no** |
| sensitivity window, pooled | 0.2380 | 0.2645 | −0.0265 | [-0.148, +0.045] | no |
| **sensitivity, 2 varying weeks** | 0.2380 | 0.3298 | **−0.0918** | **[-0.228, -0.005]** | **yes — model is WORSE** |

Once the all-negative weeks are removed, the +0.133 pooled advantage collapses
to **+0.008** — statistically and practically indistinguishable from the
baseline. In the dense six-week window the model is **significantly worse** than
the baseline: the CI excludes zero on the wrong side.

The pooled advantage was almost entirely the models' ability to predict
"nothing, anywhere" during the reporting outage.

A condition making this check binding —
`require_gain_within_varying_buckets` — was added to `config/default.yaml`
**after** seeing the first primary result. That is recorded in a dated comment
at the rule itself rather than folded in silently: a decision rule changed after
seeing results is only defensible if the change is visible.

### A leakage bug found by the leakage test, and what it changed

The first version of these numbers was higher, and wrong.
`tests/test_no_leakage.py` perturbs the future and asserts that past features do
not move. It caught two defects that structural split-checking cannot see:

1. **`roll_4_mean` rolled across the whole panel.** `g.shift(1)` returns a plain
   Series, so the subsequent `.rolling(4)` ignored district boundaries — the
   panel is sorted by district, so each district's early weeks averaged in the
   *previous district's* last weeks.
2. **`weeks_since_last` was seeded from the panel's own length**, making the
   feature depend on how far the panel extended.

Both are fixed. The effect on the verdict, which is why this is reported rather
than quietly corrected:

| framing | before fix | after fix |
|---|---|---|
| pooled gain | +0.1713 | +0.1330 |
| **restricted gain (5 varying weeks)** | **+0.1173** | **+0.0078** |
| **sensitivity, restricted** | −0.0213 (CI spans 0) | **−0.0918 (CI excludes 0)** |

The conclusion did not change, but the margin did — before the fix the models
looked close to useful under the restricted framing, and after it they do not.
A contaminated feature was inflating apparent skill, which is exactly what the
test exists to catch.

With the corrected features, Task A is **NO-SHIP** on both windows: the best
model fails the calibration limit (ECE 0.248 vs 0.15) *and* shows no gain where
the label varies.

### Sensitivity analysis

The primary window is chosen by a coverage rule applied without reference to any
label (earliest month from which every later month has ≥5 events → 2026-05-01).
The sensitivity window is the longest run of weeks in which ≥2 of the 3 sources
reported — 2026-06-02 to 2026-07-07, six weeks, 180 district-weeks, base rate
25.6%. Source participation is a property of collection, not of the outcome,
which is what makes it a legitimate second framing rather than cherry-picking.

Both framings agree: no learned model beats the baseline on evidence.

### Per-district performance

Aggregates hide the case that matters. For `district_history`, AP is defined in
only 14 of 30 districts — the other 16 had no positive district-week in any test
fold, so no per-district number exists for them. Kigali's three districts
(Nyarugenge, Gasabo, Kicukiro) carry the most evidence and the highest scores;
most rural districts contribute one or two events total. **A national claim
about this model's accuracy would be a claim about Kigali.** Full breakdown in
`evaluation/reports/task_a_20260831_9a00298a46e9.json` under `per_district`.

---

## 2. The finding that matters more than the models

**The register stopped receiving geolocated incidents after 11 July 2026.**

| week | community reports | cases | intelligence events | total |
|---|---|---|---|---|
| 2026-06-02 → 07-07 | 6–8 /wk | 1–3 /wk | 6–13 /wk | **15–23 /wk** |
| 2026-07-14 → 08-11 | 0 | 0 | 0 | **0** |
| 2026-08-18 | 0 | 0 | 8 (all one district) | 8 |

Five consecutive weeks with nothing recorded anywhere in the country is not a
crime finding; it is a data-collection failure — a broken sync, a stalled
intake process, or reporting that quietly stopped. **This is the highest-value
output of the entire task**, and no amount of modelling substitutes for fixing
it. The serving job raises it as a CRITICAL insight
(`serving/publish.py::_insights`) whenever the most recent week is empty
nationally.

It also explains the production failure the task description mentions. The
deployed heuristic decays incidents with a **14-day half-life**. Run on
2026-08-31, the most recent real incidents are ~50 days old and carry weight
0.5^(50/14) ≈ **0.085** each. Roughly 120 incidents spread across ~30 grid cells
give no cell anything near the **1.5** hot-cell threshold — so no cells are hot,
no clusters form, and the run fails with **"No spatial clusters found"**. The
heuristic is not broken; it is correctly reporting that it has no recent data,
in a message that does not say so.

---

## 3. Task B — reappearance in a later case

**Question.** As of a subject's first recorded case, do they appear in another
case within 90 days?

Framed as fixed-horizon survival, which imposes three disciplines the naive
"has ≥2 cases?" version lacks: features frozen at the first case, subjects whose
horizon has not elapsed censored out, and a split on first-case date.

Time ordering comes from `cases.incident_date`, **not** `case_suspects.added_at`
— the latter clusters entirely in 2026-06-30 → 07-17 because that is when the
register was populated, and using it would collapse every subject into the same
fortnight.

| quantity | value |
|---|---|
| case–subject links | 75 (all with a usable case date) |
| distinct subjects | 54 |
| censored (horizon not elapsed) | 32 |
| **eligible** | **22** |
| **positives** | **6** (27.3%) |

| scorer | AP | ROC AUC |
|---|---|---|
| `baseline_prior` | 0.6000 | 0.5750 |
| **`baseline_officer_threat_level`** | **0.6667** | **0.6000** |
| `logistic_l2` | 0.5667 | 0.5250 |
| `poisson_occurrence` | 0.5667 | 0.5250 |
| `random_forest_depth3` | 0.6000 | 0.5750 |

**NO-SHIP.** Six positives is below the 25 this task requires before any number
counts as evidence, so the table above is a diagnostic, not a result. Even taken
at face value it points the wrong way: every model is at or below the officer's
own threat rating, and the best model's gain is **−0.0667** with a CI of
[−0.167, 0.000].

Excluded features, and why:
- **`suspects.status`** — the subject's *current* status. Someone who reappeared
  is far likelier to now read CONVICTED, so including it leaks the label
  backwards and would produce a spectacular, worthless AUC.
- **`gender`, `nationality`** — protected attributes, retained only for the
  fairness audit. `nationality` is constant (RWA) in this corpus anyway.

A bug found and fixed during this work: the first implementation of the
expanding-origin split used "all remaining subjects" as each test set, so the
last subjects appeared in every fold and pooled metrics counted them three
times. Fixed to disjoint test blocks in `features/linkage.py::temporal_folds`;
the AP for the officer baseline moved from an inflated 0.8052 to 0.6667.

---

## 4. Task C — escalation risk for a community-reported subject

**NO-SHIP. There is no label.** All four escalation definitions the schema
supports are degenerate across all 40 community reports:

| candidate label | definition | positives |
|---|---|---|
| `escalated_flag` | `escalated` is true | **0** / 40 |
| `case_opened` | report linked to a formal case | **0** / 40 |
| `status_advanced` | status moved beyond `REPORTED` | **0** / 40 |
| `escalation_reason_recorded` | any `escalation_reasons` entry | **0** / 40 |

Every report in the register sits at `status = REPORTED`, `escalated = false`,
with no case attached. The register records that reports were *filed*; it
records nothing about what happened next.

This is the task with the **highest stakes for an individual** — an escalation
score attaches a risk number to a named person on the strength of a neighbour's
report, and that number would be visible at a checkpoint — and it has the least
evidence of the three. It stays unbuilt. The pipeline is implemented and
enumerates every label so the verdict can be checked rather than trusted; it
will produce a first evaluation as soon as outcomes are recorded (roughly 20
escalated reports). That is a data-collection change, not a modelling one.

---

## 5. What was wrong before this work

Three things, all now fixed and all verified by
`web/scripts/verify-ml-pipeline.js`:

1. **The panel displayed a fabricated accuracy.** `getFeedbackAccuracy` returned
   `0.7` when `ai_prediction_feedback` was empty, and it has always been empty —
   so every run rendered a green **"Model Accuracy: 70%"**. That is precisely
   the number an officer uses to decide how much to trust a zone. It now returns
   `null` below five submissions and the panel renders *"not yet measured"*.

2. **Predictions carried no provenance.** A confidence percentage appeared next
   to a district with nothing recording what produced it, what it was computed
   from, or why. Added by
   `database/migrations/20260831_ml_prediction_provenance.sql` and rendered by
   `PredictionProvenance` in the panel. Legacy rows are labelled *"Unattributed
   prediction"* rather than shown as though validated.

3. **Feedback could never become a label.** `ai_prediction_feedback` recorded a
   commander's opinion with no record of *which window* it judged, so it could
   not be checked against what actually happened. The route now stores the
   window, and `serving/resolve_feedback.py` fills in ground truth once the
   window closes. `accurate` (opinion) and `observed_incident` (truth) are kept
   deliberately separate — a model trained on `accurate` would learn to agree
   with its users and grow more confident as it grew less informative.

A silent data-loss bug was also found and fixed in extraction: PostgREST returns
timestamps with fractional seconds only when the value has them, and
`pd.to_datetime` inferred one format from the first row and coerced the rest to
`NaT`. **58 of 72 intelligence events were being silently dropped**, and the
extractor reported a four-day corpus. See `ims_ml/timeutil.py`.

---

## 6. Recommendation

**Deploy `baseline_district_history`. Deploy no learned model. Fix the reporting
gap first.**

The case for the baseline over the deployed heuristic is *not* statistical
superiority — at this sample size the gain is **+0.0199 AP with a 95% CI of
[−0.0239, +0.0540]**, which includes zero. It is:

1. **Never worse.** Higher AP and higher ROC AUC in all four framings (pooled
   and restricted, primary and sensitivity windows).
2. **Calibrated.** Brier 0.1023 vs 0.1113, ECE 0.021. The percentage next to a
   district is a probability. The heuristic's "confidence" was a sum of volume,
   recency, severity and trend bonuses that landed in 0–100 and read as a
   percentage without being one.
3. **It always produces output.** The heuristic returns nothing when its decay
   window empties — the actual production failure.
4. **Explainable in one sentence** to the officer asked to act on it: this
   district's own observed rate, shrunk toward the national average in
   proportion to how little local history exists.

The deployed heuristic's ROC AUC is **0.5297** (0.5099 in the dense window).
That is chance. It should be retired on that basis alone.

**What would change the verdict on the models.** Nothing about the architecture
— `tests/test_synthetic_recovery.py` shows the same pipeline, features, split
and scorers recover an injected spatio-temporal signal comfortably, so the null
result is a property of the data and not of the code. What is needed is data:
roughly two years of community reports at the pre-July rate (~20/month, ≈480
events) would make Task A genuinely testable. Acquisition priorities are in
`data/DATA_SOURCES.md` §5.

**Ordered actions:**

1. Investigate why no community reports or cases have been recorded since
   11 July 2026. Nothing else in this document matters as much.
2. Apply `database/migrations/20260831_ml_prediction_provenance.sql`.
3. Run `python ml/serving/publish.py --institution RNP` on a weekly schedule.
4. Retire the `crimeAnalysis.ts` clustering path once (3) is verified in
   production.
5. Let commander feedback accrue; re-run `train_task_a.py` when
   `resolve_feedback.py` has resolved ~50 windows.
6. Re-evaluate all three tasks at 6 and 12 months. The decision rules in
   `config/default.yaml` are unchanged and will apply mechanically.
