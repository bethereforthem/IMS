"""Shared rolling-origin evaluation loop.

Every scorer — baselines, the deployed heuristic, and the candidate models — is
run through the identical loop against the identical folds. That is what makes
the comparison in ml/RESULTS.md a comparison rather than a collection of
separately-produced numbers.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import metrics, splits


def evaluate(panel: pd.DataFrame, feature_cols: list[str], scorers: list,
             folds: list[splits.Fold], *, heuristic=None, count_col: str = "incidents") -> dict:
    """Fit and score every scorer over every fold; pool the out-of-sample predictions.

    Pooled rather than averaged-per-fold: with 30 rows and often zero positives
    per fold, a per-fold average precision is undefined more often than not, and
    averaging the folds where it happens to be defined selects for the easy
    weeks. Per-fold numbers are still reported, as diagnostics.
    """
    X = panel[feature_cols]
    y = panel["label"].to_numpy(dtype=int)
    # Next-week counts, for the Poisson model. Shifted within district exactly
    # as the label is, so it carries no more information than the label does.
    counts = panel.groupby("district", sort=False)[count_col].shift(-1).fillna(0).to_numpy(dtype=float)

    pooled = pd.DataFrame({
        "district": panel["district"].to_numpy(),
        "bucket": panel["bucket"].to_numpy(),
        "label": y,
    })
    predictions: dict[str, np.ndarray] = {}
    fold_rows: list[dict] = []
    tested = np.zeros(len(panel), dtype=bool)

    all_scorers = list(scorers) + ([heuristic] if heuristic is not None else [])

    for scorer in all_scorers:
        name = scorer.name
        preds = np.full(len(panel), np.nan)
        for f in folds:
            tested[f.test_idx] = True
            if heuristic is not None and scorer is heuristic:
                # The deployed heuristic has no trainable parameters — it reads
                # the incident history directly. It still only ever sees data up
                # to the end of the bucket it is scoring.
                preds[f.test_idx] = scorer.predict(panel.iloc[f.test_idx])
                continue
            Xtr, ytr = X.iloc[f.train_idx], y[f.train_idx]
            if ytr.sum() == 0:
                # Nothing to learn from; fall back to the training base rate
                # rather than crashing, and record that it happened.
                preds[f.test_idx] = float(ytr.mean())
                continue
            if getattr(scorer, "wants_buckets", False):
                scorer.fit(Xtr, ytr, buckets=panel.iloc[f.train_idx]["bucket"],
                           counts=counts[f.train_idx])
            elif getattr(scorer, "wants_counts", False):
                scorer.fit(Xtr, ytr, counts=counts[f.train_idx])
            else:
                scorer.fit(Xtr, ytr)
            preds[f.test_idx] = scorer.predict_proba(X.iloc[f.test_idx])[:, 1]
        predictions[name] = preds

    pooled = pooled[tested].reset_index(drop=True)
    for name, preds in predictions.items():
        pooled[name] = preds[tested]

    results: dict[str, dict] = {}
    for scorer in all_scorers:
        name = scorer.name
        calibrated = bool(getattr(scorer, "is_calibrated", True))
        results[name] = metrics.score(pooled["label"].to_numpy(), pooled[name].to_numpy(),
                                      is_calibrated=calibrated)
        results[name]["is_calibrated"] = calibrated
        if calibrated and "undefined" not in results[name]:
            results[name]["calibration"] = metrics.calibration(
                pooled["label"].to_numpy(), pooled[name].to_numpy()
            )

    for f in folds:
        sub = pooled[pooled["bucket"] == f.test_bucket]
        fold_rows.append({
            "fold": f.index,
            "test_bucket": str(f.test_bucket.date()),
            "n_train": f.n_train,
            "n_test": int(len(sub)),
            "positives_in_test": int(sub["label"].sum()),
            "scorable": bool(0 < sub["label"].sum() < len(sub)),
        })

    return {"pooled": pooled, "results": results, "folds": fold_rows}


def best_by(results: dict, names: list[str], metric: str = "average_precision") -> tuple[str | None, dict]:
    best, best_row = None, {}
    for n in names:
        row = results.get(n, {})
        if "undefined" in row or row.get(metric) is None:
            continue
        if best is None or row[metric] > best_row.get(metric, -np.inf):
            best, best_row = n, row
    return best, best_row
