"""Baselines, the deployed-heuristic port, and the candidate models.

Every scorer here exposes the same shape — `fit(X, y)` / `predict_proba(X)[:, 1]`
— so `evaluation/` can treat the deployed heuristic and a gradient-boosted tree
as interchangeable and the comparison is genuinely like-for-like.
"""
