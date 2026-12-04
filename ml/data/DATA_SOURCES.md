# Data sources

Everything the prediction layer could legitimately learn from, what it is
licensed for, and an honest assessment of whether it applies to Rwanda.

The short version: **the only data currently used to train or serve anything is
internal (§1) plus the administrative geography in §2.** Nothing in §3 is used
to fit a deployed model, and §4 explains why that is a deliberate refusal rather
than an unfinished integration.

---

## 1. Internal — the IMS register

Extracted by `ml/data/extract.py` into a de-identified snapshot. Licence: not
applicable; this is the operator's own data, processed under the system's
mandate. Retention and access follow the register's own rules, and the snapshot
is gitignored.

| Table | Rows (2026-08-31) | Time span | Spatial granularity | Used for |
|---|---|---|---|---|
| `community_threat_records` | 40 | 2026-06-03 → 2026-07-11 | district + sector + coords | Task A signal, Task C label |
| `intelligence_events` | 72 | 2026-06-03 → 2026-08-22 | coords (55 of 72), district derived | Task A signal |
| `cases` | 51 | 2022-08-03 → 2026-07-22 | free-text place → district (~80% resolve) | Task A signal, Task B label |
| `case_suspects` | 75 | 2026-06-30 → 2026-07-17 | — | Task B linkage |
| `suspects` | 99 | 2026-03-20 → 2026-07-17 | — | Task B features |
| `corrections_records` | 36 | 2008-05-30 → 2026-07-05 | facility | Task B features |
| `alerts` | 122 | 2026-06-03 → 2026-08-30 | — | Task A covariate |
| `ai_prediction_feedback` | 0 | — | prediction zone | **future** supervised labels |

Honest assessment of this corpus:

- **It is about 150 geolocatable events over roughly three months.** That is the
  binding constraint on this entire task. Sample size, not model architecture,
  is what limits every number in `../RESULTS.md`.
- **`case_suspects.added_at` is not when the person was linked to the case.** It
  clusters in a two-week window (2026-06-30 → 2026-07-17) because that is when
  the register was populated, while the cases themselves span 2022–2026. Task B
  therefore takes its time ordering from `cases.incident_date`, never from
  `added_at`.
- **`corrections_records.intake_date` reaches back to 2008** but only 36 rows
  do, so it supports subject-level history features and nothing time-series.
- **`ai_prediction_feedback` is empty.** The 70% "historical feedback accuracy"
  the analyze route currently reports is a hardcoded default
  (`getFeedbackAccuracy` returns `0.7` when there are no rows), not a measurement.
  Fixed in this package — see `../RESULTS.md` §5.

---

## 2. External — used

### [R1] Rwanda administrative divisions

- **File**: `data/Rwanda_Administrative_Divisions.csv` (repo root), 14,837 rows —
  Province → District → Sector → Cell → Village.
- **Provenance**: already in this repository and already authoritative for the
  application; `web/scripts/generate-locations.js` builds the app's location
  selector and the `rw_*` reference tables from it.
- **Licence**: Rwandan administrative boundary names are public administrative
  fact. No redistribution restriction applies to the name hierarchy.
- **Granularity**: 5 provinces, 30 districts, 416 sectors, 2,149 cells, 14,837
  villages.
- **Applicability**: complete and exact. This is the real hierarchy, not a proxy.
- **Used for**: validating that every district referenced by the models exists,
  and fixing the Task A spatial unit at district level.

### [R2] District administrative-centre coordinates

- **File**: `ml/data/reference/rw_district_centroids.csv` (30 rows).
- **Provenance**: approximate coordinates of each district's administrative
  centre, cross-checked against the geocoded reports already in the register.
  Accuracy roughly ±5 km.
- **Licence**: geographic coordinates of public administrative centres are
  public fact.
- **Applicability**: adequate for placing a district-level marker; **not**
  adequate for anything sub-district, and never used as one. Note [R1] carries
  names only — no coordinates — which is why this file exists separately.
- **Deliberate design choice**: predictions are drawn at the district centre,
  *not* at the empirical centroid of observed incidents. With one or two
  community reports per district, an empirical centroid is the reported person's
  home. See `../FAIRNESS.md` §3.

### [R3] Calendar covariates

- **Provenance**: computed, not downloaded — day of week, ISO week, month, and
  Rwanda's two rainy seasons (Mar–May, Oct–Dec) as used by the existing
  heuristic in `web/src/lib/crimeAnalysis.ts`.
- **Licence**: n/a.
- **Applicability**: the seasonal split is real for Rwanda. **But the corpus
  spans June–August 2026 only** — one dry season, no rainy season observed at
  all. Seasonality is therefore *unmeasurable* here, and the pipeline records it
  as unmeasurable rather than fitting a seasonal term to a single season. The
  existing panel's "SEASONAL_PATTERN" insight asserts a pattern the data cannot
  support; see `../RESULTS.md` §5.

---

## 3. External — evaluated and documented, not used

### [E1] NISR — National Institute of Statistics of Rwanda

- **What**: Rwanda's official statistical agency. Publishes the Population and
  Housing Census, EICV household survey, Labour Force Survey, and statistical
  yearbooks that include justice- and security-sector aggregates.
- **Licence**: NISR publications and microdata are released under NISR's terms;
  aggregate publications are freely usable with attribution, and microdata
  requires a data request and use agreement.
