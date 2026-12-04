"""Candidate models. Small on purpose.

With ~150 labelled district-weeks and ~60 positives, capacity is the enemy. The
lineup is a regularised linear model, a Poisson count model matched to the
data-generating process, and one small tree ensemble as the non-linear check.
Anything larger would fit the noise and report it as skill.

Every estimator takes `random_state` explicitly — a global numpy seed does not
make sklearn deterministic.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression, PoissonRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from . import calibrated


class PoissonOccurrence:
    """Fit a Poisson rate to counts, then convert to P(at least one).

    P(N >= 1) = 1 - exp(-lambda) under a Poisson. This matches how the data is
    actually generated — incidents are counts, not coin flips — and unlike a
    classifier it uses the difference between a week with one incident and a
    week with four, which the binary label throws away.
    """

    name = "poisson_occurrence"
    is_calibrated = True
    wants_counts = True     # evaluation/runner.py passes next-week counts to fit()

    def __init__(self, seed: int, alpha: float = 1.0):
        self.seed = seed
        self.model = Pipeline([
            ("scale", StandardScaler()),
            ("glm", PoissonRegressor(alpha=alpha, max_iter=2000)),
        ])

    def fit(self, X: pd.DataFrame, y: np.ndarray, counts: np.ndarray | None = None):
        # Trained against next-week COUNTS when available, falling back to the
        # binary label (a 0/1 count is still a valid Poisson observation).
        target = counts if counts is not None else y
        self.model.fit(X, np.asarray(target, dtype=float))
        return self

    def predict_proba(self, X: pd.DataFrame) -> np.ndarray:
        lam = np.clip(self.model.predict(X), 0, None)
        p = np.clip(1.0 - np.exp(-lam), 1e-6, 1 - 1e-6)
        return np.column_stack([1 - p, p])


def build(seed: int, *, calibrate: bool = True) -> list:
    """The candidate lineup, in increasing order of capacity.

    Each candidate also appears in a Platt-calibrated form, because Task A's
    output is shown to officers as a confidence percentage and a ranking alone
    does not justify one.
    """
    core = _core(seed)
    if not calibrate:
        return core
    return core + [calibrated.TemporalCalibrated(m, seed=seed) for m in _core(seed)]


def _core(seed: int) -> list:
    return [
        _named(Pipeline([
            ("scale", StandardScaler()),
            # class_weight balanced because positives are ~12% of rows; C=0.5 is
            # deliberate shrinkage for a panel this small.
            ("lr", LogisticRegression(C=0.5, class_weight="balanced",
                                      max_iter=5000, random_state=seed)),
        ]), "logistic_l2", True),
        PoissonOccurrence(seed=seed),
        _named(RandomForestClassifier(
            n_estimators=300, max_depth=3, min_samples_leaf=8,
            class_weight="balanced_subsample", random_state=seed, n_jobs=1,
        ), "random_forest_depth3", False),
    ]


def _named(estimator, name: str, calibrated: bool):
    estimator.name = name
    estimator.is_calibrated = calibrated
    return estimator
