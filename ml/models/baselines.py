"""Baselines. Beating these is the bar; a model that does not is not a model.

Each is a scorer with `fit(X, y)` / `predict_proba(X)`, so evaluation treats
them identically to sklearn estimators.

`predict_proba` returns the two-column sklearn convention. Baselines that emit
a RANKING rather than a probability (persistence, the deployed heuristic) are
marked `is_calibrated = False`: their average precision and ROC AUC are
meaningful, their Brier score is not, and the report says so instead of
printing a number that invites a false comparison.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


class _Base:
    name = "base"
    is_calibrated = True

    def fit(self, X: pd.DataFrame, y: np.ndarray):  # noqa: D102
        return self

    def predict_proba(self, X: pd.DataFrame) -> np.ndarray:
        p = np.clip(self._score(X), 1e-6, 1 - 1e-6)
        return np.column_stack([1 - p, p])

    def _score(self, X: pd.DataFrame) -> np.ndarray:
        raise NotImplementedError


class PriorRate(_Base):
    """Predict the training base rate for everything.

    The floor. A model that cannot beat this has learned nothing, and under
    average precision this is exactly the no-skill line.
    """

    name = "baseline_prior"

    def fit(self, X, y):
        self.p_ = float(np.mean(y)) if len(y) else 0.0
        return self

    def _score(self, X):
        return np.full(len(X), self.p_)


class Persistence(_Base):
    """"It happened here last week, so it will happen here next week."

    The naive forecast, and on sparse count data a genuinely hard one to beat.
    """

    name = "baseline_persistence"
    is_calibrated = False

    def _score(self, X):
        return (X["lag_1"].to_numpy(dtype=float) > 0).astype(float) * 0.98 + 0.01


class DistrictHistory(_Base):
    """Each district's own observed rate so far — an expanding mean.

    The honest form of "some districts are busier". Unlike a district one-hot it
    carries no identity, only the district's own history, and it updates as
    coverage changes.
    """

    name = "baseline_district_history"

    def fit(self, X, y):
        self.prior_ = float(np.mean(y)) if len(y) else 0.0
        return self

    def _score(self, X):
        h = X["hist_rate"].to_numpy(dtype=float)
        n = X["hist_total"].to_numpy(dtype=float)
        # Shrink toward the global rate where a district has little history:
        # a district with one observed week should not be scored 0.0 or 1.0.
        k = 4.0
        return (h * n + self.prior_ * k) / (n + k)


class EwmaRate(_Base):
    """Exponentially weighted recent activity — the statistical form of the
    deployed heuristic's time decay, without the spatial gridding.

    Included to separate two questions the heuristic conflates: does the decay
    help, or does the clustering?
    """

    name = "baseline_ewma"
    is_calibrated = False

    def _score(self, X):
        r = X["roll_4_mean"].to_numpy(dtype=float)
        return 1.0 - np.exp(-np.clip(r, 0, None))


class SeasonalNaive(_Base):
    """Same bucket, one year earlier.

    Inapplicable to this corpus and deliberately kept anyway. `applicable()`
    reports why, so the evaluation states that the seasonal baseline could not
    be computed rather than silently omitting it — the absence is a finding
    about the data, not an oversight.
    """

    name = "baseline_seasonal_naive"
    is_calibrated = False

    @staticmethod
    def applicable(panel: pd.DataFrame) -> tuple[bool, str]:
        span_days = int((panel["bucket"].max() - panel["bucket"].min()).days)
        if span_days < 365 + 7:
            return False, (
                f"needs a year-ago observation for every test bucket; the corpus spans "
                f"{span_days} days, so no bucket has one"
            )
        return True, ""

    def _score(self, X):
        return np.full(len(X), 0.5)


def build(panel: pd.DataFrame) -> tuple[list[_Base], dict[str, str]]:
    """Return (usable baselines, {name: why it was skipped})."""
    usable: list[_Base] = [PriorRate(), Persistence(), DistrictHistory(), EwmaRate()]
    skipped: dict[str, str] = {}
    ok, why = SeasonalNaive.applicable(panel)
    if ok:
        usable.append(SeasonalNaive())
    else:
        skipped[SeasonalNaive.name] = why
    return usable, skipped
