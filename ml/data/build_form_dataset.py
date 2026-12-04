#!/usr/bin/env python3
"""
build_form_dataset.py — the case + suspect intake forms, as ML-ready CSVs.

Three artefacts, one seed:

  data/datasets/crime_suspect_form_dataset.csv   SYNTHETIC, one row per case with
      its primary suspect, carrying every field the intake forms collect
      (web/src/lib/person-form-schema.ts and the case form in
      app/(dashboard)/rib/cases/new/page.tsx) plus the temporal and geographic
      features a model needs. This is the file to prototype against.

  data/datasets/district_week_panel.csv          SYNTHETIC, district x week panel
      built from the rows above, zero-weeks filled, with trailing-history
      features and a next-week label. This is the "where is crime excessive"
      framing (ml/config/default.yaml task_a_spatiotemporal uses the same unit).

  ml/data/derived/real_events_ml.csv             REAL, de-identified. One event
      per row, unioned from the existing snapshot tables (cases,
      community_threat_records, intelligence_events) with coordinates resolved
      to the district centroid. Gitignored: it is derived from restricted data.

WHY SYNTHETIC FOR THE BIG FILE. The honest corpus is ~150 events (see
ml/RESULTS.md — the deployed scorer is a baseline precisely because nothing
learned beats it on data that thin). A model cannot learn "where crime is
excessive" from 150 rows, and inventing real-looking crime rows would be worse
than useless: it would be a fabrication wearing the uniform of a finding. So
the large file is explicitly, structurally SYNTHETIC — spatial, temporal and
demographic signal is *injected* by the rules documented below, every row is
marked `is_synthetic = 1`, and every identifier column holds a placeholder
token rather than anything person-shaped. Train pipelines and UI demos on it;
report statistics only from real data.

RUN:  python ml/data/build_form_dataset.py            (from the repo root)
      python ml/data/build_form_dataset.py --rows 20000

Deterministic: same seed, same bytes. Column dictionary and caveats live in
data/datasets/README.md.
"""
from __future__ import annotations

import argparse
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
SEED = 20261005
START = date(2024, 10, 6)
END = date(2026, 10, 5)          # "today" when this file was authored

# ── The form vocabulary ─────────────────────────────────────────────────────
# Exactly the values the UI offers; nothing here is invented at write time.
# Case form: CATEGORIES / status select / clearance select / lead institution.
CATEGORIES = [
    'ARMED_ROBBERY', 'FRAUD', 'DRUG_OFFENSE', 'HOMICIDE', 'CORRUPTION',
    'TRAFFICKING', 'CYBERCRIME', 'TERRORISM', 'BORDER_VIOLATION',
    'ORGANIZED_CRIME', 'ROBBERY', 'DRUG_TRAFFICKING', 'SEXUAL_OFFENSE', 'OTHER',
]
CASE_STATUS = ['OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION', 'CLOSED']
CLEARANCE = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']
INSTITUTIONS = ['RIB', 'RNP', 'NISS', 'RDF', 'RCS']

# Person form (person-form-schema.ts)
SEX_OPTIONS = ['Male', 'Female']
MARITAL_OPTIONS = ['Single', 'Married', 'Divorced', 'Widowed']
EDUCATION_OPTIONS = [
    'None', 'Primary', 'Secondary (O-Level)', 'Secondary (A-Level)',
    'Vocational / TVET', 'Bachelor', 'Masters', 'PhD',
]
PROFESSIONS = [
    'Student', 'Farmer', 'Trader', 'Driver', 'Shopkeeper', 'Mechanic',
    'Civil servant', 'Unemployed', 'Hairdresser', 'Teacher', 'Miner',
    'Day labourer', 'IT technician', 'Boda boda rider', 'Nurse',
]
HEALTH_OPTIONS = ['Good', 'Fair', 'Poor']

# Snapshot vocabularies (kept identical so the two files can be compared).
SOURCE_TAGS = [
    'OFFICER_REPORT', 'COMMUNITY_REPORT', 'CCTV_NODE', 'NID_SCAN', 'NID_MANUAL',
    'FACE_SCAN', 'INTERPOL_FEED', 'SYSTEM_ALERT', 'PARTNER_QUERY',
]
SUSPECT_STATUS = ['ACTIVE', 'WANTED', 'ARRESTED', 'IN_CUSTODY', 'INTERPOL_FLAGGED', 'CONVICTED', 'RELEASED']
CUSTODY_STATUS = ['PRE_TRIAL', 'SENTENCED', 'RELEASED']

