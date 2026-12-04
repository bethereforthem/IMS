# data/datasets — ML-ready crime & suspect datasets

Three CSVs produced by [`ml/data/build_form_dataset.py`](../../ml/data/build_form_dataset.py).
Deterministic: `python ml/data/build_form_dataset.py` (repo root) regenerates
byte-identical files from seed `20261005`.

| File | Grain | Rows | What it is |
|---|---|---|---|
| `crime_suspect_form_dataset.csv` | 1 case + its primary suspect | 5,000 × 64 | **Synthetic.** Every field the intake forms collect, plus model features. The file to prototype against. |
| `district_week_panel.csv` | 1 district × 1 week | 3,150 | **Synthetic.** Zero-weeks filled, trailing history, next-week label. The "where is crime excessive" framing. |
| `ml/data/derived/real_events_ml.csv` | 1 real event | 162 | **Real, de-identified**, joined from the existing snapshot. Gitignored — same policy as the snapshot it comes from. |

---

## Read this first: what is real and what is not

The honest corpus in this project is ~150 events (see [`ml/RESULTS.md`](../../ml/RESULTS.md) —
that thinness is *why* the deployed scorer is a baseline rather than a model).
Two consequences:

1. **`crime_suspect_form_dataset.csv` and `district_week_panel.csv` are synthetic.**
   Every row carries `is_synthetic = 1` and `generator_seed = 20261005`. The
   spatial, temporal and demographic patterns in them are *injected by rules*
   documented in `build_form_dataset.py` — they are there so a model has
   something learnable to find, not because anyone measured them. Use them to
   train pipelines, compare algorithms, demo dashboards and test report
   generation. **Never quote a statistic from them as a finding about Rwanda.**
2. **`real_events_ml.csv` is real but tiny** (162 events across ~3 years). It is
   the file to report from, and it confirms what the synthetic data only
   approximates: a handful of events per district per quarter. Anything trained
   on it must be evaluated honestly, exactly as `ml/` already does.

Identifier columns in the synthetic file hold placeholder tokens
(`SYNTH-SUBJECT-000123`, `SYN-NID-0001234`, `SYN-078-000123`) rather than
anything person-shaped — deliberately not valid NID/phone/email formats, so a
synthetic row can never be mistaken for a person or trip the de-identification
patterns in [`ml/config/deny_columns.json`](../../ml/config/deny_columns.json).

---

## Column dictionary — `crime_suspect_form_dataset.csv`

Columns are named exactly as the intake forms name them
([`web/src/lib/person-form-schema.ts`](../../web/src/lib/person-form-schema.ts)
and the case form in `web/src/app/(dashboard)/rib/cases/new/page.tsx`), so a
form field maps 1:1 to a column.

### Provenance
| Column | Meaning |
|---|---|
| `case_id` | Synthetic case reference, `SYN-CASE-000001`… |
| `suspect_id` | Synthetic subject reference, `SYN-SUBJ-000001`… |
| `is_synthetic` | Always `1` in this file |
| `generator_seed` | `20261005` — the seed that produced the row |

