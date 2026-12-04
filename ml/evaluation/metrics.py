"""Metrics, calibration, per-district breakdown, and the bootstrap comparison.

Average precision is the primary metric. With a ~12% base rate, ROC AUC is
flattered by the large negative class — a model can look good on ROC while being
useless at the only thing that matters operationally, which is whether the
districts it ranks at the top actually have an incident. AP answers that
question directly and is reported against the no-skill line (= the base rate),
never on its own.

Calibration is reported alongside because a confidence shown to an officer is a
claim. "70%" appearing next to a district must mean roughly seven such districts
in ten, or the number should not be on the screen.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    log_loss,
    roc_auc_score,
)


def _degenerate(y: np.ndarray) -> str | None:
    if len(y) == 0:
        return "no rows"
    if y.sum() == 0:
        return "no positives in the test set"
    if y.sum() == len(y):
        return "no negatives in the test set"
    return None


def score(y: np.ndarray, p: np.ndarray, *, is_calibrated: bool = True) -> dict:
    """All headline metrics for one pooled set of predictions.

    Returns `{"undefined": reason}` rather than a number when the test set has
    one class only — a fabricated 0.5 would be averaged into a summary table and
    read as a measurement.
    """
    y = np.asarray(y, dtype=int)
    p = np.clip(np.asarray(p, dtype=float), 1e-9, 1 - 1e-9)

    reason = _degenerate(y)
    if reason:
        return {"undefined": reason, "n": int(len(y)), "positives": int(y.sum())}

    base = float(y.mean())
    ap = float(average_precision_score(y, p))
    out = {
        "n": int(len(y)),
        "positives": int(y.sum()),
        "base_rate": base,
        "average_precision": ap,
        # AP against the no-skill line. A model scoring AP 0.15 on a 0.12 base
        # rate has a lift of 1.25, which is the number worth quoting.
        "ap_lift_over_base": float(ap / base) if base > 0 else None,
        "roc_auc": float(roc_auc_score(y, p)),
    }
    if is_calibrated:
        out["brier"] = float(brier_score_loss(y, p))
        out["log_loss"] = float(log_loss(y, p, labels=[0, 1]))
        out["expected_calibration_error"] = calibration(y, p)["ece"]
    else:
        out["brier"] = None
        out["calibration_note"] = (
            "scorer emits a ranking, not a probability — Brier and ECE would not be comparable"
        )
    return out


def calibration(y: np.ndarray, p: np.ndarray, bins: int = 5) -> dict:
    """Reliability curve plus expected calibration error.

    Quantile bins rather than equal-width: with predictions bunched near the
    base rate, equal-width bins leave most of the range empty and report an ECE
    computed from two populated buckets.
    """
    y = np.asarray(y, dtype=float)
    p = np.asarray(p, dtype=float)
    if len(y) == 0:
        return {"ece": None, "bins": []}

    edges = np.unique(np.quantile(p, np.linspace(0, 1, bins + 1)))
    if len(edges) < 2:
        gap = abs(float(p.mean()) - float(y.mean()))
        return {"ece": gap, "bins": [{"n": int(len(y)), "mean_predicted": float(p.mean()),
                                      "observed_rate": float(y.mean()), "note": "single distinct prediction"}]}

    idx = np.clip(np.digitize(p, edges[1:-1], right=True), 0, len(edges) - 2)
    rows, ece = [], 0.0
    for b in range(len(edges) - 1):
        m = idx == b
        if not m.any():
            continue
        pred, obs, n = float(p[m].mean()), float(y[m].mean()), int(m.sum())
        ece += (n / len(y)) * abs(pred - obs)
        rows.append({"bin": b, "n": n, "mean_predicted": pred, "observed_rate": obs,
                     "gap": pred - obs})
    return {"ece": float(ece), "bins": rows}


def per_group(df: pd.DataFrame, group_col: str, y_col: str, p_col: str,
              min_positives: int = 1) -> list[dict]:
    """Break performance down by district (or any group).

    An aggregate number hides the case that matters: a model that is excellent
    in Kigali and worthless in Nyaruguru is not a national model, and the
    officer in Nyaruguru is the one being misled. Groups without both classes
    are listed with `undefined` and a reason, not silently dropped.
    """
    out = []
    for g, sub in df.groupby(group_col, sort=True):
        y = sub[y_col].to_numpy(dtype=int)
        p = sub[p_col].to_numpy(dtype=float)
        row = {"group": str(g), "n": int(len(sub)), "positives": int(y.sum())}
        reason = _degenerate(y)
        if reason or y.sum() < min_positives:
            row["undefined"] = reason or f"fewer than {min_positives} positives"
        else:
            row["average_precision"] = float(average_precision_score(y, p))
            row["base_rate"] = float(y.mean())
            try:
                row["roc_auc"] = float(roc_auc_score(y, p))
            except ValueError:
                row["roc_auc"] = None
        out.append(row)
    return out


def bootstrap_ap_delta(df: pd.DataFrame, y_col: str, a_col: str, b_col: str,
                       group_col: str = "district", n_iter: int = 2000,
                       seed: int = 0, alpha: float = 0.05) -> dict:
    """CI for AP(a) - AP(b), resampling whole districts.

    Block-resampled by district because district-weeks within a district are
    strongly autocorrelated. Resampling individual rows would treat 17
    observations of one district as 17 independent facts and produce an interval
    several times too narrow — which is precisely how an underpowered comparison
    gets published as significant.
    """
    rng = np.random.default_rng(seed)
    groups = df[group_col].unique()
    observed = (float(average_precision_score(df[y_col], df[a_col]))
                - float(average_precision_score(df[y_col], df[b_col])))

    deltas = []
    by_group = {g: sub for g, sub in df.groupby(group_col)}
    for _ in range(n_iter):
        pick = rng.choice(groups, size=len(groups), replace=True)
        sample = pd.concat([by_group[g] for g in pick], ignore_index=True)
        y = sample[y_col].to_numpy(dtype=int)
        if y.sum() == 0 or y.sum() == len(y):
            continue
        deltas.append(float(average_precision_score(y, sample[a_col]))
                      - float(average_precision_score(y, sample[b_col])))

    if len(deltas) < max(50, n_iter // 20):
        return {
            "observed_delta": observed,
            "undefined": (
                f"only {len(deltas)} of {n_iter} bootstrap resamples contained both classes — "
                f"the corpus has too few positive district-weeks to bound this difference"
            ),
        }

    lo, hi = np.quantile(deltas, [alpha / 2, 1 - alpha / 2])
    return {
        "observed_delta": observed,
        "ci_low": float(lo),
        "ci_high": float(hi),
        "ci_level": 1 - alpha,
        "excludes_zero": bool(lo > 0 or hi < 0),
        "resamples_used": len(deltas),
        "block": group_col,
    }


def ship_decision(model_row: dict, best_baseline: dict, delta: dict, rules: dict,
                  restricted: dict | None = None) -> dict:
    """Apply the decision rule from config.

    Applied mechanically; every failed condition is listed, so a no-ship says
    which bar was missed by how much rather than just "no".

    `restricted` carries the same comparison recomputed over only those test
    buckets in which the label varies. See the dated note on
    `require_gain_within_varying_buckets` in ml/config/default.yaml for why that
    condition exists and when it was added.
    """
    metric = rules["metric"]
    reasons: list[str] = []

    if "undefined" in model_row:
        return {"ship": False, "reasons": [f"model metric undefined: {model_row['undefined']}"]}

    gain = model_row.get(metric, 0.0) - best_baseline.get(metric, 0.0)
    if gain < rules["min_absolute_gain"]:
        reasons.append(
            f"{metric} gain over the best baseline is {gain:+.4f}, below the required "
            f"+{rules['min_absolute_gain']:.2f}"
        )
    if rules.get("require_ci_excludes_zero"):
        if "undefined" in delta:
            reasons.append(f"cannot bound the difference: {delta['undefined']}")
        elif not delta.get("excludes_zero"):
            reasons.append(
                f"95% CI on the gain is [{delta['ci_low']:+.4f}, {delta['ci_high']:+.4f}] "
                f"and includes zero"
            )
    ece = model_row.get("expected_calibration_error")
    limit = rules.get("require_calibration_error_below")
    if limit is not None:
        if ece is None:
            reasons.append("calibration not measurable for this scorer")
        elif ece > limit:
            reasons.append(f"expected calibration error {ece:.3f} exceeds the {limit:.2f} limit")

    if rules.get("require_gain_within_varying_buckets"):
        if restricted and restricted.get("not_applicable"):
            # A task whose split is not over time buckets cannot have the
            # reporting-outage confound this rule guards against. The caller
            # must say why, and the reason is carried into the report.
            pass
        elif not restricted or restricted.get("gain") is None:
            reasons.append(
                "the gain could not be recomputed over the test weeks whose label varies, "
                "so it cannot be distinguished from detecting a reporting outage"
            )
        else:
            r_delta = restricted.get("bootstrap_delta", {})
            if "undefined" in r_delta:
                reasons.append(
                    f"restricted to the {restricted['n_weeks']} weeks with any positive, the "
                    f"gain is {restricted['gain']:+.4f} but cannot be bounded: {r_delta['undefined']}"
                )
            elif not r_delta.get("excludes_zero"):
                reasons.append(
                    f"restricted to the {restricted['n_weeks']} weeks with any positive, the gain "
                    f"is {restricted['gain']:+.4f} with 95% CI "
                    f"[{r_delta['ci_low']:+.4f}, {r_delta['ci_high']:+.4f}], which includes zero "
                    f"— the pooled gain comes from weeks in which nothing was reported anywhere"
                )

    return {"ship": not reasons, "reasons": reasons, "gain": float(gain), "metric": metric}