# ── Injected spatial / temporal structure ───────────────────────────────────
# These are RULES OF THUMB chosen to make the data learnable, not measurements.
# They are documented here, in data/datasets/README.md, and marked in the rows
# themselves (is_synthetic = 1) so nobody can quote them as findings.
URBAN_WEIGHT = {          # districts where reports concentrate regardless of type
    'Nyarugenge': 4.5, 'Gasabo': 4.0, 'Kicukiro': 4.2,
    'Musanze': 1.8, 'Huye': 1.6, 'Rubavu': 1.6, 'Muhanga': 1.4,
    'Rwamagana': 1.3, 'Nyagatare': 1.3, 'Rusizi': 1.4,
}
BORDER_DISTRICTS = {      # international borders / lake crossings
    'Rubavu', 'Rusizi', 'Nyagatare', 'Kirehe', 'Ngoma', 'Bugesera',
    'Gatsibo', 'Rutsiro', 'Nyabihu',
}
# Multipliers applied to a district's weight for a given category.
BORDER_BIAS = {'BORDER_VIOLATION': 7.0, 'DRUG_TRAFFICKING': 4.5, 'TRAFFICKING': 2.5,
               'ORGANIZED_CRIME': 2.0, 'DRUG_OFFENSE': 1.8}
# Per-category share of all incidents (sums to 1).
CATEGORY_SHARE = {
    'ROBBERY': 0.13, 'FRAUD': 0.12, 'ARMED_ROBBERY': 0.10, 'HOMICIDE': 0.05,
    'DRUG_OFFENSE': 0.08, 'DRUG_TRAFFICKING': 0.05, 'SEXUAL_OFFENSE': 0.08,
    'CYBERCRIME': 0.08, 'CORRUPTION': 0.06, 'TRAFFICKING': 0.05,
    'BORDER_VIOLATION': 0.06, 'ORGANIZED_CRIME': 0.05, 'TERRORISM': 0.02,
    'OTHER': 0.07,
}
CITY_BIAS = {'FRAUD': 3.2, 'CYBERCRIME': 4.0, 'CORRUPTION': 3.5, 'ROBBERY': 1.8,
             'ARMED_ROBBERY': 1.6, 'ORGANIZED_CRIME': 1.6}
KIGALI = {'Nyarugenge', 'Gasabo', 'Kicukiro'}
# Linear drift over the window, per district: >1 grows, <1 shrinks.
DISTRICT_TREND = {'Kicukiro': 0.9, 'Gasabo': 0.6, 'Rubavu': 0.7, 'Nyagatare': -0.5,
                  'Musanze': 0.3, 'Rusizi': -0.3, 'Bugesera': 0.5}
# Hour-of-day shapes (24 probabilities, normalised on use).
NIGHT_SHAPE = np.array([3, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 4, 5, 5, 4, 4], float)
DAY_SHAPE = np.array([1, 1, 1, 1, 1, 1, 1, 2, 4, 6, 7, 7, 6, 6, 7, 7, 6, 5, 4, 3, 2, 2, 1, 1], float)
EVENING_SHAPE = np.array([2, 2, 1, 1, 1, 1, 1, 2, 3, 4, 4, 4, 4, 4, 4, 4, 5, 6, 7, 7, 6, 5, 4, 3], float)
CATEGORY_HOUR_SHAPE = {
    'ROBBERY': NIGHT_SHAPE, 'ARMED_ROBBERY': NIGHT_SHAPE, 'DRUG_OFFENSE': NIGHT_SHAPE,
    'DRUG_TRAFFICKING': NIGHT_SHAPE, 'SEXUAL_OFFENSE': NIGHT_SHAPE,
    'FRAUD': DAY_SHAPE, 'CYBERCRIME': DAY_SHAPE, 'CORRUPTION': DAY_SHAPE,
}
WEEKEND_BIAS = {'ROBBERY': 1.35, 'ARMED_ROBBERY': 1.3, 'DRUG_OFFENSE': 1.4,
                'SEXUAL_OFFENSE': 1.25, 'ASSAULT': 1.3,
                'FRAUD': 0.75, 'CYBERCRIME': 0.8, 'CORRUPTION': 0.7}
