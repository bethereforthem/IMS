#!/usr/bin/env python
"""Task C — escalation risk for a community-reported subject.

    python ml/training/train_task_c.py

Enumerates every escalation label the schema supports and evaluates the task
only if one of them has enough positives. On the current corpus none does, and
the report says so with the count for each definition, so the no-ship verdict
can be checked rather than taken on trust.

This is the highest-stakes task in the package and the one with the least
evidence. It stays unbuilt deliberately.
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
from features import escalation                    # noqa: E402
from features import snapshot as snap_mod          # noqa: E402
from models import registry                        # noqa: E402

cli.init()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--snapshot", default=None)
    ap.add_argument("--config", default=None, type=Path)
    args = ap.parse_args()

    cfg = cfg_mod.load_config(args.config)
    cfg_mod.seed_everything(cfg["seed"])
    paths.ensure_dirs()
    snap = snap_mod.load(args.snapshot)
    print(f"Task C — snapshot {snap.name}, seed {cfg['seed']}")

    df, diag = escalation.build(snap, cfg)

    report = {
        "task": "C_escalation_risk",
        "question": "Will a community-reported subject's report escalate into formal action?",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "snapshot": snap.provenance(),
        "config_hash": cfg["_config_hash"],
        "seed": cfg["seed"],
        "diagnostics": diag,
    }

    if df.empty:
        report["decision"] = {
            "ship": False,
            "reasons": [diag["error"]],
            "what_would_change_this": (
                "The register must record what happened AFTER a community report: whether a "
                "case was opened, whether the status moved beyond REPORTED, whether an "
                "escalation reason was logged. Until then this task has no outcome to learn "
                "and no outcome to be evaluated against. Roughly 20 escalated reports would "
                "make a first evaluation possible; that is a data-collection change, not a "
                "modelling one."
            ),
        }
        report["harm_note"] = (
            "Shipping an unvalidated escalation score would attach a risk number to a NAMED "
            "person on the strength of a neighbour's report, with no evidence it predicts "
            "anything. That number would be visible at a checkpoint. See ml/FAIRNESS.md."
        )
    else:
        # The corpus does not reach here today. The path is implemented and
        # tested against synthetic labels (ml/tests/test_task_c_path.py) so it
        # is ready the moment outcomes start being recorded.
        X = df[escalation.FEATURE_COLUMNS].astype(float)
        y = df["label"].to_numpy(dtype=int)
        cut = int(len(df) * 0.7)
        tr, te = np.arange(cut), np.arange(cut, len(df))
        results = {}
        for scorer in registry.build(cfg["seed"], calibrate=False):
            scorer.fit(X.iloc[tr], y[tr])
            p = scorer.predict_proba(X.iloc[te])[:, 1]
            results[scorer.name] = metrics.score(y[te], p,
                                                 is_calibrated=bool(getattr(scorer, "is_calibrated", True)))
        report["results"] = results
        report["split"] = {"scheme": "temporal 70/30 on reported_at",
                           "n_train": int(len(tr)), "n_test": int(len(te))}
        report["decision"] = {
            "ship": False,
            "reasons": ["a first evaluation exists but escalation decisions affect a named "
                        "individual; this task requires a human review of the fairness audit "
                        "before any output reaches an officer"],
        }

    out = paths.REPORT_DIR / f"task_c_{snap.name}.json"
    out.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    _write_md(report, snap)

    print(f"  {diag['reports']} community reports")
    for name, info in diag["candidate_labels"].items():
        print(f"    label {name:<28} {info['positives']:>3} positives / {info['n']} reports")
    print(f"  DECISION: NO-SHIP")
    for r in report["decision"]["reasons"]:
        print(f"    - {r}")
    print(f"\nWrote {out}")
    return 0


def _write_md(report: dict, snap) -> None:
    d = report["diagnostics"]
    lines = [
        f"# Task C — {report['question']}", "",
        f"Snapshot `{report['snapshot']['snapshot']}` · seed {report['seed']}", "",
        f"{d['reports']} community reports examined. Every escalation definition the schema "
        f"supports was tried:", "",
        "| candidate label | definition | positives |", "|---|---|---|",
    ]
    for name, info in d["candidate_labels"].items():
        lines.append(f"| `{name}` | {info['definition']} | **{info['positives']}** / {info['n']} |")
    lines += ["", f"Minimum required: {d['min_positives_required']} positives.", ""]
    dec = report["decision"]
    lines += [f"**Decision: {'SHIP' if dec['ship'] else 'NO-SHIP'}**", ""]
    lines += [f"- {r}" for r in dec["reasons"]]
    if dec.get("what_would_change_this"):
        lines += ["", "## What would change this", "", dec["what_would_change_this"]]
    if report.get("harm_note"):
        lines += ["", "## Why this is not shipped anyway", "", report["harm_note"]]
    (paths.REPORT_DIR / f"task_c_{snap.name}.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
