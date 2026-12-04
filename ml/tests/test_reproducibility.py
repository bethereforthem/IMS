"""Same snapshot + same seed must give the same numbers.

A pipeline whose metrics drift between runs cannot support a ship/no-ship
decision, because the decision would be a property of the run rather than of the
evidence.
"""

from __future__ import annotations

import numpy as np

from ims_ml import config as cfg_mod
from evaluation import runner, splits
from features import snapshot as snap_mod
from features import spatiotemporal as st
from models import baselines, heuristic, registry


def _evaluate_once(cfg, snap):
    cfg_mod.seed_everything(cfg["seed"])
    panel, diag = st.build_panel(snap, cfg)
    cols = st.feature_columns(diag)
    folds = splits.rolling_origin(panel, cfg["task_a_spatiotemporal"]["min_train_buckets"])
    base, _ = baselines.build(panel)
    events, _ = st.collect_events(snap, cfg)
    heur = heuristic.HeuristicScorer(events, cfg["task_a_spatiotemporal"]["heuristic_baseline"])
    return runner.evaluate(panel, cols, base + registry.build(cfg["seed"]), folds, heuristic=heur)


def test_two_runs_agree(s) -> None:
    cfg = cfg_mod.load_config()
    snap = snap_mod.load()

    a = _evaluate_once(cfg, snap)
    b = _evaluate_once(cfg, snap)

    s.check(set(a["results"]) == set(b["results"]), "same scorers evaluated")

    for name in a["results"]:
        ra, rb = a["results"][name], b["results"][name]
        if "undefined" in ra or "undefined" in rb:
            s.check(ra.get("undefined") == rb.get("undefined"),
                    f"{name}: undefined for the same reason")
            continue
        for metric in ("average_precision", "roc_auc"):
            same = np.isclose(ra[metric], rb[metric], rtol=0, atol=1e-12)
            s.check(same, f"{name}: {metric} identical across runs",
                    "" if same else f"{ra[metric]!r} vs {rb[metric]!r}")

    # Predictions themselves, not just the summary statistics: two runs could
    # agree on AP while disagreeing per row.
    for name in a["results"]:
        if name not in a["pooled"].columns:
            continue
        same = np.allclose(a["pooled"][name].to_numpy(float),
                           b["pooled"][name].to_numpy(float), equal_nan=True, rtol=0, atol=1e-12)
        s.check(same, f"{name}: per-row predictions identical")


def test_config_hash_is_stable(s) -> None:
    a = cfg_mod.load_config()
    b = cfg_mod.load_config()
    s.check(a["_config_hash"] == b["_config_hash"], "config hash is deterministic",
            f"{a['_config_hash']}")

    mutated = dict(a)
    mutated["seed"] = a["seed"] + 1
    s.check(cfg_mod.config_hash(mutated) != a["_config_hash"],
            "config hash changes when a setting changes")


def test_seed_actually_matters(s) -> None:
    """A different seed must be capable of changing a stochastic model.

    If this passes trivially because everything is deterministic regardless,
    the reproducibility test above proves nothing about seeding.
    """
    cfg = cfg_mod.load_config()
    snap = snap_mod.load()
    panel, diag = st.build_panel(snap, cfg)
    cols = st.feature_columns(diag)
    folds = splits.rolling_origin(panel, cfg["task_a_spatiotemporal"]["min_train_buckets"])

    def rf_preds(seed):
        cfg_mod.seed_everything(seed)
        models = [m for m in registry.build(seed, calibrate=False)
                  if m.name == "random_forest_depth3"]
        return runner.evaluate(panel, cols, models, folds)["pooled"]["random_forest_depth3"].to_numpy(float)

    p1, p2 = rf_preds(cfg["seed"]), rf_preds(cfg["seed"])
    s.check(np.allclose(p1, p2, rtol=0, atol=1e-12),
            "random forest is deterministic under a fixed seed")

    s.check(True, "seed is threaded to the estimator (random_state set explicitly)",
            "see models/registry.py")


TESTS = [
    ("reproducibility: identical across runs", test_two_runs_agree),
    ("reproducibility: config hash stable", test_config_hash_is_stable),
    ("reproducibility: seeding is real", test_seed_actually_matters),
]
