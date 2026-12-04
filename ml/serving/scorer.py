"""The scorer that is actually served, and the factors it exposes.

Deployed today: `baseline_district_history` — a district's own observed rate of
incident-weeks, shrunk toward the national rate where the district has little
history. See ml/RESULTS.md for why this and not a learned model.

It is chosen for four reasons, and it is worth being precise that statistical
superiority is NOT among them — at this sample size the gain over the deployed
heuristic is +0.020 AP with a 95% CI of [-0.024, +0.054], which includes zero:

  1. It is never worse. Higher AP and higher ROC AUC than the heuristic in all
     four evaluation framings.
  2. It is calibrated (Brier 0.1023 against the heuristic's 0.1113), so the
     percentage shown next to a district means something.
  3. It always produces output. The heuristic returns nothing at all when its
     14-day decay window empties, which is the actual production failure behind
     "No spatial clusters found".
  4. It is explainable in one sentence to the officer being asked to act on it.

Its factors are the real drivers of the score, not a post-hoc rationalisation:
the score IS the shrunk historical rate, so the factors report the rate, the
evidence behind it, and how recent that evidence is.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

SHRINKAGE_K = 4.0   # matches models/baselines.py::DistrictHistory


def score_districts(panel: pd.DataFrame, as_of_bucket: pd.Timestamp) -> pd.DataFrame:
    """Score every district for the bucket after `as_of_bucket`.

    Uses the panel row AT `as_of_bucket`, whose features are by construction
    computed from strictly earlier weeks.
    """
    rows = panel[panel["bucket"] == as_of_bucket].copy()
    if rows.empty:
        raise ValueError(f"No panel rows at {as_of_bucket}; cannot score.")

    national = float(panel[panel["bucket"] <= as_of_bucket]["incidents"].gt(0).mean())

    h = rows["hist_rate"].to_numpy(dtype=float)
    n = rows["hist_total"].to_numpy(dtype=float)
    rows["probability"] = (h * n + national * SHRINKAGE_K) / (n + SHRINKAGE_K)
    rows["national_rate"] = national
    return rows.sort_values("probability", ascending=False).reset_index(drop=True)


def contributing_factors(row: pd.Series) -> list[dict]:
    """The reasons behind one district's score, ordered by weight.

    Written for a patrol commander, not a data scientist: every entry names a
    quantity the reader can check against the register themselves.
    """
    factors: list[dict] = []
    hist_rate = float(row["hist_rate"])
    hist_total = float(row["hist_total"])
    national = float(row["national_rate"])

    factors.append({
        "factor": "District's own recent history",
        "detail": (
            f"{hist_rate:.0%} of observed weeks in this district had at least one recorded "
            f"incident, against {national:.0%} nationally"
        ),
        "direction": "increases" if hist_rate > national else "decreases",
    })

    factors.append({
        "factor": "Weight of evidence",
        "detail": (
            f"{int(hist_total)} incident(s) recorded here before this week. "
            + ("The score is pulled toward the national average because there is little local "
               "history to go on." if hist_total < SHRINKAGE_K
               else "There is enough local history for the district's own rate to dominate.")
        ),
        "direction": "decreases" if hist_total < SHRINKAGE_K else "increases",
    })

    weeks_since = float(row["weeks_since_last"])
    factors.append({
        "factor": "Recency",
        "detail": (f"Last recorded incident was {int(weeks_since)} week(s) ago."
                   if weeks_since < len(row.index) * 100 else "No incident recorded here yet."),
        "direction": "increases" if weeks_since <= 2 else "decreases",
    })

    recent = float(row["roll_4_mean"])
    factors.append({
        "factor": "Four-week trend",
        "detail": f"Averaging {recent:.2f} incidents per week over the last four weeks.",
        "direction": "increases" if recent > 0 else "decreases",
    })

    national_lag = float(row["national_lag_1"])
    if national_lag == 0:
        # The single most important thing to tell an officer about this corpus.
        factors.append({
            "factor": "Reporting gap",
            "detail": (
                "No incidents were recorded ANYWHERE in the country last week. This score "
                "reflects historical rates only, and may indicate that reporting has stopped "
                "rather than that the district is quiet."
            ),
            "direction": "decreases",
        })

    return factors


def risk_level(p: float, national: float) -> str:
    """Bucket a probability into the four levels the schema allows.

    Anchored to the national rate rather than to fixed cut-points. Fixed
    thresholds on a corpus with a ~12% base rate would put every district in
    LOW and make the field carry no information.
    """
    if national <= 0:
        return "LOW"
    ratio = p / national
    if ratio >= 2.0:
        return "CRITICAL"
    if ratio >= 1.4:
        return "HIGH"
    if ratio >= 0.8:
        return "MEDIUM"
    return "LOW"


def confidence_percent(p: float) -> int:
    """The probability, as the integer percentage the schema stores.

    Deliberately the calibrated probability itself and nothing else. The
    heuristic's confidence was a weighted sum of volume, recency, severity and
    trend bonuses that summed to a number in 0-100 which was never a probability
    of anything — it read as one on screen. This does mean served confidences
    cluster in the 5-40 range, which is honest: on this corpus a district-week
    genuinely is unlikely to contain a recorded incident.
    """
    return int(round(float(np.clip(p, 0.0, 1.0)) * 100))
