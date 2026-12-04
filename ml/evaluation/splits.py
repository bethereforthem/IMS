"""Temporal splits. The only kind used anywhere in this package.

A random split on a spatio-temporal panel leaks in two directions at once:
next week's rows teach the model about this week's autocorrelation, and the same
district appears on both sides of the split with a nearly identical feature
vector. On a corpus this small the resulting number is not merely optimistic, it
is meaningless — you can reach 0.9 AUC predicting noise.

Rolling origin: train on every bucket strictly before *k*, test on bucket *k*,
advance *k*. It is what an operator actually experiences — a model trained on
everything so far, forecasting the week ahead.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass
class Fold:
    index: int
    test_bucket: pd.Timestamp
    train_idx: np.ndarray
    test_idx: np.ndarray

    @property
    def n_train(self) -> int:
        return len(self.train_idx)

    @property
    def n_test(self) -> int:
        return len(self.test_idx)


def rolling_origin(panel: pd.DataFrame, min_train_buckets: int,
                   bucket_col: str = "bucket") -> list[Fold]:
    """One fold per bucket after the first `min_train_buckets`."""
    buckets = sorted(panel[bucket_col].unique())
    folds: list[Fold] = []
    positions = {b: i for i, b in enumerate(buckets)}
    pos = panel[bucket_col].map(positions).to_numpy()

    for k in range(min_train_buckets, len(buckets)):
        train_idx = np.flatnonzero(pos < k)
        test_idx = np.flatnonzero(pos == k)
        if len(train_idx) == 0 or len(test_idx) == 0:
            continue
        folds.append(Fold(len(folds), pd.Timestamp(buckets[k]), train_idx, test_idx))
    return folds


def assert_no_leakage(panel: pd.DataFrame, folds: list[Fold], bucket_col: str = "bucket") -> dict:
    """Verify every training bucket precedes its test bucket. Raises if not.

    Called by the training scripts, not only by the tests, so a split can never
    be reported on unless it has passed this check in the same process that
    produced the numbers.
    """
    report = {"folds": len(folds), "checks": []}
    for f in folds:
        train_max = panel.iloc[f.train_idx][bucket_col].max()
        test_min = panel.iloc[f.test_idx][bucket_col].min()
        if not train_max < test_min:
            raise AssertionError(
                f"Fold {f.index}: training data reaches {train_max} but the test bucket is "
                f"{test_min}. Rolling-origin folds must be strictly ordered."
            )
        overlap = set(map(tuple, panel.iloc[f.train_idx][["district", bucket_col]].to_numpy())) & \
                  set(map(tuple, panel.iloc[f.test_idx][["district", bucket_col]].to_numpy()))
        if overlap:
            raise AssertionError(f"Fold {f.index}: {len(overlap)} district-weeks appear in both splits.")
        report["checks"].append({
            "fold": f.index,
            "train_max_bucket": str(train_max.date()),
            "test_bucket": str(test_min.date()),
            "n_train": f.n_train,
            "n_test": f.n_test,
        })
    return report