### Case form fields
| Column | Values |
|---|---|
| `case_title` | `{CATEGORY} — {district}` |
| `category` | `ARMED_ROBBERY, FRAUD, DRUG_OFFENSE, HOMICIDE, CORRUPTION, TRAFFICKING, CYBERCRIME, TERRORISM, BORDER_VIOLATION, ORGANIZED_CRIME, ROBBERY, DRUG_TRAFFICKING, SEXUAL_OFFENSE, OTHER` — the form's 13 options plus `SEXUAL_OFFENSE`, which the database enum has |
| `status` | `OPEN, UNDER_INVESTIGATION, PROSECUTION, CLOSED` (the form's select) |
| `clearance_level` | `UNCLASSIFIED, CONFIDENTIAL, SECRET, TOP_SECRET` |
| `lead_institution` | `RIB, RNP, NISS, RDF, RCS` |
| `incident_date` | ISO date, 2024-10-06 … 2026-10-05 |
| `incident_time` | `HH:MM` |
| `location_name` | `{district} District, {province}` — same shape the real records use |
| `summary` | One-line synthetic description, < 80 chars (the de-identification ceiling) |

### Geography
`province, district, sector, cell, village` — a **real** Rwandan hierarchy
sampled from [`data/Rwanda_Administrative_Divisions.csv`](../Rwanda_Administrative_Divisions.csv)
(villages weighted by count and by an urban/border factor). `location_lat` /
`location_lng` are the district centroid
([`ml/data/reference/rw_district_centroids.csv`](../../ml/data/reference/rw_district_centroids.csv),
±5 km) plus within-district jitter.

### Temporal features
`week_start` (Monday), `year, month, quarter, weekday, is_weekend, hour, is_night`
(22:00–05:00, matching the SIEM's off-hours definition).

### Suspect (person) form fields
`full_name, national_id_or_passport, date_of_birth, age, sex, nationality,
party_status, telephone, email, alternative_contact, place_of_birth,
residential_address, domicile_address, father_name, mother_name, spouse_name,
marital_status, number_of_children, profession, education_level, properties,
health_status` — all 22 person-form keys plus `age` (derived from
`date_of_birth` and the incident year). Option lists (`sex`, `marital_status`,
`education_level`) are the form's own constants.

### Outcome / label columns
| Column | Values |
|---|---|
| `threat_level` | 1–5 |
| `suspect_status` | `ACTIVE, WANTED, ARRESTED, IN_CUSTODY, INTERPOL_FLAGGED, CONVICTED, RELEASED` |
| `prior_records`, `criminal_record_found` | prior-conviction count / flag |
| `custody_status` | `PRE_TRIAL, SENTENCED, RELEASED` or empty |
| `sentence_years` | set when `custody_status = SENTENCED` |
| `arrest_made` | 0/1 |
| `victim_count, witness_count, exhibit_count, other_suspects` | counts |
| `days_to_resolution` | set when `status = CLOSED` |
| `source_tag` | `OFFICER_REPORT, COMMUNITY_REPORT, CCTV_NODE, NID_SCAN, NID_MANUAL, FACE_SCAN, INTERPOL_FEED, SYSTEM_ALERT, PARTNER_QUERY` |
| `confidence` | 0.30–0.99 |

---

## Column dictionary — `district_week_panel.csv`

| Column | Meaning |
|---|---|
| `province, district, week_start` | the panel key; all 30 districts × 105 weeks, **zero-weeks included** (empty weeks are rows, per `ml/`'s own rule) |
| `incident_count` | synthetic incidents that week |
| `violent_count` | subset: homicide, armed robbery, robbery, sexual offence |
| `trailing_4w_mean`, `trailing_8w_mean` | the district's own mean over the previous 4/8 weeks — **past only, no leakage** |
| `history_weeks` | how many prior weeks exist (0–8) |
| `next_week_count` | target for regression (`-1` on the final week) |
| `label_next_week_elevated` | 1 when `next_week_count > trailing_8w_mean × 1.5` with ≥ 4 weeks of history. Positive rate ≈ 27% |
| `is_last_week` | 1 where no next week exists (exclude from evaluation) |

---

## Three framings, mapped to the three goals

**1. Where is crime excessive?** Train on `district_week_panel.csv` to predict
`label_next_week_elevated` (or regress `next_week_count`), then map the
predictions back onto district centroids. Baseline to beat: last week's count.

**2. Reports over a given period.** Filter the case-level file by
`incident_date` and group:

```python
import pandas as pd
d = pd.read_csv('data/datasets/crime_suspect_form_dataset.csv')
period = d[(d.incident_date >= '2026-01-01') & (d.incident_date <= '2026-03-31')]
period.groupby('district').agg(cases=('case_id', 'count'),
                               suspects=('suspect_id', 'count'),
                               arrested=('arrest_made', 'sum'))
```

**3. Evaluate.** Split by time, never at random — train on the first ~70% of
weeks, test on the rest. A random split leaks the future into the past on a
panel like this and produces numbers that do not reproduce.

A minimal baseline that trains in seconds:

```python
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import classification_report
# features: trailing_4w_mean, trailing_8w_mean, incident_count, violent_count,
#           province/district encodings; label: label_next_week_elevated
```

---

## Regenerating / extending

```bash
python ml/data/build_form_dataset.py                 # 5,000 rows (default)
python ml/data/build_form_dataset.py --rows 20000    # bigger
python ml/data/build_form_dataset.py && echo $?      # exits non-zero if a check fails
```

The script self-validates ten checks on every run (row count, no nulls, date
window, all 30 districts, form enums only, panel coverage, label balance, real
union size, no PII-shaped values) and prints the distributions so a regression
in the injected structure is visible immediately.

The real join needs a snapshot first (`python ml/data/extract.py`, which needs
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` in `web/.env.local`). It re-checks
every emitted column against `deny_columns.json` and refuses to write if any
would be refused — de-identification is enforced on write, not assumed.

**Fairness:** any model trained here decides where officers look next. Read
[`ml/FAIRNESS.md`](../../ml/FAIRNESS.md) before acting on one — a district with
more reports is not necessarily a district with more crime, and the synthetic
structure described above is a hypothesis, not a measurement.
