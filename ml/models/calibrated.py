"""Probability calibration with a nested TEMPORAL holdout.

Task A's best ranker over-predicts in every reliability bin. That matters more
than the ranking does: the number this pipeline puts next to a district on an
officer's screen is a claim about how often that district actually sees an
incident, and an uncalibrated 70% that means 27% is a lie with a uniform on.

The standard fix is Platt scaling. The standard *implementation* of it —
`CalibratedClassifierCV` with cross-validation — is wrong here, because its
folds are random: the calibrator would be fitted on weeks that come after the
weeks it calibrates for. This class holds out the LAST `holdout_buckets` weeks
of the training range instead, which is the same discipline the outer split uses.

Whether it works is an empirical question and the answer is in ml/RESULTS.md.
It is reported either way; a calibration step that does not help is a finding
about the data, not a step to quietly drop.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression


class TemporalCalibrated:
    """Wrap a scorer with a Platt calibrator fitted on a temporal holdout."""

    wants_buckets = True

    def __init__(self, base, holdout_buckets: int = 2, seed: int = 0):
        self.base = base
        self.holdout_buckets = holdout_buckets
        self.seed = seed
        self.name = f"{base.name}_calibrated"
        self.is_calibrated = True
        self.calibrator_ = None
        self.status_ = "unfitted"

    def fit(self, X: pd.DataFrame, y: np.ndarray, buckets: pd.Series, counts: np.ndarray | None = None):
        buckets = pd.Series(buckets).reset_index(drop=True)
        X = X.reset_index(drop=True)
        y = np.asarray(y, dtype=int)

        order = sorted(buckets.unique())
        self.calibrator_ = None

        if len(order) > self.holdout_buckets:
            cut = order[-self.holdout_buckets]
            inner = (buckets < cut).to_numpy()
            calib = ~inner
            if inner.sum() > 0 and calib.sum() > 0 and 0 < y[calib].sum() < calib.sum():
                self._fit_base(X[inner], y[inner], counts[inner] if counts is not None else None)
                raw = self._raw_proba(X[calib])
                self.calibrator_ = LogisticRegression(C=1e6, solver="lbfgs", random_state=self.seed)
                self.calibrator_.fit(_logit(raw).reshape(-1, 1), y[calib])
                self.status_ = f"calibrated on {int(calib.sum())} rows from the last {self.holdout_buckets} training weeks"
            else:
                self.status_ = (
                    "holdout had a single class — calibrator skipped, predictions are uncalibrated"
                )
        else:
            self.status_ = (
                f"only {len(order)} training weeks, need more than {self.holdout_buckets} "
                f"— calibrator skipped, predictions are uncalibrated"
            )

        # Refit the base on the full training range either way: the calibrator
        # is a monotone rescaling, and the ranker should still see every week.
        self._fit_base(X, y, counts)
        return self

    def predict_proba(self, X: pd.DataFrame) -> np.ndarray:
        raw = self._raw_proba(X)
        if self.calibrator_ is None:
            p = raw
        else:
            p = self.calibrator_.predict_proba(_logit(raw).reshape(-1, 1))[:, 1]
        p = np.clip(p, 1e-6, 1 - 1e-6)
        return np.column_stack([1 - p, p])

    def _fit_base(self, X, y, counts):
        if getattr(self.base, "wants_counts", False) and counts is not None:
            self.base.fit(X, y, counts=counts)
        else:
            self.base.fit(X, y)

    def _raw_proba(self, X) -> np.ndarray:
        return np.clip(self.base.predict_proba(X)[:, 1], 1e-6, 1 - 1e-6)


def _logit(p: np.ndarray) -> np.ndarray:
    p = np.clip(np.asarray(p, dtype=float), 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))
