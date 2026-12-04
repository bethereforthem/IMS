#!/usr/bin/env python
"""Run all three tasks end to end and print the decision table.

    python ml/training/run_all.py
    python ml/training/run_all.py --extract     re-extract a snapshot first

This is the command behind every number in ml/RESULTS.md.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML))

from ims_ml import cli, paths   # noqa: E402
from features import snapshot as snap_mod   # noqa: E402

cli.init()


def _run(script: Path, extra: list[str]) -> int:
    print(f"\n{'=' * 70}\n{script.relative_to(ML.parent)}\n{'=' * 70}")
    return subprocess.call([sys.executable, str(script), *extra])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--extract", action="store_true", help="re-extract a snapshot before training")
    ap.add_argument("--snapshot", default=None)
    args = ap.parse_args()

    if args.extract:
        if _run(ML / "data" / "extract.py", []) != 0:
            print("\nExtraction failed — stopping.")
            return 1

    extra = ["--snapshot", args.snapshot] if args.snapshot else []
    codes = [_run(ML / "training" / f"train_task_{t}.py", extra) for t in ("a", "b", "c")]

    print(f"\n{'=' * 70}\nDECISIONS\n{'=' * 70}")
    snap = snap_mod.load(args.snapshot)
    for task in ("a", "b", "c"):
        fp = paths.REPORT_DIR / f"task_{task}_{snap.name}.json"
        if not fp.exists():
            print(f"  Task {task.upper()}: no report produced")
            continue
        r = json.loads(fp.read_text(encoding="utf-8"))
        d = (r.get("primary") or r).get("decision") or r.get("decision") or {}
        verdict = "SHIP" if d.get("ship") else "NO-SHIP"
        print(f"\n  Task {task.upper()}: {verdict}")
        for reason in d.get("reasons", []):
            print(f"    - {reason}")

    print("\nReports: ml/evaluation/reports/   Narrative: ml/RESULTS.md")
    return 0 if all(c == 0 for c in codes) else 1


if __name__ == "__main__":
    raise SystemExit(main())
