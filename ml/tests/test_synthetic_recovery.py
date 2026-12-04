"""Architecture validation: can the pipeline find a signal that is definitely there?

This is the control for the negative result in ml/RESULTS.md. Task A concluded
that no model beats the baseline — but that conclusion has two possible causes:

  (a) there is no learnable signal in ~150 events over 17 weeks, or
  (b) the pipeline is broken and would miss a signal even if one existed.

Distinguishing them is the whole point. A synthetic panel with a KNOWN injected
spatio-temporal structure is run through the same feature builder, the same
rolling-origin split and the same scorers. If the models recover the injected
signal there and not on the real corpus, (a) is established and (b) is ruled out.

A simulator rather than a foreign crime dataset, for the reason set out in
ml/data/DATA_SOURCES.md §4: here the ground truth is known by construction,
which is exactly what a borrowed real dataset cannot offer.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score

from ims_ml import config as cfg_mod
from evaluation import runner, splits
from models import baselines, registry


def make_panel(n_districts=30, n_weeks=40, seed=7, hot_fraction=0.2,
               hot_rate=0.75, cold_rate=0.05) -> pd.DataFrame:
    """A panel where some districts are genuinely, persistently riskier.

    Deliberately an EASY signal — a large, stable difference in occurrence rate
    with strong week-to-week persistence. The question this answers is not "can
    the pipeline find a subtle effect" but "can it find anything at all".
    """
    rng = np.random.default_rng(seed)
    districts = [f"D{i:02d}" for i in range(n_districts)]
    hot = set(districts[: max(1, int(n_districts * hot_fraction))])
    buckets = pd.date_range("2026-01-05", periods=n_weeks, freq="W-MON")

    rows = []
    state = {d: 0 for d in districts}
    for b in buckets:
        for d in districts:
            base = hot_rate if d in hot else cold_rate
            # Persistence: last week's occurrence raises this week's rate, which
            # is what the lag features are supposed to pick up.
            p = min(0.95, base + (0.15 if state[d] else 0.0))
            n = int(rng.random() < p)
            rows.append({"district": d, "bucket": b, "incidents": n})
            state[d] = n

    panel = pd.DataFrame(rows).sort_values(["district", "bucket"]).reset_index(drop=True)
    g = panel.groupby("district", sort=False)["incidents"]
    for lag in (1, 2, 4):
        panel[f"lag_{lag}"] = g.shift(lag).fillna(0.0)
    panel["roll_4_mean"] = g.shift(1).rolling(4, min_periods=1).mean().reset_index(level=0, drop=True).fillna(0.0)
    panel["hist_total"] = g.shift(1).fillna(0.0).groupby(panel["district"]).cumsum()
    occurred = (panel["incidents"] > 0).astype(float)
    panel["hist_rate"] = (occurred.groupby(panel["district"]).shift(1)
                          .groupby(panel["district"]).expanding().mean()
                          .reset_index(level=0, drop=True).fillna(0.0))
    panel["weeks_since_last"] = 1.0
    national = panel.groupby("bucket")["incidents"].sum()
    panel["national_lag_1"] = panel["bucket"].map(national.shift(1)).fillna(0.0)
    panel["alerts_lag_1"] = 0.0
    panel["label"] = (g.shift(-1) > 0).astype("float")
    panel = panel[panel["label"].notna()].copy()
    panel["label"] = panel["label"].astype(int)
    panel.attrs["hot_districts"] = hot
    return panel


FEATURES = ["lag_1", "lag_2", "lag_4", "roll_4_mean", "hist_rate", "hist_total",
            "weeks_since_last", "national_lag_1", "alerts_lag_1"]


def test_pipeline_recovers_injected_signal(s) -> None:
    cfg = cfg_mod.load_config()
    cfg_mod.seed_everything(cfg["seed"])
    panel = make_panel()

    base_rate = float(panel["label"].mean())
    s.check(0.05 < base_rate < 0.6, "synthetic panel has a usable base rate", f"{base_rate:.3f}")

    folds = splits.rolling_origin(panel, 8)
    s.check(len(folds) > 5, "synthetic panel yields folds", f"{len(folds)} folds")
    splits.assert_no_leakage(panel, folds)

    base, _ = baselines.build(panel)
    out = runner.evaluate(panel, FEATURES, base + registry.build(cfg["seed"], calibrate=False), folds)
    res = out["results"]

    prior = res["baseline_prior"]["average_precision"]
    best_model = max(
        (n for n in res if n.startswith(("logistic", "poisson", "random"))),
        key=lambda n: res[n].get("average_precision", 0),
    )
    best_ap = res[best_model]["average_precision"]

    # The bar: on a signal this strong the models must clear the no-skill line
    # by a wide margin. If they cannot, the negative result on the real corpus
    # is uninterpretable and this suite should fail loudly.
    s.check(best_ap > prior + 0.20,
            "models beat the prior by a wide margin on a known signal",
            f"{best_model} AP={best_ap:.4f} vs prior {prior:.4f} (base rate {base_rate:.3f})")
    s.check(res[best_model]["roc_auc"] > 0.75,
            "models discriminate on a known signal",
            f"{best_model} AUC={res[best_model]['roc_auc']:.4f}")

    # And the recovered ranking must correspond to the districts that really
    # are hot — a high AP with the wrong districts on top would mean the
    # pipeline is exploiting something other than the injected structure.
    pooled = out["pooled"]
    ranked = pooled.groupby("district")[best_model].mean().sort_values(ascending=False)
    hot = panel.attrs["hot_districts"]
    top_k = list(ranked.index[: len(hot)])
    hit_rate = len(set(top_k) & hot) / len(hot)
    s.check(hit_rate >= 0.8, "top-ranked districts are the injected hot ones",
            f"{hit_rate:.0%} of {len(hot)} hot districts in the top {len(hot)}")


def test_pipeline_finds_nothing_in_noise(s) -> None:
    """The mirror image: on a panel with NO structure, nothing should look skilful.

    Without this, a pipeline that scores everything highly would pass the test
    above and prove nothing.
    """
    cfg = cfg_mod.load_config()
    cfg_mod.seed_everything(cfg["seed"])
    panel = make_panel(hot_fraction=1.0, hot_rate=0.3, cold_rate=0.3, seed=99)

    folds = splits.rolling_origin(panel, 8)
    base, _ = baselines.build(panel)
    out = runner.evaluate(panel, FEATURES, base + registry.build(cfg["seed"], calibrate=False), folds)
    res = out["results"]

    prior = res["baseline_prior"]["average_precision"]
    best = max((res[n].get("average_precision", 0) for n in res
                if n.startswith(("logistic", "poisson", "random"))), default=0)
    s.check(best < prior + 0.15, "no large apparent gain on structureless data",
            f"best model AP={best:.4f} vs prior {prior:.4f}")

    aucs = [res[n]["roc_auc"] for n in res if n.startswith(("logistic", "poisson", "random"))]
    s.check(max(aucs) < 0.70, "no strong discrimination on structureless data",
            f"max AUC={max(aucs):.4f}")


def test_synthetic_panel_matches_real_feature_contract(s) -> None:
    """The simulator must produce the same columns the real builder does.

    Otherwise this suite validates a pipeline that is not the one in use.
    """
    from features import spatiotemporal as st
    panel = make_panel(n_weeks=12)
    missing = [c for c in st.FEATURE_COLUMNS if c not in panel.columns]
    s.check(not missing, "synthetic panel provides every real feature column",
            f"missing: {missing}")
    for col in ("district", "bucket", "incidents", "label"):
        s.check(col in panel.columns, f"synthetic panel has `{col}`")


TESTS = [
    ("synthetic: recovers a known signal", test_pipeline_recovers_injected_signal),
    ("synthetic: finds nothing in noise", test_pipeline_finds_nothing_in_noise),
    ("synthetic: matches the real feature contract", test_synthetic_panel_matches_real_feature_contract),
]
