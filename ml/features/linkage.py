"""Task B: does a subject reappear in a later case?

Framing. The naive version of this task — "does this subject have >= 2 cases?" —
is unusable, because every feature describing the subject is derived from the
same set of cases that produces the label. The model would be told the answer.

The framing used here is a fixed-horizon survival question:

    As of a subject's FIRST recorded case, do they appear in another case
    within the next H days?

That imposes three disciplines the naive version lacks:

  1. **Features are frozen at the first case.** Nothing computed from a later
     case may enter.
  2. **Subjects whose horizon has not elapsed are censored out.** A subject
     first seen last week has not had a chance to reappear, and scoring them as
     a negative would teach the model that recent subjects are safe.
  3. **The split is on first-case date**, so training subjects genuinely precede
     test subjects.

Deliberately excluded features, and why — see ml/FAIRNESS.md §5:

  - `suspects.status` (WANTED / IN_CUSTODY / CONVICTED / ...) is the subject's
    CURRENT status, not their status at the first case. A subject who reappeared
    is far likelier to now read CONVICTED. Including it would leak the label
    backwards and produce a spectacular, worthless AUC.
  - `gender` and `nationality` are excluded from the feature set and retained
    only for the fairness audit. A model that raises a person's reoffending
    score because of their sex is not one this system should serve, whatever it
    does to average precision.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# Frozen at the first case; none derived from any later case.
FEATURE_COLUMNS = [
    "threat_level", "n_co_suspects", "is_primary_suspect",
    "prior_corrections", "prior_case_count",
    "case_is_violent", "case_is_organised", "institution_is_rib",
]

# Kept out of the model, used only to audit it.
AUDIT_COLUMNS = ["gender", "nationality", "owning_institution"]

VIOLENT = {"HOMICIDE", "SEXUAL_OFFENSE", "ROBBERY", "TRAFFICKING"}
ORGANISED = {"ORGANIZED_CRIME", "TERRORISM", "CORRUPTION", "CYBERCRIME", "FRAUD"}


def build_subjects(snap, cfg) -> tuple[pd.DataFrame, dict]:
    """One row per eligible subject, with features frozen at their first case."""
    horizon = int(cfg["task_b_linkage"].get("horizon_days", 90))

    cases = snap.table("cases")
    links = snap.table("case_suspects")
    suspects = snap.table("suspects")
    corrections = snap.table("corrections_records")

    cases = cases.assign(when=cases["incident_date"].fillna(cases["created_at"]))
    j = links.merge(cases[["case_key", "when", "category", "lead_institution"]],
                    on="case_key", how="inner")
    j = j.dropna(subset=["when", "subject_key"]).sort_values("when")

    diag: dict = {
        "links": int(len(links)),
        "links_with_case_date": int(len(j)),
        "horizon_days": horizon,
        # `added_at` is when the register was populated, not when the person was
        # linked to the offence. Ordering by it would put every subject in the
        # same fortnight and destroy the temporal split.
        "time_basis": "cases.incident_date (falling back to cases.created_at); "
                      "case_suspects.added_at is register-population time and is NOT used",
    }
    if j.empty:
        diag["error"] = "no case-subject links carry a usable case date"
        return pd.DataFrame(), diag

    data_end = j["when"].max()
    co_suspects = j.groupby("case_key")["subject_key"].nunique()

    rows = []
    for subject, sub in j.groupby("subject_key"):
        sub = sub.sort_values("when")
        first = sub.iloc[0]
        t0 = first["when"]
        horizon_end = t0 + pd.Timedelta(days=horizon)

        later = sub[sub["when"] > t0]
        reappears = bool((later["when"] <= horizon_end).any())
        observable = horizon_end <= data_end

        rows.append({
            "subject_key": subject,
            "first_case_at": t0,
            "horizon_end": horizon_end,
            "observable": observable,
            "label": int(reappears),
            "n_co_suspects": int(co_suspects.get(first["case_key"], 1)) - 1,
            "is_primary_suspect": int(str(first.get("role", "")) == "PRIMARY_SUSPECT"),
            "case_is_violent": int(str(first.get("category", "")) in VIOLENT),
            "case_is_organised": int(str(first.get("category", "")) in ORGANISED),
            "institution_is_rib": int(str(first.get("lead_institution", "")) == "RIB"),
            "prior_case_count": 0,   # by construction this IS the first case
        })

    df = pd.DataFrame(rows)

    sp = suspects.rename(columns={"subject_key": "subject_key"})
    df = df.merge(
        sp[["subject_key", "threat_level", "gender", "nationality", "owning_institution"]],
        on="subject_key", how="left",
    )
    df["threat_level"] = pd.to_numeric(df["threat_level"], errors="coerce").fillna(
        pd.to_numeric(suspects["threat_level"], errors="coerce").median()
    )

    # Prior custody, strictly before the first case.
    cr = corrections.dropna(subset=["subject_key"])[["subject_key", "intake_date"]]
    prior = df.merge(cr, on="subject_key", how="left")
    prior["is_prior"] = (prior["intake_date"].notna()) & (prior["intake_date"] < prior["first_case_at"])
    df["prior_corrections"] = prior.groupby("subject_key")["is_prior"].sum().reindex(df["subject_key"]).fillna(0).to_numpy()

    diag["subjects_total"] = int(len(df))
    diag["subjects_censored"] = int((~df["observable"]).sum())
    diag["censoring_rule"] = (
        f"a subject is scoreable only if first_case_at + {horizon}d <= the last case date "
        f"({data_end.date()}); otherwise the outcome has not had time to occur"
    )

    eligible = df[df["observable"]].copy().sort_values("first_case_at").reset_index(drop=True)
    diag["subjects_eligible"] = int(len(eligible))
    diag["positives"] = int(eligible["label"].sum())
    diag["base_rate"] = float(eligible["label"].mean()) if len(eligible) else None
    diag["first_case_year_counts"] = (
        eligible["first_case_at"].dt.year.value_counts().sort_index().to_dict() if len(eligible) else {}
    )
    diag["features_used"] = FEATURE_COLUMNS
    diag["features_excluded"] = {
        "suspects.status": "current status, not status at the first case — leaks the label backwards",
        "gender": "protected attribute; retained for the fairness audit only",
        "nationality": f"protected attribute, and constant in this corpus "
                       f"({suspects['nationality'].nunique()} distinct value)",
        "case_suspects.added_at": "register-population timestamp, not offence time",
    }
    return eligible, diag


def temporal_folds(df: pd.DataFrame, n_folds: int = 3, min_train: int = 12,
                   min_test: int = 3) -> list[tuple[np.ndarray, np.ndarray]]:
    """Expanding-origin folds over first-case date, with DISJOINT test blocks.

    Train is everything before the cut; test is the next block only, never "all
    remaining subjects". Testing on the whole tail at every cut would put the
    last subjects in every fold, so pooling the predictions would count them
    three times and report a base rate — and a confidence interval — computed
    from the same handful of people over and over.

    Rows are pre-sorted by `first_case_at`, so index order is time order.
    """
    n = len(df)
    if n < min_train + min_test:
        return []

    block = max(min_test, (n - min_train) // max(n_folds, 1))
    folds: list[tuple[np.ndarray, np.ndarray]] = []
    start = min_train
    while start < n and len(folds) < n_folds:
        stop = min(start + block, n)
        if stop - start < min_test:
            break
        folds.append((np.arange(0, start), np.arange(start, stop)))
        start = stop
    return folds