# Category → likely lead institution (illustrative routing, not a real SOP).
INSTITUTION_BIAS = {
    'BORDER_VIOLATION': ['NISS', 'RNP'], 'TERRORISM': ['NISS'],
    'DRUG_TRAFFICKING': ['RNP'], 'DRUG_OFFENSE': ['RNP'],
    'FRAUD': ['RIB'], 'CORRUPTION': ['RIB'], 'CYBERCRIME': ['RIB'],
    'TRAFFICKING': ['RIB'], 'ORGANIZED_CRIME': ['RIB'], 'HOMICIDE': ['RNP'],
}
# Category → base threat level 1..5 (noise added, then clipped).
THREAT_BASE = {
    'HOMICIDE': 4.3, 'TERRORISM': 4.6, 'ORGANIZED_CRIME': 4.0, 'TRAFFICKING': 3.8,
    'ARMED_ROBBERY': 3.5, 'SEXUAL_OFFENSE': 3.6, 'DRUG_TRAFFICKING': 3.2,
    'DRUG_OFFENSE': 3.0, 'ROBBERY': 3.0, 'CYBERCRIME': 2.6, 'CORRUPTION': 2.5,
    'FRAUD': 2.4, 'BORDER_VIOLATION': 2.2, 'OTHER': 2.0,
}
CLEARANCE_BIAS = {   # how secret a category tends to be filed as
    'TERRORISM': 0.55, 'ORGANIZED_CRIME': 0.35, 'TRAFFICKING': 0.30,
    'DRUG_TRAFFICKING': 0.30, 'CORRUPTION': 0.25,
}
NATIONALITIES = ['RWA'] * 93 + ['COD', 'UGA', 'BDI', 'TZA', 'KEN', 'BFA', 'GBR', 'USA']


def district_frame() -> pd.DataFrame:
    """Districts with village counts (report propensity proxy), province, centroid."""
    div = pd.read_csv(ROOT / 'data' / 'Rwanda_Administrative_Divisions.csv')
    cent = pd.read_csv(ROOT / 'ml' / 'data' / 'reference' / 'rw_district_centroids.csv',
                       comment='#')
    counts = (div.groupby(['Province', 'District'])
                 .size().reset_index(name='villages'))
    df = counts.merge(cent[['district', 'lat', 'lng']],
                      left_on='District', right_on='district', how='left')
    if df['lat'].isna().any():
        missing = df.loc[df['lat'].isna(), 'District'].tolist()
        raise SystemExit(f'no centroid for districts: {missing}')
    df['base_weight'] = df['villages'] * df['District'].map(
        lambda d: URBAN_WEIGHT.get(d, 1.0))
    return df


def _day_offsets() -> tuple[list[int], list[int]]:
    """Offsets from START that are weekend days, and those that are not.

    Built once: rebuilding per row would dominate the runtime for no benefit.
    """
    span = (END - START).days
    wknd, wkday = [], []
    for off in range(span + 1):
        (wknd if (START + timedelta(days=off)).weekday() >= 5 else wkday).append(off)
    return wknd, wkday


_WEEKEND_OFFSETS, _WEEKDAY_OFFSETS = _day_offsets()