- **Coverage / granularity**: national and district level, annual or multi-year.
- **Applicability — honest**: this is genuinely Rwandan data and would be the
  right denominator source. Two blockers:
  1. **Granularity mismatch.** Annual district figures cannot inform a *weekly*
     district forecast. They would enter as a constant per district, which for a
     30-row-per-week panel is indistinguishable from a district fixed effect the
     model already has.
  2. **Denominator, not signal.** Its real value is turning incident *counts*
     into incident *rates* per capita. That matters enormously for fairness —
     see `../FAIRNESS.md` §2 on population-density confounding — and it is the
     single highest-value external integration when this corpus grows. It is
     documented here as the recommended next acquisition, with a specific ask:
     district population from the most recent census.
- **Status**: **not integrated.** Adding a constant per district to a panel this
  small would inflate apparent performance without adding information.

### [E2] Rwanda Meteorology Agency / open weather reanalysis

- **What**: daily rainfall and temperature by station or grid cell.
- **Licence**: Meteo Rwanda operates a data portal with request-based access;
  ERA5 reanalysis (Copernicus C3S) is openly licensed with attribution and
  covers Rwanda at ~31 km resolution.
- **Coverage / granularity**: daily, sub-district for ERA5.
- **Applicability — honest**: weather–crime coupling is a real and replicated
  effect, and at daily × district resolution this would be a *legitimate*
  covariate rather than a proxy. The blocker is again the corpus: with ~13 weeks
  of observations, adding a weather feature spends degrees of freedom the
  evaluation cannot pay for. Worth revisiting at roughly two years of data.
- **Status**: **not integrated**, recommended second.

### [E3] Rwanda public holidays and the national calendar

- **What**: gazetted public holidays, Umuganda (last Saturday of each month),
  Kwibuka commemoration period (7–13 April and the surrounding 100 days).
- **Licence**: public administrative fact.
- **Applicability — honest**: plausibly the highest-signal cheap covariate,
  because these dates change movement and gathering patterns nationally. The
  corpus covers June–August 2026, which contains Liberation Day (4 July) and
  three Umuganda Saturdays. Three occurrences of a monthly event cannot support
  an estimated effect.
- **Status**: **not integrated**, but the feature builder has the hook
  (`features/temporal.py::calendar_features`) so it can be turned on without a
  redesign.
- **Handle Kwibuka with care.** Any model that learns "elevated risk during the
  genocide commemoration period" and surfaces that to officers at checkpoints is
  a serious harm even if statistically correct. See `../FAIRNESS.md` §4.

---

## 4. External crime datasets — deliberately refused for training

Established public crime corpora exist and are tempting precisely because they
are large: Chicago Police reported crime (~8M rows, City of Chicago open data
licence), UK `data.police.uk` street-level crime (Open Government Licence v3),
Los Angeles and New York equivalents. Each is orders of magnitude larger than
this register.

**They are not used to train anything that is served to an officer.** The
reasons, stated plainly:

1. **Distributional mismatch.** These are dense, high-income, heavily-policed
   urban jurisdictions. Rwanda's incident base rate, offence mix, urban/rural
   split, road network, reporting culture and policing model all differ. A model
   fit to Chicago's spatial autocorrelation structure encodes Chicago, and there
   is no evidence it transfers. Transfer would have to be *demonstrated* on
   Rwandan held-out data — and with ~150 events there is not enough held-out
   data to demonstrate it either way. Pretraining here would produce a
   confident model with an unmeasurable error rate, which is worse than the
   heuristic it would replace.

2. **Label mismatch.** "Reported crime" in these datasets is an artefact of that
   jurisdiction's reporting and recording practice. Rwanda's community-reporting
   channel (`community_threat_records`, filed by village leaders) has no
   equivalent in any of them.

3. **Legal and mandate mismatch.** Training a national security instrument on
   foreign policing data imports that jurisdiction's enforcement priorities —
   including its documented racial disparities in recorded crime — into
   decisions about Rwandan residents. Chicago and LA arrest data in particular
   is widely evidenced as reflecting differential enforcement rather than
   differential offending. Laundering that through a model and presenting the
   output as a neutral risk score is not defensible, and no licence permits it
   away.

4. **The licences do permit it.** OGL v3 and the Chicago open data terms would
   allow this technically. The refusal is on validity and ethics, not licensing.
   Saying so matters: the constraint is one we are choosing, not one imposed.

**What they ARE legitimately used for — architecture validation only.**
`ml/tests/test_synthetic_recovery.py` generates a synthetic panel with a *known*
injected spatio-temporal signal and asserts the pipeline recovers it. That
proves the code can find structure when structure exists, which is exactly the
question left open when the real corpus yields a null result. It uses no foreign
data at all, only a simulator — which is cleaner than a real foreign dataset for
the same purpose, because the ground truth is known by construction.

---

## 5. What to acquire next, in priority order

1. **More of the register's own data, over more time.** Nothing else comes
   close. Every negative result in `../RESULTS.md` is a sample-size result. Two
   years of community reports at the current rate (~20/month) would be ~480
   events and would make Task A genuinely testable.
2. **Officer feedback** via `/api/v1/ai-intelligence/feedback` — the only source
   of *outcome* labels the system can generate itself. Currently 0 rows. Wired
   in this package (`features/feedback.py`) so it accrues from now on.
3. **[E1] NISR district population** — converts counts to rates and removes the
   density confound. Small, static, high value.
4. **[E3] Rwanda holiday calendar** — cheap, and the hook already exists.
5. **[E2] Weather** — real effect, but only once there are enough weeks to
   estimate it.
