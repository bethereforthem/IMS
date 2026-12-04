#!/usr/bin/env python
"""Task A — spatio-temporal incident risk by district and week.

    python ml/training/train_task_a.py
    python ml/training/train_task_a.py --snapshot 20260831_9a00298a46e9

Trains and evaluates every baseline, the deployed heuristic, and the candidate
models over identical rolling-origin folds, then applies the pre-registered
ship rule from ml/config/default.yaml.

Two evaluations are run and both are reported:

  PRIMARY     the coverage window chosen without reference to any label.
  SENSITIVITY the densest multi-source window. Reported because the primary
              window's tail is nearly empty, and a reader is entitled to see
              whether the conclusion survives the most favourable framing.

Outputs ml/evaluation/reports/task_a_<snapshot>.json and .md, plus a serving
artefact under ml/models/artifacts/ for whichever scorer wins.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ims_ml import cli, config as cfg_mod   # noqa: E402
from ims_ml import paths               # noqa: E402

cli.init()
from evaluation import metrics, runner, splits   # noqa: E402
from features import snapshot as snap_mod        # noqa: E402
from features import spatiotemporal as st        # noqa: E402
from models import baselines, heuristic, registry  # noqa: E402

MODEL_VERSION_PREFIX = "task_a"


def run_once(snap, cfg, label: str, window=None, min_train_buckets: int | None = None) -> dict:
    panel, diag = st.build_panel(snap, cfg, window=window)
    feature_cols = st.feature_columns(diag)
    tcfg = cfg["task_a_spatiotemporal"]
    min_train = min_train_buckets or tcfg["min_train_buckets"]

    folds = splits.rolling_origin(panel, min_train)
    if not folds:
        return {"label": label, "diagnostics": diag,
                "error": f"no rolling-origin folds: {panel['bucket'].nunique()} buckets is "
                         f"at or below min_train_buckets={min_train}"}
    leakage = splits.assert_no_leakage(panel, folds)

    base_list, base_skipped = baselines.build(panel)
    models = registry.build(cfg["seed"])
    events, _ = st.collect_events(snap, cfg)
    heur = heuristic.HeuristicScorer(events, tcfg["heuristic_baseline"])

    out = runner.evaluate(panel, feature_cols, base_list + models, folds, heuristic=heur)
    pooled, results = out["pooled"], out["results"]

    baseline_names = [b.name for b in base_list] + [heur.name]
    model_names = [m.name for m in models]
    best_base, best_base_row = runner.best_by(results, baseline_names)
    best_model, best_model_row = runner.best_by(results, model_names)

    per_district = {
        name: metrics.per_group(pooled, "district", "label", name)
        for name in [best_base, best_model] if name
    }

    # ── decomposition: does the gain survive inside the weeks that vary? ──────
    #
    # Pooled metrics mix two very different abilities. A test week in which NO
    # district had an incident contributes only true negatives, so a scorer that
    # detects "reporting has stopped nationally" is rewarded exactly as if it
    # had discriminated between districts. It has not. Restricting to weeks that
    # contain at least one positive isolates the ability that a patrol commander
    # would actually use: given that something will happen somewhere, WHERE?
    scorable_buckets = {f["test_bucket"] for f in out["folds"] if f["scorable"]}
    mask = pooled["bucket"].astype(str).str[:10].isin(scorable_buckets)
    restricted = {}
    if mask.any() and best_model and best_base:
        sub = pooled[mask]
        r_model = metrics.score(sub["label"].to_numpy(), sub[best_model].to_numpy())
        r_base = metrics.score(sub["label"].to_numpy(), sub[best_base].to_numpy(),
                               is_calibrated=bool(results[best_base].get("is_calibrated", True)))
        r_delta = metrics.bootstrap_ap_delta(
            sub, "label", best_model, best_base,
            n_iter=cfg["evaluation"]["bootstrap_iterations"], seed=cfg["seed"],
        )
        restricted = {
            "what": "pooled metrics restricted to test weeks containing at least one positive",
            "why": "separates spatial discrimination from detecting a national reporting gap",
            "n_rows": int(mask.sum()),
            "n_weeks": len(scorable_buckets),
            best_model: r_model,
            best_base: r_base,
            "bootstrap_delta": r_delta,
            "gain": float(r_model.get("average_precision", 0) - r_base.get("average_precision", 0))
            if "undefined" not in r_model and "undefined" not in r_base else None,
        }

    decision, delta = None, {}
    if best_model and best_base:
        delta = metrics.bootstrap_ap_delta(
            pooled, "label", best_model, best_base,
            n_iter=cfg["evaluation"]["bootstrap_iterations"], seed=cfg["seed"],
        )
        decision = metrics.ship_decision(best_model_row, best_base_row, delta,
                                         cfg["evaluation"]["ship_threshold"],
                                         restricted=restricted)

    # ── the comparison that actually drives deployment ───────────────────────
    #
    # Whatever happens to the learned models, the operational question is
    # whether the best evaluated baseline beats the heuristic already running in
    # web/src/lib/crimeAnalysis.ts. If it does, that is a shippable improvement
    # regardless of whether any model does.
    deployment = {}
    if best_base and best_base != heur.name:
        d_full = metrics.bootstrap_ap_delta(
            pooled, "label", best_base, heur.name,
            n_iter=cfg["evaluation"]["bootstrap_iterations"], seed=cfg["seed"],
        )
        deployment = {
            "challenger": best_base,
            "incumbent": heur.name,
            "challenger_ap": results[best_base].get("average_precision"),
            "incumbent_ap": results[heur.name].get("average_precision"),
            "challenger_auc": results[best_base].get("roc_auc"),
            "incumbent_auc": results[heur.name].get("roc_auc"),
            "bootstrap_delta": d_full,
        }
        if mask.any():
            sub = pooled[mask]
            deployment["restricted"] = {
                "challenger_ap": metrics.score(sub["label"].to_numpy(),
                                               sub[best_base].to_numpy()).get("average_precision"),
                "incumbent_ap": metrics.score(sub["label"].to_numpy(), sub[heur.name].to_numpy(),
                                              is_calibrated=False).get("average_precision"),
            }

    return {
        "label": label,
        "diagnostics": diag,
        "features_used": feature_cols,
        "folds": out["folds"],
        "scorable_folds": sum(1 for f in out["folds"] if f["scorable"]),
        "leakage_check": leakage,
        "baselines_skipped": base_skipped,
        "results": results,
        "best_baseline": best_base,
        "best_model": best_model,
        "bootstrap_delta": delta,
        "decision": decision,
        "restricted_to_varying_weeks": restricted,
        "deployment_comparison": deployment,
        "per_district": per_district,
        "pooled_test_rows": int(len(pooled)),
        "pooled_positives": int(pooled["label"].sum()),
        "min_train_buckets": min_train,
        "calibration_status": {
            m.name: getattr(m, "status_", None)
            for m in models if hasattr(m, "status_")
        },
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--snapshot", default=None)
    ap.add_argument("--config", default=None, type=Path)
    args = ap.parse_args()

    cfg = cfg_mod.load_config(args.config)
    cfg_mod.seed_everything(cfg["seed"])
    paths.ensure_dirs()
    snap = snap_mod.load(args.snapshot)

    print(f"Task A — snapshot {snap.name}, seed {cfg['seed']}")

    primary = run_once(snap, cfg, "primary")

    # Sensitivity: the densest multi-source window.
    events, _ = st.collect_events(snap, cfg)
    ms_start, ms_end, ms_diag = st.multi_source_window(events)
    sensitivity = None
    if ms_start is not None:
        sensitivity = run_once(
            snap, cfg, "sensitivity_dense_window",
            window=(ms_start, ms_end + np.timedelta64(6, "D")),
            min_train_buckets=cfg["task_a_spatiotemporal"]["sensitivity_min_train_buckets"],
        )
        sensitivity["window_rule"] = ms_diag

    report = {
        "task": "A_spatiotemporal_incident_risk",
        "question": "For each district, will at least one incident be recorded there next week?",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "snapshot": snap.provenance(),
        "config_hash": cfg["_config_hash"],
        "seed": cfg["seed"],
        "ship_rule": cfg["evaluation"]["ship_threshold"],
        "primary": primary,
        "sensitivity": sensitivity,
    }

    out_json = paths.REPORT_DIR / f"task_a_{snap.name}.json"
    out_json.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    (paths.REPORT_DIR / f"task_a_{snap.name}.md").write_text(_markdown(report), encoding="utf-8")

    # Persist the winning scorer for the serving job. When no model ships, the
    # artefact is the best BASELINE — serving something evaluated beats serving
    # something unevaluated, and the artefact records which it is.
    _save_artifact(snap, cfg, primary)

    _print_summary(report)
    print(f"\nWrote {out_json}")
    return 0


def _save_artifact(snap, cfg, primary: dict) -> None:
    if primary.get("error"):
        return
    decision = primary.get("decision") or {}
    ships = bool(decision.get("ship"))
    chosen = primary["best_model"] if ships else primary["best_baseline"]
    version = f"{MODEL_VERSION_PREFIX}-{chosen}-{snap.name}"
    artefact = {
        "model_version": version,
        "scorer": chosen,
        "kind": "model" if ships else "baseline",
        "shipped_by_rule": ships,
        "decision": decision,
        "features": primary["features_used"],
        "metrics": primary["results"].get(chosen, {}),
        "data_window": primary["diagnostics"]["window"],
        "snapshot": snap.name,
        "config_hash": cfg["_config_hash"],
        "seed": cfg["seed"],
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    joblib.dump(artefact, paths.ARTIFACT_DIR / "task_a_latest.joblib")
    (paths.ARTIFACT_DIR / "task_a_latest.json").write_text(
        json.dumps(artefact, indent=2, default=str), encoding="utf-8")


def _fmt(row: dict, key: str) -> str:
    if "undefined" in row:
        return f"n/a ({row['undefined']})"
    v = row.get(key)
    return "n/a" if v is None else f"{v:.4f}"


def _markdown(report: dict) -> str:
    lines = [
        f"# Task A — {report['question']}",
        "",
        f"Snapshot `{report['snapshot']['snapshot']}` · config `{report['config_hash']}` · seed {report['seed']}",
        f"Generated {report['generated_at']}",
        "",
    ]
    for key in ("primary", "sensitivity"):
        block = report.get(key)
        if not block:
            continue
        lines += [f"## {key.replace('_', ' ').title()}", ""]
        if block.get("error"):
            lines += [f"**Not evaluated:** {block['error']}", ""]
            continue
        d = block["diagnostics"]
        p = d["panel"]
        lines += [
            f"Window {d['window'].get('window_start')} to {d['window'].get('window_end')} "
            f"({d['window'].get('rule')})",
            "",
            f"- Panel: {p['rows']} district-weeks ({p['districts']} districts x {p['buckets']} weeks), "
            f"{p['positives']} positive ({p['base_rate']:.1%} base rate), {p['events_used']} events",
            f"- Rolling-origin folds: {len(block['folds'])}, of which "
            f"{block['scorable_folds']} contain both classes",
            f"- Pooled out-of-sample rows: {block['pooled_test_rows']} "
            f"({block['pooled_positives']} positive)",
            f"- Features: {', '.join(block['features_used'])}",
            "",
            "| scorer | AP | lift | ROC AUC | Brier | ECE |",
            "|---|---|---|---|---|---|",
        ]
        for name, row in block["results"].items():
            lift = "n/a" if "undefined" in row or row.get("ap_lift_over_base") is None \
                else f"{row['ap_lift_over_base']:.2f}x"
            lines.append(
                f"| `{name}` | {_fmt(row, 'average_precision')} | {lift} | "
                f"{_fmt(row, 'roc_auc')} | {_fmt(row, 'brier')} | "
                f"{_fmt(row, 'expected_calibration_error')} |"
            )
        lines.append("")
        dec = block.get("decision")
        if dec:
            verdict = "SHIP" if dec["ship"] else "NO-SHIP"
            lines += [
                f"**Decision: {verdict}** — best model `{block['best_model']}` vs best baseline "
                f"`{block['best_baseline']}`, {dec['metric']} gain {dec['gain']:+.4f}",
                "",
            ]
            for r in dec["reasons"]:
                lines.append(f"- {r}")
            lines.append("")
    return "\n".join(lines)


def _print_summary(report: dict) -> None:
    for key in ("primary", "sensitivity"):
        block = report.get(key)
        if not block:
            continue
        print(f"\n--- {key} ---")
        if block.get("error"):
            print(f"  not evaluated: {block['error']}")
            continue
        p = block["diagnostics"]["panel"]
        print(f"  panel {p['rows']} rows, {p['positives']} positive ({p['base_rate']:.1%}), "
              f"{block['scorable_folds']}/{len(block['folds'])} folds scorable")
        for name, row in block["results"].items():
            if "undefined" in row:
                print(f"    {name:<28} undefined ({row['undefined']})")
                continue
            brier = f"{row['brier']:.4f}" if row.get("brier") is not None else "n/a"
            print(f"    {name:<28} AP={row['average_precision']:.4f}  "
                  f"AUC={row['roc_auc']:.4f}  Brier={brier}")
        rest = block.get("restricted_to_varying_weeks")
        if rest and rest.get("gain") is not None:
            bm, bb = block["best_model"], block["best_baseline"]
            print(f"  restricted to the {rest['n_weeks']} weeks with any positive "
                  f"({rest['n_rows']} rows):")
            print(f"    {bm} AP={rest[bm]['average_precision']:.4f}  "
                  f"vs {bb} AP={rest[bb]['average_precision']:.4f}  "
                  f"gain={rest['gain']:+.4f}")
            d = rest["bootstrap_delta"]
            if "undefined" in d:
                print(f"    CI: {d['undefined']}")
            else:
                print(f"    CI [{d['ci_low']:+.4f}, {d['ci_high']:+.4f}] "
                      f"excludes_zero={d['excludes_zero']}")

        dep = block.get("deployment_comparison")
        if dep:
            d = dep["bootstrap_delta"]
            ci = (d["undefined"] if "undefined" in d
                  else f"CI [{d['ci_low']:+.4f}, {d['ci_high']:+.4f}] excludes_zero={d['excludes_zero']}")
            print(f"  deployment: {dep['challenger']} AP={dep['challenger_ap']:.4f} "
                  f"AUC={dep['challenger_auc']:.4f}  vs  deployed heuristic "
                  f"AP={dep['incumbent_ap']:.4f} AUC={dep['incumbent_auc']:.4f}")
            print(f"    {ci}")

        dec = block.get("decision")
        if dec:
            print(f"  DECISION: {'SHIP' if dec['ship'] else 'NO-SHIP'} ({dec['gain']:+.4f} {dec['metric']})")
            for r in dec["reasons"]:
                print(f"    - {r}")


if __name__ == "__main__":
    raise SystemExit(main())
