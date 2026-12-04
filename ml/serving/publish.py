#!/usr/bin/env python
"""Batch job: score every district and write the rows the AI panel already reads.

    python ml/serving/publish.py --institution RNP
    python ml/serving/publish.py --institution RNP --dry-run
    python ml/serving/publish.py --all-institutions

No Python is ever in the request path. This writes `ai_prediction_runs`,
`ai_predictions` and `ai_insight_cache`; the existing Next.js endpoints read
them unchanged.

Every prediction written carries model version, calibrated confidence, ordered
contributing factors, and the data window it was computed from — the four things
an officer needs to be able to argue with a number.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ims_ml import cli, config as cfg_mod, db as db_mod, geo, paths   # noqa: E402
from features import snapshot as snap_mod                              # noqa: E402
from features import spatiotemporal as st                              # noqa: E402
from serving import scorer                                             # noqa: E402

cli.init()

PROVENANCE_COLUMNS = [
    "model_version", "prediction_kind", "contributing_factors",
    "data_window_start", "data_window_end", "evaluated_average_precision",
]


def load_artifact() -> dict:
    fp = paths.ARTIFACT_DIR / "task_a_latest.json"
    if not fp.exists():
        raise SystemExit(
            "No Task A artefact. Run:  python ml/training/train_task_a.py\n"
            "The serving job refuses to publish a scorer that has not been evaluated."
        )
    return json.loads(fp.read_text(encoding="utf-8"))


def check_schema(client: db_mod.Client) -> None:
    """Fail loudly if the provenance migration has not been applied.

    Writing predictions without them would put unattributed confidence numbers
    in front of officers, which is the exact failure this package exists to fix.
    """
    try:
        client.select("ai_predictions", ["id"] + PROVENANCE_COLUMNS)
    except db_mod.PostgrestError as exc:
        raise SystemExit(
            "ai_predictions is missing the provenance columns.\n"
            "Apply database/migrations/20260831_ml_prediction_provenance.sql, then re-run.\n"
            f"  ({exc})"
        ) from exc


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--institution", default=None, help="institution to publish for (default: config)")
    ap.add_argument("--all-institutions", action="store_true")
    ap.add_argument("--snapshot", default=None)
    ap.add_argument("--config", default=None, type=Path)
    ap.add_argument("--dry-run", action="store_true", help="compute and print, write nothing")
    args = ap.parse_args()

    cfg = cfg_mod.load_config(args.config)
    cfg_mod.seed_everything(cfg["seed"])
    scfg = cfg["serving"]
    snap = snap_mod.load(args.snapshot)
    artifact = load_artifact()

    institutions = (["RNP", "RIB", "NISS", "RDF", "RCS"] if args.all_institutions
                    else [args.institution or scfg["institution_default"]])

    panel, diag = st.build_panel(snap, cfg)
    as_of = panel["bucket"].max()
    scored = scorer.score_districts(panel, as_of)
    window = diag["window"]
    national = float(scored["national_rate"].iloc[0])

    predicts_for_start = pd.Timestamp(as_of) + timedelta(days=7)
    predicts_for_end = predicts_for_start + timedelta(days=7)

    print(f"Snapshot {snap.name} · scorer {artifact['scorer']} ({artifact['kind']})")
    print(f"Data window {window.get('window_start')} .. {window.get('window_end')}, "
          f"predicting week of {predicts_for_start.date()}")
    print(f"National incident-week rate: {national:.1%}\n")

    top = scored.head(int(scfg["max_zones"]))
    for i, row in top.iterrows():
        p = float(row["probability"])
        print(f"  {i+1:>2}. {row['district']:<12} {scorer.confidence_percent(p):>3}%  "
              f"{scorer.risk_level(p, national):<8} "
              f"(history {row['hist_rate']:.0%}, {int(row['hist_total'])} prior incidents)")

    if args.dry_run:
        print("\nDry run: nothing written.")
        return 0

    env = cfg_mod.load_env()
    client = db_mod.from_env(env)
    check_schema(client)

    for institution in institutions:
        _publish(client, cfg, snap, artifact, top, national, window,
                 predicts_for_start, predicts_for_end, institution)
    return 0


def _publish(client, cfg, snap, artifact, top, national, window,
             predicts_for_start, predicts_for_end, institution: str) -> None:
    scfg = cfg["serving"]
    now = datetime.now(timezone.utc)
    kind = "MODEL" if artifact.get("shipped_by_rule") else "BASELINE"
    version = artifact["model_version"]
    ap_score = (artifact.get("metrics") or {}).get("average_precision")

    run = client.insert("ai_prediction_runs", [{
        "institution": institution,
        "total_incidents_analyzed": int(artifact.get("metrics", {}).get("n", 0)) or None,
        "time_window_days": (pd.Timestamp(window["window_end"]) - pd.Timestamp(window["window_start"])).days,
        "model_version": version,
        "status": "RUNNING",
        "snapshot_id": snap.name,
        "prediction_kind": kind,
        "data_window_start": window["window_start"],
        "data_window_end": window["window_end"],
        "evaluation_summary": artifact.get("metrics"),
    }])[0]
    run_id = run["id"]

    try:
        rows = []
        for rank, (_, r) in enumerate(top.iterrows(), start=1):
            p = float(r["probability"])
            centroid = geo.centroid(r["district"]) or (0.0, 0.0)
            factors = scorer.contributing_factors(r)
            rows.append({
                "run_id": run_id,
                "rank": rank,
                "center_lat": centroid[0],
                "center_lng": centroid[1],
                # District-level marker, deliberately not a tight circle around
                # observed incidents — see ml/FAIRNESS.md on why a 2 km hotspot
                # drawn from two community reports points at somebody's home.
                "radius_km": 15.0,
                "district": r["district"],
                "province": geo.district_province().get(r["district"]),
                "confidence_score": scorer.confidence_percent(p),
                "risk_level": scorer.risk_level(p, national),
                "trend_direction": ("INCREASING" if float(r["lag_1"]) > float(r["roll_4_mean"])
                                    else "DECREASING" if float(r["lag_1"]) < float(r["roll_4_mean"])
                                    else "STABLE"),
                "incident_count_90d": int(r["hist_total"]),
                "incident_count_30d": int(round(float(r["roll_4_mean"]) * 4)),
                "incident_count_7d": int(r["lag_1"]),
                "explanation": _explanation(r, p, national, version),
                "patrol_recommendation": _recommendation(r, p, national),
                "preventive_actions": [f["detail"] for f in factors[:3]],
                "data_points_used": int(r["hist_total"]),
                "institution": institution,
                "valid_until": (now + timedelta(hours=int(scfg["prediction_validity_hours"]))).isoformat(),
                "model_version": version,
                "prediction_kind": kind,
                "contributing_factors": factors,
                "data_window_start": window["window_start"],
                "data_window_end": window["window_end"],
                "evaluated_average_precision": ap_score,
                "evaluation_report": f"ml/evaluation/reports/task_a_{snap.name}.md",
            })
        client.insert("ai_predictions", rows, returning=False)

        expires = (now + timedelta(hours=int(scfg["insight_validity_hours"]))).isoformat()
        client.insert("ai_insight_cache", _insights(run_id, institution, expires, artifact,
                                                    window, national, top), returning=False)

        client.update("ai_prediction_runs", {"id": run_id},
                      {"status": "COMPLETED", "completed_at": now.isoformat()})
        print(f"\nPublished {len(rows)} zones for {institution} (run {run_id}, {version})")
    except Exception as exc:
        client.update("ai_prediction_runs", {"id": run_id},
                      {"status": "FAILED", "error_message": str(exc)[:500],
                       "completed_at": datetime.now(timezone.utc).isoformat()})
        raise


def _explanation(r, p: float, national: float, version: str) -> str:
    return (
        f"{r['district']} is estimated at {p:.0%} likelihood of at least one recorded incident "
        f"next week, against a national rate of {national:.0%}. The estimate is the district's "
        f"own observed rate ({r['hist_rate']:.0%} of {int(r['hist_total'])} prior incident weeks), "
        f"shrunk toward the national average in proportion to how little local history exists. "
        f"Produced by {version}, an evaluated baseline — advisory only, not a determination "
        f"about any person."
    )


def _recommendation(r, p: float, national: float) -> str:
    level = scorer.risk_level(p, national)
    if level in ("CRITICAL", "HIGH"):
        return (f"Prioritise routine patrol coverage in {r['district']} this week. This is a "
                f"district-level indication only — it does not identify a location, a time of "
                f"day, or any individual.")
    return (f"No elevated indication for {r['district']}. Maintain normal coverage.")


def _insights(run_id: str, institution: str, expires: str, artifact: dict,
              window: dict, national: float, top) -> list[dict]:
    """Insights that describe the state of the evidence, not invented narrative.

    The heuristic path emits WHO / WHEN / WHERE / HOW / PREDICTIONS prose
    assembled from whatever numbers were to hand, including a seasonal claim
    this corpus cannot support. These say what is actually known.
    """
    kind = "a learned model" if artifact.get("shipped_by_rule") else "an evaluated baseline"
    ap = (artifact.get("metrics") or {}).get("average_precision")
    leaders = ", ".join(f"{r['district']} ({r['probability']:.0%})" for _, r in top.head(3).iterrows())

    out = [{
        "run_id": run_id, "institution": institution, "insight_type": "RISK_OVERVIEW",
        "title": "What produced these numbers",
        "content": (
            f"Zones are ranked by {artifact['scorer']}, {kind} selected by temporal-split "
            f"evaluation over {window.get('window_start')} to {window.get('window_end')}. "
            + (f"Out-of-sample average precision {ap:.3f}. " if ap else "")
            + "Full evaluation, including the tasks that were NOT shipped, is in "
              "ml/RESULTS.md. Predictions are advisory and district-level."
        ),
        "priority": "MEDIUM", "expires_at": expires,
    }, {
        "run_id": run_id, "institution": institution, "insight_type": "TREND_SUMMARY",
        "title": "Highest-ranked districts this week",
        "content": (
            f"{leaders}. The national rate is {national:.0%} of district-weeks containing at "
            f"least one recorded incident, so these are relative rankings on a low base — a "
            f"top-ranked district is still more likely than not to see nothing recorded."
        ),
        "priority": "MEDIUM", "expires_at": expires,
    }]

    if float(top["national_lag_1"].iloc[0]) == 0:
        out.append({
            "run_id": run_id, "institution": institution, "insight_type": "ANOMALY_ALERT",
            "title": "No incidents recorded anywhere last week",
            "content": (
                "The register received no geolocated incidents from any district in the most "
                "recent week. This is far more likely to be a reporting or data-entry gap than "
                "a genuine national absence of crime. Treat these rankings as historical until "
                "reporting resumes, and check whether community reports and case entry are "
                "reaching the register."
            ),
            "priority": "CRITICAL", "expires_at": expires,
        })
    return out


if __name__ == "__main__":
    raise SystemExit(main())