def sample_row(rng: np.random.Generator, i: int, districts: pd.DataFrame,
               geo_by_district: dict) -> dict:
    """One case + its primary suspect. All randomness flows through `rng`."""
    # 1. What kind of incident — first, because the category shapes when it
    #    happens: robbery and drug offences cluster on weekends, desk offences
    #    do not, and that difference is exactly what a temporal model should be
    #    able to find.
    cat_p = np.array([CATEGORY_SHARE[c] for c in CATEGORIES])
    category = CATEGORIES[rng.choice(len(CATEGORIES), p=cat_p / cat_p.sum())]

    # 2. When. Pick the kind of day first (category-biased), then a uniform day
    #    of that kind inside the window. Uniform-only sampling would flatten the
    #    weekend signal to the calendar's own 2/7 and lose it entirely.
    span = (END - START).days
    base = 2 / 7
    bias = WEEKEND_BIAS.get(category, 1.0)
    p_weekend = min(max(base * bias / (base * bias + (1 - base)), 0.05), 0.75)
    weekend = bool(rng.random() < p_weekend)
    offs = _WEEKEND_OFFSETS if weekend else _WEEKDAY_OFFSETS
    day_offset = int(offs[rng.integers(len(offs))])
    incident = START + timedelta(days=day_offset)
    t = day_offset / span

    # 3. Where. Weights depend on the category and on when (trend) it happened.
    w = districts['base_weight'].to_numpy(float).copy()
    if category in CITY_BIAS:
        w *= districts['District'].map(
            lambda d: CITY_BIAS[category] if d in KIGALI else 1.0).to_numpy()
    if category in BORDER_BIAS:
        w *= districts['District'].map(
            lambda d: BORDER_BIAS[category] if d in BORDER_DISTRICTS else 1.0).to_numpy()
    w *= districts['District'].map(
        lambda d: 1.0 + DISTRICT_TREND.get(d, 0.0) * t).to_numpy()
    if weekend:
        w *= districts['District'].map(
            lambda d: WEEKEND_BIAS.get(category, 1.0)).to_numpy()
    w = np.clip(w, 0.05, None)
    d_row = districts.iloc[rng.choice(len(districts), p=w / w.sum())]
    district = d_row['District']
    province = d_row['Province']
    sector, cell, village = geo_by_district[district][
        int(rng.integers(0, len(geo_by_district[district])))]

    # 4. What time of day.
    shape = CATEGORY_HOUR_SHAPE.get(category, EVENING_SHAPE)
    hour = int(rng.choice(24, p=shape / shape.sum()))
    minute = int(rng.integers(0, 60))

    # 5. The suspect (person form fields).
    age = int(np.clip(rng.normal(29, 9), 16, 72))
    sex = SEX_OPTIONS[0] if rng.random() < 0.66 else SEX_OPTIONS[1]
    if category in ('TRAFFICKING', 'SEXUAL_OFFENSE'):
        sex = SEX_OPTIONS[1] if rng.random() < 0.45 else sex
    nationality = NATIONALITIES[int(rng.integers(0, len(NATIONALITIES)))]
    if district in BORDER_DISTRICTS or category in ('BORDER_VIOLATION', 'DRUG_TRAFFICKING'):
        nationality = NATIONALITIES[int(rng.integers(0, len(NATIONALITIES)))]
    wid = min(age / 1200, 0.10)            # widowed share rises with age
    marital = MARITAL_OPTIONS[int(rng.choice(
        4, p=[0.55 - wid, 0.35, 0.07, 0.03 + wid]))]
    education = EDUCATION_OPTIONS[int(rng.choice(
        len(EDUCATION_OPTIONS), p=[0.08, 0.30, 0.28, 0.13, 0.09, 0.09, 0.025, 0.005]))]
    threat = int(np.clip(round(THREAT_BASE[category] + rng.normal(0, 0.7)), 1, 5))
    priors = int(np.clip(rng.poisson(0.4 + 0.35 * threat), 0, 9))
    criminal_record = bool(priors > 0 and rng.random() < 0.85)

    # 6. Case outcome.
    status = CASE_STATUS[int(rng.choice(
        4, p=[0.18, 0.40, 0.16, 0.26]))]
    # Shift mass from CONFIDENTIAL to TOP_SECRET for sensitive categories; the
    # cap keeps every probability non-negative (0.40 is the ceiling).
    b = min(CLEARANCE_BIAS.get(category, 0.0), 0.30)
    clearance = CLEARANCE[int(rng.choice(
        4, p=[0.15, 0.40 - b, 0.35, 0.10 + b]))]
    inst_pool = INSTITUTION_BIAS.get(category)
    lead = (inst_pool[int(rng.integers(len(inst_pool)))] if inst_pool and rng.random() < 0.7
            else INSTITUTIONS[int(rng.choice(len(INSTITUTIONS),
                                             p=[0.48, 0.30, 0.10, 0.06, 0.06]))])
    arrest_p = {'HOMICIDE': 0.9, 'ARMED_ROBBERY': 0.75, 'ROBBERY': 0.65,
                'FRAUD': 0.5, 'CYBERCRIME': 0.4, 'CORRUPTION': 0.45,
                'TERRORISM': 0.95, 'BORDER_VIOLATION': 0.6}.get(category, 0.55)
    if status == 'CLOSED':
        arrest_p = min(1.0, arrest_p + 0.2)
    arrest_made = bool(rng.random() < arrest_p)

    if arrest_made and status in ('PROSECUTION', 'CLOSED'):
        suspect_status = 'CONVICTED' if status == 'CLOSED' and rng.random() < 0.6 else 'IN_CUSTODY'
    elif arrest_made:
        suspect_status = 'ARRESTED'
    elif threat >= 4 and rng.random() < 0.35:
        suspect_status = 'WANTED'
    elif nationality != 'RWA' and rng.random() < 0.3:
        suspect_status = 'INTERPOL_FLAGGED'
    else:
        suspect_status = 'ACTIVE'
    if status == 'CLOSED' and suspect_status == 'CONVICTED':
        suspect_status = 'CONVICTED'
    if not arrest_made and suspect_status == 'ACTIVE' and rng.random() < 0.12:
        suspect_status = 'RELEASED'

    custody = sentence = ''
    if suspect_status in ('IN_CUSTODY', 'ARRESTED', 'CONVICTED'):
        custody = ('SENTENCED' if suspect_status == 'CONVICTED'
                   else CUSTODY_STATUS[int(rng.choice(3, p=[0.7, 0.1, 0.2]))])
    if custody == 'SENTENCED':
        sentence = round(float(np.clip(rng.lognormal(1.1, 0.8), 0.5, 40)), 1)

    violent = category in ('HOMICIDE', 'ARMED_ROBBERY', 'ROBBERY', 'SEXUAL_OFFENSE', 'ASSAULT')
    victims = int(np.clip(rng.poisson(1.4 if violent else 0.4), 0, 12))
    days_open = (int(rng.lognormal(3.6, 1.0)) + 1) if status == 'CLOSED' else ''
    case_key = f'SYN-CASE-{i:06d}'
    subj_key = f'SYN-SUBJ-{i:06d}'
    lat = round(float(d_row['lat']) + float(rng.normal(0, 0.035)), 3)
    lng = round(float(d_row['lng']) + float(rng.normal(0, 0.035)), 3)
    loc_name = f'{district} District, {province}'

    return {
        # provenance -------------------------------------------------------
        'case_id': case_key,
        'suspect_id': subj_key,
        'is_synthetic': 1,
        'generator_seed': SEED,
        # case form fields -------------------------------------------------
        'case_title': f'{category} — {district}',
        'category': category,
        'status': status,
        'clearance_level': clearance,
        'lead_institution': lead,
        'incident_date': incident.isoformat(),
        'incident_time': f'{hour:02d}:{minute:02d}',
        'location_name': loc_name,
        'summary': f'Synthetic training record {i}: {category.lower().replace("_", " ")} in {district}.',
        # geography --------------------------------------------------------
        'province': province,
        'district': district,
        'sector': sector,
        'cell': cell,
        'village': village,
        'location_lat': lat,
        'location_lng': lng,
        # temporal features ------------------------------------------------
        'week_start': (incident - timedelta(days=incident.weekday())).isoformat(),
        'year': incident.year,
        'month': incident.month,
        'quarter': (incident.month - 1) // 3 + 1,
        'weekday': incident.weekday(),
        'is_weekend': int(weekend),
        'hour': hour,
        'is_night': int(hour >= 22 or hour < 5),
        # suspect form fields ----------------------------------------------
        'full_name': f'SYNTH-SUBJECT-{i:06d}',
        'national_id_or_passport': f'SYN-NID-{i:07d}',
        'date_of_birth': f'{incident.year - age}-01-01',
        'age': age,
        'sex': sex,
        'nationality': nationality,
        'party_status': 'None',
        'telephone': f'SYN-078-{i:06d}',
        'email': f'synthetic{i}.ims.test',
        'alternative_contact': f'SYNTH-CONTACT-{i:06d}',
        'place_of_birth': district,
        'residential_address': f'{sector} Sector, {district} District',
        'domicile_address': f'{cell} Cell, {district} District',
        'father_name': f'SYNTH-PARENT-{i:06d}',
        'mother_name': f'SYNTH-PARENT-{i:06d}B',
        'spouse_name': 'NONE' if marital == 'Single' else f'SYNTH-SPOUSE-{i:06d}',
        'marital_status': marital,
        'number_of_children': int(np.clip(rng.poisson(1.6), 0, 10)),
        'profession': PROFESSIONS[int(rng.integers(len(PROFESSIONS)))],
        'education_level': education,
        'properties': 'NONE',
        'health_status': HEALTH_OPTIONS[int(rng.choice(3, p=[0.88, 0.09, 0.03]))],
        # derived labels / outcome ------------------------------------------
        'threat_level': threat,
        'suspect_status': suspect_status,
        'prior_records': priors,
        'criminal_record_found': int(criminal_record),
        'custody_status': custody,
        'sentence_years': sentence,
        'arrest_made': int(arrest_made),
        'victim_count': victims,
        'witness_count': int(np.clip(rng.poisson(1.5), 0, 15)),
        'exhibit_count': int(np.clip(rng.poisson(2.0), 0, 20)),
        'other_suspects': int(np.clip(rng.poisson(0.7), 0, 6)),
        'days_to_resolution': days_open,
        'source_tag': SOURCE_TAGS[int(rng.choice(
            len(SOURCE_TAGS),
            p=[0.38, 0.22, 0.10, 0.06, 0.05, 0.04, 0.03, 0.07, 0.05]))],
        'confidence': round(float(np.clip(rng.normal(0.78, 0.12), 0.3, 0.99)), 2),
    }


