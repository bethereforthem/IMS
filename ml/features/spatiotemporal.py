"""Task A: district x week incident-risk panel.

The question: **for each district, will at least one incident be recorded there
next week?**

Two construction decisions carry most of the weight, and both are the difference
between a meaningful number and a meaningless one.

1. **Empty weeks are rows.** A district-week with no incidents is an
   observation, not an absence. Building the panel from observed events alone
   would silently change the question to "given an incident occurred, where?" —
   a question no patrol commander asked.

2. **Every feature is shifted.** A feature for week *t* is computed from weeks
   strictly before *t*, and the label is week *t+1*. Expanding means use
   `.shift(1)` inside each district group. ml/tests/test_no_leakage.py asserts
   this by perturbing the future and checking the features do not move.

Deliberately NOT a feature: district identity (one-hot). It would let the model
encode "Kigali districts get more reports", which is substantially a statement
about where officers and village leaders are, not where crime is. The honest
form of that information — a district's own observed history — enters through
`hist_rate`, which at least updates as coverage changes. See ml/FAIRNESS.md §2.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from ims_ml import geo, timeutil

from . import temporal

# Columns a model may consume. Everything else in the panel is bookkeeping
# (district, bucket, label) or diagnostics.
FEATURE_COLUMNS = [
    "lag_1", "lag_2", "lag_4",
    "roll_4_mean", "hist_rate", "hist_total",
    "weeks_since_last", "national_lag_1", "alerts_lag_1",
]

CALENDAR_CANDIDATES = ["cal_month", "cal_is_rainy_season", "cal_has_umuganda", "cal_iso_week"]


def collect_events(snap, cfg) -> tuple[pd.DataFrame, dict]:
    """Union the geolocatable incident sources into (district, timestamp, source).

    Returns the events plus a diagnostics dict recording what each source
    contributed and what was dropped for want of a district — the drop rate is
    itself a finding and belongs in the report, not in a log nobody reads.
    """
    parts: list[pd.DataFrame] = []
    diag: dict = {"sources": {}, "dropped_no_district": {}}

    ctr = snap.table("community_threat_records")
    ok = ctr["district"].notna() & ctr["reported_at"].notna()
    parts.append(pd.DataFrame({
        "district": ctr.loc[ok, "district"],
        "ts": ctr.loc[ok, "reported_at"],
        "lat": ctr.loc[ok, "location_lat"],
        "lng": ctr.loc[ok, "location_lng"],
        "source": "community_report",
    }))
    diag["sources"]["community_threat_records"] = int(ok.sum())
    diag["dropped_no_district"]["community_threat_records"] = int((~ok).sum())

    ie = snap.table("intelligence_events")
    ok = ie["district"].notna() & ie["event_timestamp"].notna()
    parts.append(pd.DataFrame({
        "district": ie.loc[ok, "district"],
        "ts": ie.loc[ok, "event_timestamp"],
        "lat": ie.loc[ok, "location_lat"],
        "lng": ie.loc[ok, "location_lng"],
        "source": "intelligence_event",
    }))
    diag["sources"]["intelligence_events"] = int(ok.sum())
    diag["dropped_no_district"]["intelligence_events"] = int((~ok).sum())

    cs = snap.table("cases")
    when = cs["incident_date"].fillna(cs["created_at"])
    ok = cs["district"].notna() & when.notna()
    # `cases` carries no coordinates — only a free-text place resolved to a
    # district. It therefore contributes to the panel but is invisible to the
    # deployed grid heuristic, which is faithful to what that heuristic sees.
    parts.append(pd.DataFrame({
        "district": cs.loc[ok, "district"],
        "ts": when[ok],
        # Explicit float NaN, not pd.NA: an all-NA object column changes the
        # dtype of the concatenated result and pandas warns about it.
        "lat": np.full(int(ok.sum()), np.nan),
        "lng": np.full(int(ok.sum()), np.nan),
        "source": "case",
    }))
    diag["sources"]["cases"] = int(ok.sum())
    diag["dropped_no_district"]["cases"] = int((~ok).sum())

    events = pd.concat(parts, ignore_index=True)
    events = events[events["district"].isin(geo.district_list())].copy()
    events["bucket"] = timeutil.to_bucket(events["ts"], cfg["task_a_spatiotemporal"]["time_bucket"])
    # Drop to naive UTC once, here. Every downstream comparison is against a
    # bucket label, which is naive by construction, and mixing the two is a
    # reliable source of silent empty-result bugs.
    events["ts"] = events["ts"].dt.tz_convert("UTC").dt.tz_localize(None)
    return events.sort_values("ts").reset_index(drop=True), diag


def choose_window(events: pd.DataFrame, min_events_per_month: int = 5) -> tuple[pd.Timestamp, pd.Timestamp, dict]:
    """Restrict to the period in which the register was continuously collecting.

    The corpus contains a handful of historical cases going back to 2022 —
    roughly 0.25 events/month — alongside 2026's ~40/month. Spanning the panel
    across all of it would add ~200 near-empty district-weeks per district,
    driving the base rate toward zero and letting a model score well by
    predicting "nothing, ever".

    The rule: start at the earliest month from which EVERY subsequent month has
    at least `min_events_per_month` events. It is a coverage rule, not a
    cherry-pick — it is applied before any label is looked at, and the events it
    excludes are reported.
    """
    monthly = events.groupby(events["ts"].dt.to_period("M")).size().sort_index()
    start_period = monthly.index[-1]
    for period in reversed(monthly.index):
        if monthly[period] < min_events_per_month:
            break
        start_period = period
    start = start_period.start_time
    end = events["ts"].max()
    excluded = events[events["ts"] < start]
    return start, end, {
        "rule": f"earliest month from which every later month has >= {min_events_per_month} events",
        "monthly_counts": {str(k): int(v) for k, v in monthly.items()},
        "window_start": str(start.date()),
        "window_end": str(pd.Timestamp(end).date()),
        "events_excluded_as_backfill": int(len(excluded)),
        "events_in_window": int(len(events) - len(excluded)),
    }


def multi_source_window(events: pd.DataFrame, min_sources: int = 2) -> tuple[pd.Timestamp, pd.Timestamp, dict]:
    """The longest run of weeks in which at least `min_sources` sources reported.

    This backs the SENSITIVITY analysis, never the headline. Source
    participation is a property of the collection process rather than of the
    outcome, which is what makes it a legitimate window rule — unlike "weeks
    with at least N events", which selects on the very quantity being predicted
    and would inflate the base rate.

    Even so it is reported separately from the primary window, because on this
    corpus it lands on the six densest weeks and a reader is entitled to see
    what that selection did.
    """
    per_bucket = events.groupby("bucket")["source"].nunique().sort_index()
    best: list = []
    run: list = []
    for bucket, n in per_bucket.items():
        if n >= min_sources:
            run.append(bucket)
            if len(run) > len(best):
                best = list(run)
        else:
            run = []
    if not best:
        return None, None, {"rule": f">= {min_sources} sources per week", "weeks": 0}
    return best[0], best[-1], {
        "rule": f"longest contiguous run of weeks with >= {min_sources} of 3 sources reporting",
        "window_start": str(pd.Timestamp(best[0]).date()),
        "window_end": str(pd.Timestamp(best[-1]).date()),
        "weeks": len(best),
        "sources_per_week": {str(pd.Timestamp(k).date()): int(v) for k, v in per_bucket.items()},
    }


def build_panel(snap, cfg, window: tuple | None = None) -> tuple[pd.DataFrame, dict]:
    """Return (panel, diagnostics). One row per (district, week) with a label.

    `window` overrides the automatic coverage rule, for the sensitivity analysis.
    """
    tcfg = cfg["task_a_spatiotemporal"]
    freq = tcfg["time_bucket"]

    events, diag = collect_events(snap, cfg)
    if events.empty:
        raise ValueError("No geolocatable events in the snapshot — Task A cannot be built.")

    if window is not None:
        start, end = pd.Timestamp(window[0]), pd.Timestamp(window[1])
        window_diag = {"rule": "explicit override (sensitivity analysis)",
                       "window_start": str(start.date()), "window_end": str(end.date())}
    else:
        start, end, window_diag = choose_window(events)
    diag["window"] = window_diag
    diag["multi_source_window"] = multi_source_window(events)[2]

    events = events[(events["ts"] >= start) & (events["ts"] <= pd.Timestamp(end))].copy()

    buckets = timeutil.bucket_range(start, end, freq)
    districts = list(geo.district_list())

    panel = pd.MultiIndex.from_product([districts, buckets], names=["district", "bucket"]).to_frame(index=False)

    counts = events.groupby(["district", "bucket"]).size().rename("incidents").reset_index()
    panel = panel.merge(counts, on=["district", "bucket"], how="left")
    panel["incidents"] = panel["incidents"].fillna(0).astype(int)
    panel = panel.sort_values(["district", "bucket"]).reset_index(drop=True)

    g = panel.groupby("district", sort=False)["incidents"]

    # ── features, all strictly backward-looking ──────────────────────────────
    for lag in tcfg["lag_features"]:
        panel[f"lag_{lag}"] = g.shift(lag).fillna(0.0)

    # Two separate hazards here, and the obvious one-liner hits both.
    #
    # shift(1) BEFORE rolling: without it the window includes week t itself,
    # which is not observable when the prediction for t+1 is made.
    #
    # And re-group AFTER shifting. `g.shift(1)` returns a plain Series, so
    # calling `.rolling(4)` on it rolls across the WHOLE panel — the panel is
    # sorted by district, so each district's first weeks averaged in the
    # previous district's last weeks. That contaminated every row and made the
    # feature depend on how far the panel extended. Caught by
    # tests/test_no_leakage.py, not by reading the line.
    shifted = g.shift(1)
    panel["roll_4_mean"] = (
        shifted.groupby(panel["district"], sort=False)
        .rolling(4, min_periods=1).mean()
        .reset_index(level=0, drop=True).fillna(0.0)
    )
    panel["hist_total"] = g.shift(1).fillna(0.0).groupby(panel["district"]).cumsum()
    occurred = (panel["incidents"] > 0).astype(float)
    panel["hist_rate"] = (
        occurred.groupby(panel["district"]).shift(1)
        .groupby(panel["district"]).expanding().mean()
        .reset_index(level=0, drop=True).fillna(0.0)
    )
    panel["weeks_since_last"] = _weeks_since_last(panel, int(tcfg["weeks_since_last_cap"]))

    national = panel.groupby("bucket")["incidents"].sum().rename("national")
    panel["national_lag_1"] = panel["bucket"].map(national.shift(1)).fillna(0.0)

    alerts = snap.table("alerts")
    if not alerts.empty and alerts["created_at"].notna().any():
        a_bucket = timeutil.to_bucket(alerts["created_at"].dropna(), freq)
        a_counts = a_bucket.value_counts().sort_index()
        panel["alerts_lag_1"] = panel["bucket"].map(a_counts.shift(1)).fillna(0.0)
    else:
        panel["alerts_lag_1"] = 0.0

    panel = pd.concat([panel, temporal.calendar_features(panel["bucket"])], axis=1)

    # ── label: at least one incident NEXT week ───────────────────────────────
    panel["label"] = (
        panel.groupby("district", sort=False)["incidents"].shift(-1) > 0
    ).astype("float")
    # The final week has no successor to label against.
    labelled = panel[panel["label"].notna()].copy()
    labelled["label"] = labelled["label"].astype(int)

    cal_keep, cal_dropped = temporal.estimable_features(labelled, CALENDAR_CANDIDATES)
    diag["calendar"] = {"used": cal_keep, "dropped": cal_dropped}
    diag["panel"] = {
        "rows": int(len(labelled)),
        "districts": len(districts),
        "buckets": int(labelled["bucket"].nunique()),
        "bucket_freq": freq,
        "positives": int(labelled["label"].sum()),
        "base_rate": float(labelled["label"].mean()),
        "events_used": int(len(events)),
        "final_week_dropped_unlabelled": int(panel["label"].isna().sum()),
    }
    diag["source_mix_by_month"] = (
        events.assign(m=events["ts"].dt.to_period("M").astype(str))
        .groupby(["m", "source"]).size().unstack(fill_value=0).to_dict("index")
    )

    return labelled, diag


def feature_columns(diag: dict) -> list[str]:
    return FEATURE_COLUMNS + list(diag.get("calendar", {}).get("used", []))


def _weeks_since_last(panel: pd.DataFrame, cap: int) -> pd.Series:
    """Weeks since the district's last recorded incident, as of the prior week.

    Capped at a FIXED constant from config, and a district with no history yet
    reads that constant. An earlier version seeded the counter with the panel's
    own length, which made the feature depend on how many weeks the panel
    happened to extend — future information, and caught by
    tests/test_no_leakage.py rather than by review.
    """
    out = np.zeros(len(panel), dtype=float)
    for _, idx in panel.groupby("district", sort=False).groups.items():
        since = float(cap)
        for row in list(idx):
            out[row] = since
            since = 1.0 if panel.at[row, "incidents"] > 0 else min(since + 1.0, float(cap))
    return pd.Series(out, index=panel.index)
