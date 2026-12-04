#!/usr/bin/env python
"""Task B — does a subject reappear in a later case within the horizon?

    python ml/training/train_task_b.py

Expanding-origin split on first-case date, with subjects whose horizon has not
elapsed censored out. Writes ml/evaluation/reports/task_b_<snapshot>.json/.md.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ims_ml import cli, config as cfg_mod, paths   # noqa: E402
from evaluation import metrics                     # noqa: E402
from features import linkage                       # noqa: E402
from features import snapshot as snap_mod          # noqa: E402
from models import registry                        # noqa: E402
from sklearn.metrics import average_precision_score  # noqa: E402

cli.init()


class _PriorRate:
    name = "baseline_prior"
    is_calibrated = True

    def fit(self, X, y):
        self.p_ = float(np.mean(y)) if len(y) else 0.0
        return self

    def predict_proba(self, X):
        p = np.clip(np.full(len(X), self.p_), 1e-6, 1 - 1e-6)
        return np.column_stack([1 - p, p])


class _ThreatLevel:
    """The operational status quo: rank by the officer-assigned threat level.

    This is what the register already does, so it is the baseline a model has to
    beat to justify existing.
    """

    name = "baseline_officer_threat_level"
    is_calibrated = False

    def fit(self, X, y):
        return self

    def predict_proba(self, X):
        t = X["threat_level"].to_numpy(dtype=float)
        p = np.clip((t - 1) / 4.0, 1e-6, 1 - 1e-6)
        return np.column_stack([1 - p, p])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--snapshot", default=None)
    ap.add_argument("--config", default=None, type=Path)
    args = ap.parse_args()

    cfg = cfg_mod.load_config(args.config)
    cfg_mod.seed_everything(cfg["seed"])
    paths.ensure_dirs()
    snap = snap_mod.load(args.snapshot)
    print(f"Task B — snapshot {snap.name}, seed {cfg['seed']}")

    df, diag = linkage.build_subjects(snap, cfg)
    min_pos = int(cfg["task_b_linkage"]["min_positives"])

    report = {
        "task": "B_case_linkage_reappearance",
        "question": (
            f"As of a subject's first recorded case, do they appear in another case "
            f"within {diag.get('horizon_days')} days?"
        ),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "snapshot": snap.provenance(),
        "config_hash": cfg["_config_hash"],
        "seed": cfg["seed"],
        "diagnostics": diag,
    }

    folds = linkage.temporal_folds(df) if not df.empty else []
    positives = int(diag.get("positives") or 0)

    if df.empty or not folds:
        report["decision"] = {
            "ship": False,
            "reasons": [diag.get("error") or
                        f"only {len(df)} eligible subjects after censoring — too few for a "
                        f"temporal split with a usable training set"],
        }
    else:
        results, pooled = _evaluate(df, folds, cfg)
        report["results"] = results
        report["pooled_test_rows"] = int(len(pooled))
        report["pooled_positives"] = int(pooled["label"].sum())

        base_names = ["baseline_prior", "baseline_officer_threat_level"]
        model_names = [n for n in results if n not in base_names]
        best_base = _best(results, base_names)
        best_model = _best(results, model_names)

        delta, decision = {}, None
        if best_model and best_base:
            delta = metrics.bootstrap_ap_delta(
                pooled, "label", best_model, best_base, group_col="fold",
                n_iter=cfg["evaluation"]["bootstrap_iterations"], seed=cfg["seed"],
            )
            decision = metrics.ship_decision(
                results[best_model], results[best_base], delta,
                cfg["evaluation"]["ship_threshold"],
                restricted={"not_applicable":
                            "Task B splits over subjects ordered by first-case date, not over "
                            "time buckets, so the reporting-outage confound that rule guards "
                            "against cannot arise here"},
            )
        report["best_baseline"] = best_base
        report["best_model"] = best_model
        report["bootstrap_delta"] = delta
        report["decision"] = decision

        # Fairness audit on an attribute deliberately kept OUT of the features.
        report["fairness_audit"] = {
            col: metrics.per_group(pooled.assign(**{col: df.iloc[pooled["row"]][col].to_numpy()}),
                                   col, "label", best_model)
            for col in ["gender"] if best_model and col in df.columns
        }

        # Sample size is the binding constraint and leads the verdict. Below the
        # threshold the metrics above are diagnostics, not evidence: with a
        # handful of positives, average precision moves by tenths when a single
        # subject changes fold, and quoting it as a comparison would invite a
        # conclusion the data cannot support.
        if positives < min_pos:
            decision = decision or {"ship": False, "reasons": [], "gain": None,
                                    "metric": cfg["evaluation"]["ship_threshold"]["metric"]}
            decision["ship"] = False
            decision["reasons"].insert(0, (
                f"only {positives} positive subjects among {diag.get('subjects_eligible')} "
                f"eligible, below the {min_pos} this task requires before any number is "
                f"treated as evidence — the metrics in this report are diagnostics only"
            ))
            report["metrics_are_diagnostic_only"] = True

    _write(report, snap)
    _print(report)
    return 0


def _evaluate(df, folds, cfg):
    import pandas as pd

    X = df[linkage.FEATURE_COLUMNS].astype(float)
    y = df["label"].to_numpy(dtype=int)
    scorers = [_PriorRate(), _ThreatLevel()] + registry.build(cfg["seed"], calibrate=False)

    rows = []
    preds: dict[str, list] = {s.name: [] for s in scorers}
    idx_all, fold_all, y_all = [], [], []

    for fi, (tr, te) in enumerate(folds):
        idx_all.extend(te.tolist())
        fold_all.extend([fi] * len(te))
        y_all.extend(y[te].tolist())
        for s in scorers:
            if y[tr].sum() == 0:
                preds[s.name].extend([float(y[tr].mean())] * len(te))
                continue
            if getattr(s, "wants_counts", False):
                s.fit(X.iloc[tr], y[tr], counts=y[tr].astype(float))
            else:
                s.fit(X.iloc[tr], y[tr])
            preds[s.name].extend(s.predict_proba(X.iloc[te])[:, 1].tolist())
        rows.append({"fold": fi, "n_train": len(tr), "n_test": len(te),
                     "positives_in_test": int(y[te].sum())})

    pooled = pd.DataFrame({"row": idx_all, "fold": fold_all, "label": y_all})
    for name, p in preds.items():
        pooled[name] = p

    results = {}
    for s in scorers:
        results[s.name] = metrics.score(pooled["label"].to_numpy(), pooled[s.name].to_numpy(),
                                        is_calibrated=bool(getattr(s, "is_calibrated", True)))
        results[s.name]["folds"] = rows
    return results, pooled


def _best(results, names):
    best, val = None, -np.inf
    for n in names:
        r = results.get(n, {})
        if "undefined" in r or r.get("average_precision") is None:
            continue
        if r["average_precision"] > val:
            best, val = n, r["average_precision"]
    return best


def _write(report, snap):
    out = paths.REPORT_DIR / f"task_b_{snap.name}.json"
    out.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    d = report["diagnostics"]
    lines = [
        f"# Task B — {report['question']}", "",
        f"Snapshot `{report['snapshot']['snapshot']}` · seed {report['seed']}", "",
        f"- Case-subject links: {d.get('links')} ({d.get('links_with_case_date')} with a usable case date)",
        f"- Subjects: {d.get('subjects_total')} total, {d.get('subjects_censored')} censored, "
        f"**{d.get('subjects_eligible')} eligible**",
        f"- Positives: {d.get('positives')} ({(d.get('base_rate') or 0):.1%})",
        f"- Censoring: {d.get('censoring_rule')}",
        f"- Time basis: {d.get('time_basis')}", "",
    ]
    if report.get("results"):
        lines += ["| scorer | AP | ROC AUC | Brier |", "|---|---|---|---|"]
        for name, r in report["results"].items():
            if "undefined" in r:
                lines.append(f"| `{name}` | n/a ({r['undefined']}) | | |")
            else:
                brier = f"{r['brier']:.4f}" if r.get("brier") is not None else "n/a"
                lines.append(f"| `{name}` | {r['average_precision']:.4f} | {r['roc_auc']:.4f} | {brier} |")
        lines.append("")
    dec = report.get("decision")
    if dec:
        lines += [f"**Decision: {'SHIP' if dec['ship'] else 'NO-SHIP'}**", ""]
        lines += [f"- {r}" for r in dec.get("reasons", [])]
    (paths.REPORT_DIR / f"task_b_{snap.name}.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"\nWrote {out}")


def _print(report):
    d = report["diagnostics"]
    print(f"  subjects {d.get('subjects_total')} total / {d.get('subjects_censored')} censored / "
          f"{d.get('subjects_eligible')} eligible, {d.get('positives')} positive")
    for name, r in (report.get("results") or {}).items():
        if "undefined" in r:
            print(f"    {name:<28} undefined ({r['undefined']})")
        else:
            print(f"    {name:<28} AP={r['average_precision']:.4f}  AUC={r['roc_auc']:.4f}")
    dec = report.get("decision")
    if dec:
        print(f"  DECISION: {'SHIP' if dec['ship'] else 'NO-SHIP'}")
        for r in dec.get("reasons", []):
            print(f"    - {r}")


if __name__ == "__main__":
    raise SystemExit(main())
