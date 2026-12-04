"""The temporal split must not leak, and features must not see the future.

Two independent checks, because they catch different bugs:

  - The SPLIT check is structural: every training bucket precedes its test
    bucket, and no district-week is in both sides.
  - The FEATURE check is behavioural: perturb the future and confirm the
    features at time t do not move. This catches the rolling-window bug that a
    structural check cannot see — `.rolling(4)` without a preceding `.shift(1)`
    includes week t in the features for week t, and every split in the world
    stays valid while the model reads its own answer.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from ims_ml import config as cfg_mod
from evaluation import splits
from features import snapshot as snap_mod
from features import spatiotemporal as st


def _panel():
    cfg = cfg_mod.load_config()
    return st.build_panel(snap_mod.load(), cfg) + (cfg,)


def test_split_is_ordered(s) -> None:
    panel, diag, cfg = _panel()
    folds = splits.rolling_origin(panel, cfg["task_a_spatiotemporal"]["min_train_buckets"])
    s.check(len(folds) > 0, "rolling-origin produced folds", f"{len(folds)} folds")

    report = splits.assert_no_leakage(panel, folds)   # raises on violation
    s.check(True, "every training bucket strictly precedes its test bucket",
            f"{report['folds']} folds verified")

    for f in folds:
        tr = panel.iloc[f.train_idx]["bucket"]
        te = panel.iloc[f.test_idx]["bucket"]
        s.check(tr.max() < te.min(), f"fold {f.index}: train ends {tr.max().date()} "
                                     f"< test {te.min().date()}")


def test_random_split_would_have_leaked(s) -> None:
    """Demonstrate the failure the temporal split exists to prevent.

    A shuffled split puts the same district's adjacent weeks on both sides,
    which is what makes a random-split number meaningless here. If this ever
    stops holding, the panel has lost its autocorrelation and the rationale in
    evaluation/splits.py needs revisiting.
    """
    panel, _, _ = _panel()
    rng = np.random.default_rng(0)
    idx = rng.permutation(len(panel))
    train, test = idx[: len(idx) // 2], idx[len(idx) // 2:]

    tr_max = panel.iloc[train]["bucket"].max()
    te_min = panel.iloc[test]["bucket"].min()
    s.check(tr_max > te_min, "a random split does train on the future (as expected)",
            f"random train reaches {tr_max.date()}, test starts {te_min.date()}")


def test_features_ignore_the_future(s) -> None:
    """Rebuild the panel with later weeks altered; earlier features must not move."""
    cfg = cfg_mod.load_config()
    snap = snap_mod.load()
    panel, diag = st.build_panel(snap, cfg)
    cols = st.feature_columns(diag)

    buckets = sorted(panel["bucket"].unique())
    cut = buckets[len(buckets) // 2]

    # Recompute the panel's features from a truncated history. Everything at or
    # before `cut` must be bit-identical: the features for week t are defined
    # only by weeks < t, so removing weeks > cut cannot touch them.
    #
    # The truncated build must start at the SAME instant the primary window did,
    # not at the first bucket's start. Buckets are Monday-anchored and the
    # coverage rule starts on a month boundary, so those differ by a few days —
    # and events in that gap would be included here but not there, making every
    # downstream feature differ for reasons that have nothing to do with leakage.
    start = pd.Timestamp(diag["window"]["window_start"])
    truncated, _ = st.build_panel(
        snap, cfg, window=(start, pd.Timestamp(cut) + pd.Timedelta(days=6)))

    a = panel[panel["bucket"] < cut].sort_values(["district", "bucket"]).reset_index(drop=True)
    b = truncated[truncated["bucket"] < cut].sort_values(["district", "bucket"]).reset_index(drop=True)

    s.check(len(a) == len(b), "truncated panel has the same early rows",
            f"{len(a)} vs {len(b)}")

    shared = [c for c in cols if c in a.columns and c in b.columns]
    s.check(len(shared) > 0, "there are features to compare", f"{shared}")
    for c in shared:
        same = np.allclose(a[c].to_numpy(dtype=float), b[c].to_numpy(dtype=float), equal_nan=True)
        s.check(same, f"feature `{c}` is unchanged by removing future weeks",
                "" if same else f"max abs diff "
                                f"{np.nanmax(np.abs(a[c].to_numpy(float) - b[c].to_numpy(float))):.6g}")


def test_label_is_strictly_next_bucket(s) -> None:
    """The label at week t must equal 'incidents > 0' at week t+1, same district."""
    panel, _, _ = _panel()
    checked = 0
    for district, sub in panel.groupby("district"):
        sub = sub.sort_values("bucket").reset_index(drop=True)
        for i in range(len(sub) - 1):
            expected = int(sub.loc[i + 1, "incidents"] > 0)
            if sub.loc[i, "label"] != expected:
                s.fail("label equals next week's occurrence",
                       f"{district} at {sub.loc[i, 'bucket'].date()}: "
                       f"label={sub.loc[i, 'label']} expected={expected}")
                return
            checked += 1
    s.check(checked > 0, "label equals next week's occurrence", f"{checked} rows verified")


TESTS = [
    ("leakage: temporal split is ordered", test_split_is_ordered),
    ("leakage: random split would leak", test_random_split_would_have_leaked),
    ("leakage: features ignore the future", test_features_ignore_the_future),
    ("leakage: label is next bucket", test_label_is_strictly_next_bucket),
]
