#!/usr/bin/env python
"""Close the feedback loop: check what actually happened in each predicted window.

    python ml/serving/resolve_feedback.py
    python ml/serving/resolve_feedback.py --dry-run

`ai_prediction_feedback.accurate` is a commander's OPINION. This job fills
`observed_incident` — the register's own answer to the same question — for every
submission whose window has closed.

Keeping the two apart matters. Agreement between them is evidence the officer
and the register see the same reality; disagreement is itself a finding, and
collapsing them into one column would hide it. Only `observed_incident` is a
supervised label; `accurate` is a human-factors signal about whether officers
find the predictions credible.

Nothing here trains anything. It writes ground truth so that a future training
run has labels to learn from — the register currently holds zero.
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ims_ml import cli, config as cfg_mod, db as db_mod, geo   # noqa: E402

cli.init()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    cfg_mod.load_config()
    client = db_mod.from_env(cfg_mod.load_env())
    now = datetime.now(timezone.utc)

    try:
        feedback = client.select("ai_prediction_feedback", [
            "id", "prediction_id", "institution", "accurate",
            "predicted_for_start", "predicted_for_end", "resolved_at",
        ])
    except db_mod.PostgrestError as exc:
        raise SystemExit(
            "ai_prediction_feedback is missing the resolution columns.\n"
            "Apply database/migrations/20260831_ml_prediction_provenance.sql, then re-run.\n"
            f"  ({exc})"
        ) from exc

    if not feedback:
        print("No commander feedback recorded yet — nothing to resolve.")
        print("The loop is wired: submissions via POST /api/v1/ai-intelligence/feedback now")
        print("carry the window they judged, so this job can resolve them as they accrue.")
        return 0

    df = pd.DataFrame(feedback)
    pending = df[df["resolved_at"].isna() & df["predicted_for_end"].notna()].copy()
    pending["end"] = pd.to_datetime(pending["predicted_for_end"], utc=True, format="ISO8601")
    pending = pending[pending["end"] <= now]

    if pending.empty:
        print(f"{len(df)} feedback rows, none with a closed window yet.")
        return 0

    preds = pd.DataFrame(client.select("ai_predictions", ["id", "district", "center_lat", "center_lng"]))
    events = _incidents(client)
    resolved = 0

    for _, row in pending.iterrows():
        pred = preds[preds["id"] == row["prediction_id"]]
        if pred.empty:
            continue
        district = pred.iloc[0].get("district") or geo.nearest_district(
            pred.iloc[0].get("center_lat"), pred.iloc[0].get("center_lng"))
        if not district:
            continue

        start = pd.Timestamp(row["predicted_for_start"], tz="UTC")
        end = pd.Timestamp(row["end"])
        hits = events[(events["district"] == district)
                      & (events["ts"] >= start) & (events["ts"] <= end)]

        patch = {
            "observed_incident": bool(len(hits) > 0),
            "observed_incident_count": int(len(hits)),
            "resolved_at": now.isoformat(),
        }
        print(f"  {row['prediction_id'][:8]}  {district:<12} "
              f"{start.date()}..{end.date()}  observed={patch['observed_incident']} "
              f"({patch['observed_incident_count']})  officer_said={row['accurate']}")
        if not args.dry_run:
            client.update("ai_prediction_feedback", {"id": row["id"]}, patch)
        resolved += 1

    print(f"\n{'Would resolve' if args.dry_run else 'Resolved'} {resolved} feedback rows.")
    return 0


def _incidents(client) -> pd.DataFrame:
    """Geolocated incidents from the live register, for ground truth.

    Reads the live tables rather than a snapshot: this is asking what actually
    happened, so it must see everything recorded since the snapshot was taken.
    """
    parts = []
    ctr = client.select("community_threat_records", ["district", "reported_at"])
    if ctr:
        d = pd.DataFrame(ctr)
        parts.append(pd.DataFrame({"district": d["district"], "ts": d["reported_at"]}))
    ie = client.select("intelligence_events", ["location_lat", "location_lng", "event_timestamp"])
    if ie:
        d = pd.DataFrame(ie)
        parts.append(pd.DataFrame({
            "district": [geo.nearest_district(a, b) for a, b in zip(d["location_lat"], d["location_lng"])],
            "ts": d["event_timestamp"],
        }))
    if not parts:
        return pd.DataFrame(columns=["district", "ts"])
    out = pd.concat(parts, ignore_index=True).dropna(subset=["district", "ts"])
    out["ts"] = pd.to_datetime(out["ts"], utc=True, format="ISO8601")
    return out


if __name__ == "__main__":
    raise SystemExit(main())
