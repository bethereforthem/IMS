"""Port of the deployed heuristic in web/src/lib/crimeAnalysis.ts.

This exists so Task A is measured against **what officers actually see today**,
not against a strawman. The port is faithful to the parts that determine which
zones are produced: the 0.05-degree grid, the 14-day exponential decay, the
top-20%-or-1.5 hot-cell threshold, adjacency union-find, and the >=2-incident
cluster minimum.

Faithful in the parts that matter; explicitly NOT faithful in three, because the
inputs do not exist at weekly-panel resolution:

  - `severityBonus` needs an incident priority. The panel's sources carry no
    comparable field, so it is held at the MEDIUM value the TS would compute
    (priority 2 of 4 -> (2-1)/3 * 20 = 6.67 points). Constant across districts,
    so it cannot change any ranking.
  - `patternBonus` needs an hour-of-day distribution. At weekly granularity that
    is unavailable, so it takes the TS's own "no concentration" value of 5.
  - Coordinates in the snapshot are rounded to 2 dp (~1.1 km) for privacy. Grid
    cells are 0.05 degrees (~5.5 km), so this changes a cell assignment only for
    an incident already within ~1 km of a cell boundary.

Both constants shift every district's score by the same amount, which leaves the
ranking — and therefore average precision and ROC AUC — untouched. They do shift
absolute calibration, and that is stated in ml/RESULTS.md rather than buried.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from ims_ml import geo

DAY_MS = 86_400_000.0


def _decay_weight(age_days: float, halflife_days: float) -> float:
    return math.pow(0.5, age_days / halflife_days)


def hot_cell_threshold(weights: list[float], floor: float) -> float:
    """Mirror of `hotCellThreshold`: the 20th-percentile-from-top, floored.

    The TS indexes `sorted[floor(n * 0.2)]` on a descending sort, so this is the
    weight of the cell at the 20% mark, and never below `floor`.
    """
    if not weights:
        return floor
    s = sorted(weights, reverse=True)
    idx = max(0, int(len(s) * 0.2))
    return max(s[idx] if idx < len(s) else s[-1], floor)


def cluster(events: pd.DataFrame, as_of: pd.Timestamp, hcfg: dict, window_days: int = 90) -> list[dict]:
    """Run the deployed clustering as of `as_of`. Returns zero or more clusters.

    Returning an empty list is the same outcome an operator sees as the run
    failing with "No spatial clusters found".
    """
    step = hcfg["grid_step_deg"]
    halflife = hcfg["decay_halflife_days"]

    win = events[
        (events["ts"] <= as_of)
        & (events["ts"] > as_of - pd.Timedelta(days=window_days))
        & events["lat"].notna()
        & events["lng"].notna()
    ]
    if win.empty:
        return []

    cells: dict[tuple[int, int], dict] = {}
    for _, r in win.iterrows():
        lat, lng = float(r["lat"]), float(r["lng"])
        key = (math.floor(lat / step), math.floor(lng / step))
        c = cells.setdefault(key, {"row": key[0], "col": key[1], "weight": 0.0, "events": []})
        age = (as_of - r["ts"]).total_seconds() / 86400.0
        c["weight"] += _decay_weight(age, halflife)
        c["events"].append(r)

    threshold = hot_cell_threshold([c["weight"] for c in cells.values()], hcfg["hot_cell_min_weight"])
    hot = {k: v for k, v in cells.items() if v["weight"] >= threshold}
    if not hot:
        return []

    # Union-find over the same four neighbour offsets the TS uses.
    parent = {k: k for k in hot}

    def find(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k

    for (r0, c0) in list(hot):
        for dr, dc in ((0, 1), (1, 0), (1, 1), (-1, 1)):
            nb = (r0 + dr, c0 + dc)
            if nb in parent:
                parent[find((r0, c0))] = find(nb)

    groups: dict[tuple[int, int], list] = {}
    for k in hot:
        groups.setdefault(find(k), []).append(k)

    out: list[dict] = []
    for _, keys in groups.items():
        evs = [e for k in keys for e in hot[k]["events"]]
        if len(evs) < hcfg["min_incidents_cluster"]:
            continue
        wsum = sum(hot[k]["weight"] for k in keys)
        lat = sum(((k[0] * step) + step / 2) * hot[k]["weight"] for k in keys) / wsum
        lng = sum(((k[1] * step) + step / 2) * hot[k]["weight"] for k in keys) / wsum
        df = pd.DataFrame(evs)
        n7 = int((df["ts"] > as_of - pd.Timedelta(days=7)).sum())
        prev7 = int(((df["ts"] <= as_of - pd.Timedelta(days=7)) & (df["ts"] > as_of - pd.Timedelta(days=14))).sum())
        ratio = (2.0 if n7 > 0 else 1.0) if prev7 == 0 else n7 / prev7
        trend = "INCREASING" if ratio > 1.25 else ("DECREASING" if ratio < 0.75 else "STABLE")

        volume = min(len(evs) / 20.0, 1.0) * 40.0
        recency = min(n7 / 5.0, 1.0) * 20.0
        severity = min((2.0 - 1.0) / 3.0, 1.0) * 20.0   # see module docstring
        trend_bonus = 10.0 if trend == "INCREASING" else 0.0
        pattern = 5.0                                    # see module docstring
        confidence = min(round(volume + recency + severity + trend_bonus + pattern), 100)

        out.append({
            "center_lat": lat, "center_lng": lng, "confidence": float(confidence),
            "trend": trend, "n_events": len(evs), "n_7d": n7,
            "districts": sorted({d for d in (geo.nearest_district(float(e["lat"]), float(e["lng"])) for e in evs) if d}),
        })
    return sorted(out, key=lambda c: -c["confidence"])


class HeuristicScorer:
    """District-week scorer wrapping the deployed clustering.

    A district's score is the confidence of the highest-confidence cluster
    touching it, and 0 when no cluster does. That is exactly the information the
    current AI panel conveys — a district either appears as a hotspot with a
    confidence, or it does not appear.
    """

    name = "heuristic_deployed"

    def __init__(self, events: pd.DataFrame, hcfg: dict):
        self.events = events
        self.hcfg = hcfg
        self._cache: dict[pd.Timestamp, dict[str, float]] = {}

    def scores_at(self, as_of: pd.Timestamp) -> dict[str, float]:
        as_of = pd.Timestamp(as_of)
        if as_of not in self._cache:
            best: dict[str, float] = {}
            for c in cluster(self.events, as_of, self.hcfg):
                for d in c["districts"]:
                    best[d] = max(best.get(d, 0.0), c["confidence"])
            self._cache[as_of] = best
        return self._cache[as_of]

    def predict(self, panel_rows: pd.DataFrame) -> np.ndarray:
        """Score each (district, bucket) row using only data up to that bucket's end."""
        out = np.zeros(len(panel_rows), dtype=float)
        for i, (_, r) in enumerate(panel_rows.iterrows()):
            # The prediction for week t+1 is made at the end of week t.
            as_of = pd.Timestamp(r["bucket"]) + pd.Timedelta(days=7)
            out[i] = self.scores_at(as_of).get(r["district"], 0.0)
        return out / 100.0