def build_synthetic(n: int) -> pd.DataFrame:
    rng = np.random.default_rng(SEED)
    districts = district_frame()

    div = pd.read_csv(ROOT / 'data' / 'Rwanda_Administrative_Divisions.csv')
    geo_by_district: dict[str, list[tuple[str, str, str]]] = {}
    for d, grp in div.groupby('District'):
        rows = list(zip(grp['Sector'], grp['Cell'], grp['Village']))
        geo_by_district[d] = rows

    frames = [sample_row(rng, i + 1, districts, geo_by_district)
              for i in range(n)]
    return pd.DataFrame(frames)


def build_panel(cases: pd.DataFrame) -> pd.DataFrame:
    """District x week counts, zero-weeks filled, trailing features, next-week label."""
    weeks = pd.date_range(START, END, freq='W-MON')
    week_labels = [w.date().isoformat() for w in weeks]
    districts = sorted(cases['district'].unique())

    counts = (cases.groupby(['district', 'week_start'])
              .size().rename('incident_count').reset_index())
    panel = pd.MultiIndex.from_product(
        [districts, week_labels], names=['district', 'week_start']).to_frame(index=False)
    panel = panel.merge(counts, on=['district', 'week_start'], how='left')
    panel['incident_count'] = panel['incident_count'].fillna(0).astype(int)

    violent = cases[cases['category'].isin(
        ['HOMICIDE', 'ARMED_ROBBERY', 'ROBBERY', 'SEXUAL_OFFENSE'])]
    v_counts = (violent.groupby(['district', 'week_start']).size()
                .rename('violent_count').reset_index())
    panel = panel.merge(v_counts, on=['district', 'week_start'], how='left')
    panel['violent_count'] = panel['violent_count'].fillna(0).astype(int)

    panel = panel.sort_values(['district', 'week_start']).reset_index(drop=True)
    panel['province'] = panel['district'].map(
        cases.drop_duplicates('district').set_index('district')['province'])

    # Trailing history (past only — no leakage from the future).
    grp = panel.groupby('district')['incident_count']
    panel['trailing_4w_mean'] = grp.transform(
        lambda s: s.shift(1).rolling(4, min_periods=1).mean()).round(2)
    panel['trailing_8w_mean'] = grp.transform(
        lambda s: s.shift(1).rolling(8, min_periods=1).mean()).round(2)
    panel['history_weeks'] = grp.transform(
        lambda s: s.shift(1).rolling(8, min_periods=0).count()).astype(int)

    # The target: is next week unusually heavy *against this district's own
    # recent history*? Elevated = next week exceeds 1.5x the trailing 8-week
    # mean, and the district has at least 4 weeks of history to compare to.
    panel['next_week_count'] = grp.shift(-1).fillna(-1).astype(int)
    eligible = panel['history_weeks'] >= 4
    panel['label_next_week_elevated'] = np.where(
        eligible & (panel['next_week_count'] >= 0)
        & (panel['next_week_count'] > panel['trailing_8w_mean'] * 1.5), 1, 0)
    panel['is_last_week'] = (panel['next_week_count'] < 0).astype(int)

    return panel[['province', 'district', 'week_start', 'incident_count',
                  'violent_count', 'trailing_4w_mean', 'trailing_8w_mean',
                  'history_weeks', 'next_week_count',
                  'label_next_week_elevated', 'is_last_week']]


