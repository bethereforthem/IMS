"""Anything served to an officer must carry version, confidence, factors and window.

These are contract tests over the serving code, not over the database — they
run offline. web/scripts/verify-ml-pipeline.js checks the same contract against
rows actually present in the live tables.
"""

from __future__ import annotations

import json

import pandas as pd

from ims_ml import config as cfg_mod, geo, paths
from features import snapshot as snap_mod
from features import spatiotemporal as st
from serving import publish, scorer

REQUIRED_PREDICTION_FIELDS = [
    "model_version", "prediction_kind", "contributing_factors",
    "data_window_start", "data_window_end", "confidence_score", "risk_level",
]


def test_artifact_exists_and_records_its_verdict(s) -> None:
    fp = paths.ARTIFACT_DIR / "task_a_latest.json"
    if not s.check(fp.exists(), "a Task A artefact exists",
                   "run: python ml/training/train_task_a.py"):
        return
    art = json.loads(fp.read_text(encoding="utf-8"))
    for key in ("model_version", "scorer", "kind", "shipped_by_rule", "decision",
                "data_window", "snapshot", "seed"):
        s.check(key in art, f"artefact records {key}")
    s.check(art["kind"] in ("model", "baseline"), "artefact declares its kind", art.get("kind"))
    # An artefact that says it shipped must carry the decision that let it.
    if art.get("shipped_by_rule"):
        s.check(art["decision"].get("ship") is True,
                "a shipped artefact carries a passing decision")
    else:
        s.check(bool(art["decision"].get("reasons")),
                "a non-shipped artefact records why it did not ship",
                str(art["decision"].get("reasons"))[:200])


def test_served_rows_carry_provenance(s) -> None:
    """Build the exact rows publish.py would write, and inspect them."""
    cfg = cfg_mod.load_config()
    snap = snap_mod.load()
    panel, diag = st.build_panel(snap, cfg)
    as_of = panel["bucket"].max()
    scored = scorer.score_districts(panel, as_of)
    national = float(scored["national_rate"].iloc[0])
    top = scored.head(int(cfg["serving"]["max_zones"]))

    s.check(len(top) > 0, "serving produces at least one zone", f"{len(top)} zones")

    for _, r in top.iterrows():
        p = float(r["probability"])
        conf = scorer.confidence_percent(p)
        s.check(0 <= conf <= 100, f"{r['district']}: confidence in range", str(conf))
        s.check(scorer.risk_level(p, national) in ("LOW", "MEDIUM", "HIGH", "CRITICAL"),
                f"{r['district']}: risk level is a valid enum")

        factors = scorer.contributing_factors(r)
        s.check(len(factors) >= 3, f"{r['district']}: has >= 3 contributing factors",
                f"{len(factors)}")
        for f in factors:
            s.check(set(f) >= {"factor", "detail", "direction"},
                    f"{r['district']}: factor has the required shape", str(f)[:120])
            s.check(f["direction"] in ("increases", "decreases"),
                    f"{r['district']}: factor direction is valid", f["direction"])
            s.check(len(f["detail"]) > 10, f"{r['district']}: factor detail is substantive")

        s.check(geo.centroid(r["district"]) is not None,
                f"{r['district']}: has a mappable centroid")


def test_confidence_is_the_calibrated_probability(s) -> None:
    """The number on screen must be the probability, not a composite score.

    The heuristic's confidence was a sum of volume, recency, severity and trend
    bonuses that landed in 0-100 and read as a percentage without being one.
    """
    for p in (0.0, 0.05, 0.123, 0.5, 0.99, 1.0):
        s.check(scorer.confidence_percent(p) == round(p * 100),
                f"confidence({p}) == {round(p * 100)}%")


def test_risk_levels_are_relative_to_national_rate(s) -> None:
    national = 0.12
    s.check(scorer.risk_level(0.30, national) == "CRITICAL", "2x national -> CRITICAL")
    s.check(scorer.risk_level(0.18, national) == "HIGH", "1.5x national -> HIGH")
    s.check(scorer.risk_level(0.12, national) == "MEDIUM", "at national -> MEDIUM")
    s.check(scorer.risk_level(0.02, national) == "LOW", "well below national -> LOW")
    s.check(scorer.risk_level(0.5, 0.0) == "LOW", "zero national rate degrades safely")


def test_publisher_declares_required_columns(s) -> None:
    """publish.py must check for the provenance columns before writing."""
    for col in ("model_version", "prediction_kind", "contributing_factors",
                "data_window_start", "data_window_end"):
        s.check(col in publish.PROVENANCE_COLUMNS,
                f"publisher requires `{col}` to exist before publishing")

    src = (paths.ML_ROOT / "serving" / "publish.py").read_text(encoding="utf-8")
    for field in REQUIRED_PREDICTION_FIELDS:
        s.check(f'"{field}"' in src, f"publisher writes `{field}` on every prediction")


def test_explanation_is_advisory(s) -> None:
    """Served prose must not read as a determination about a person."""
    cfg = cfg_mod.load_config()
    snap = snap_mod.load()
    panel, _ = st.build_panel(snap, cfg)
    scored = scorer.score_districts(panel, panel["bucket"].max())
    r = scored.iloc[0]
    text = publish._explanation(r, float(r["probability"]),
                                float(r["national_rate"]), "task_a-test")
    s.check("advisory" in text.lower(), "explanation states it is advisory")
    s.check("not a determination about any person" in text.lower()
            or "not a determination" in text.lower(),
            "explanation disclaims individual determination")

    rec = publish._recommendation(r, float(r["probability"]), float(r["national_rate"]))
    s.check(isinstance(rec, str) and len(rec) > 20, "patrol recommendation is present")


TESTS = [
    ("serving: artefact records its verdict", test_artifact_exists_and_records_its_verdict),
    ("serving: rows carry provenance", test_served_rows_carry_provenance),
    ("serving: confidence is the probability", test_confidence_is_the_calibrated_probability),
    ("serving: risk levels are relative", test_risk_levels_are_relative_to_national_rate),
    ("serving: publisher declares columns", test_publisher_declares_required_columns),
    ("serving: explanations are advisory", test_explanation_is_advisory),
]