def build_real_events() -> pd.DataFrame:
    """Union of the de-identified snapshot's event tables, district-resolved.

    Writes to ml/data/derived/ (gitignored) — never into a snapshot directory,
    and never with a column that deny_columns.json would refuse.
    """
    import json
    snap_root = ROOT / 'ml' / 'data' / 'snapshots'
    snaps = sorted(p for p in snap_root.iterdir() if p.is_dir())
    if not snaps:
        raise SystemExit('no snapshot found — run `python ml/data/extract.py` first')
    snap = snaps[-1]
    deny = json.loads((ROOT / 'ml' / 'config' / 'deny_columns.json').read_text())
    deny_terms = [t.lower() for t in deny['columns']]

    cent = pd.read_csv(ROOT / 'ml' / 'data' / 'reference' / 'rw_district_centroids.csv',
                       comment='#').set_index('district')
    div = pd.read_csv(ROOT / 'data' / 'Rwanda_Administrative_Divisions.csv')
    dist_prov = div.drop_duplicates('District').set_index('District')['Province'].to_dict()

    def read(name: str) -> pd.DataFrame:
        return pd.read_csv(snap / f'{name}.csv', encoding='utf-8-sig')

    rows: list[dict] = []

    def coords(district: str) -> tuple[float, float, str, str]:
        if district in cent.index:
            return (float(cent.loc[district, 'lat']), float(cent.loc[district, 'lng']),
                    dist_prov.get(district, ''), district)
        return (np.nan, np.nan, '', '')

    for _, r in read('cases').iterrows():
        lat, lng, prov, dist = coords(r.get('district') or '')
        ts = r.get('incident_date') or r.get('created_at') or ''
        rows.append({'event_date': str(ts)[:10], 'province': prov, 'district': dist,
                     'sector': '', 'lat': lat, 'lng': lng,
                     'source_table': 'cases', 'signal': r.get('category', ''),
                     'status': r.get('status', ''),
                     'clearance': r.get('clearance_level', ''),
                     'institution': r.get('lead_institution', ''),
                     'confidence': '', 'criminal_record_found': ''})

    for _, r in read('community_threat_records').iterrows():
        lat, lng, prov, dist = coords(r.get('district') or '')
        rows.append({'event_date': str(r.get('reported_at') or r.get('created_at') or '')[:10],
                     'province': r.get('province') or prov, 'district': dist,
                     'sector': r.get('sector') or '',
                     'lat': r.get('location_lat', lat), 'lng': r.get('location_lng', lng),
                     'source_table': 'community_threat_records',
                     'signal': r.get('insecurity_type', ''),
                     'status': r.get('status', ''), 'clearance': '',
                     'institution': 'COMMUNITY', 'confidence': '',
                     'criminal_record_found': ''})

    for _, r in read('intelligence_events').iterrows():
        lat, lng, prov, dist = coords(r.get('district') or '')
        if pd.isna(lat):
            lat, lng = r.get('location_lat', np.nan), r.get('location_lng', np.nan)
        rows.append({'event_date': str(r.get('event_timestamp') or '')[:10],
                     'province': prov, 'district': dist, 'sector': '',
                     'lat': lat, 'lng': lng, 'source_table': 'intelligence_events',
                     'signal': r.get('source_tag', ''), 'status': '',
                     'clearance': r.get('classification', ''),
                     'institution': r.get('institution', ''),
                     'confidence': r.get('confidence', ''),
                     'criminal_record_found': r.get('criminal_record_found', '')})

    df = pd.DataFrame(rows)
    df = df[df['event_date'].str.len() == 10].reset_index(drop=True)
    df['event_date'] = pd.to_datetime(df['event_date'], errors='coerce')
    df = df.dropna(subset=['event_date']).copy()
    df['event_date'] = df['event_date'].dt.date.astype(str)
    df['week_start'] = (pd.to_datetime(df['event_date'])
                        - pd.to_timedelta(pd.to_datetime(df['event_date']).dt.weekday,
                                          unit='D')).dt.date.astype(str)
    df['month'] = pd.to_datetime(df['event_date']).dt.month
    df['weekday'] = pd.to_datetime(df['event_date']).dt.weekday
    df['is_weekend'] = (df['weekday'] >= 5).astype(int)

    # Fail closed: no deny-listed column may survive into the derived file.
    leaked = [c for c in df.columns
              if any(term in c.lower() for term in deny_terms)
              and c not in deny.get('column_exemptions', {})]
    if leaked:
        raise SystemExit(f'deny-listed columns in derived output: {leaked}')

    out_dir = ROOT / 'ml' / 'data' / 'derived'
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / 'real_events_ml.csv'
    df.to_csv(out, index=False)
    return df


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--rows', type=int, default=5000,
                    help='synthetic case rows to emit (default 5000)')
    args = ap.parse_args()

    print(f'Seed {SEED} — window {START} .. {END}')

    cases = build_synthetic(args.rows)
    panel = build_panel(cases)

    out_dir = ROOT / 'data' / 'datasets'
    out_dir.mkdir(parents=True, exist_ok=True)
    cases_path = out_dir / 'crime_suspect_form_dataset.csv'
    panel_path = out_dir / 'district_week_panel.csv'
    cases.to_csv(cases_path, index=False)
    panel.to_csv(panel_path, index=False)

    real = build_real_events()

    # ── Validation ──────────────────────────────────────────────────────────
    checks: list[tuple[str, bool, str]] = []
    checks.append(('row count', len(cases) == args.rows, f'{len(cases)}'))
    checks.append(('no null cells', not cases.isna().any().any(),
                   f'{int(cases.isna().sum().sum())} nulls'))
    checks.append(('date window',
                   cases['incident_date'].min() >= START.isoformat()
                   and cases['incident_date'].max() <= END.isoformat(),
                   f"{cases['incident_date'].min()} .. {cases['incident_date'].max()}"))
    checks.append(('all 30 districts',
                   cases['district'].nunique() == 30,
                   f"{cases['district'].nunique()} districts"))
    checks.append(('form categories only',
                   set(cases['category']) <= set(CATEGORIES),
                   f"{cases['category'].nunique()} categories"))
    checks.append(('case status is form enum',
                   set(cases['status']) <= set(CASE_STATUS),
                   ', '.join(sorted(set(cases['status'])))))
    checks.append(('panel covers zero-weeks',
                   len(panel) == 30 * len(pd.date_range(START, END, freq='W-MON')),
                   f'{len(panel)} panel rows'))
    checks.append(('panel has both classes',
                   panel['label_next_week_elevated'].nunique() == 2,
                   f"elevated rate {panel['label_next_week_elevated'].mean():.2%}"))
    checks.append(('real events unioned',
                   len(real) > 100 and set(real['source_table']) == {
                       'cases', 'community_threat_records', 'intelligence_events'},
                   f"{len(real)} events"))
    checks.append(('no PII-shaped synthetic values',
                   not cases['telephone'].str.match(r'(\+?250|0)7[2-9]\d{7}').any()
                   and not cases['email'].str.contains('@').any(),
                   'placeholders only'))

    print()
    ok = True
    for name, passed, detail in checks:
        print(f'  {"PASS" if passed else "FAIL"}  {name:<32} {detail}')
        ok &= passed

    print('\n  By category:')
    for cat, n in cases['category'].value_counts().items():
        print(f'    {cat:<18} {n:>5}')
    print('\n  Top districts:')
    for d, n in cases['district'].value_counts().head(8).items():
        print(f'    {d:<18} {n:>5}')

    print(f'\nWrote {cases_path.relative_to(ROOT)}  ({len(cases)} rows x {cases.shape[1]} cols)')
    print(f'Wrote {panel_path.relative_to(ROOT)}  ({len(panel)} rows)')
    print(f'Wrote ml/data/derived/real_events_ml.csv  ({len(real)} rows, gitignored)')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
