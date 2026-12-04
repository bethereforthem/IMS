#!/usr/bin/env python
"""Run the ML verification suite.

    python ml/tests/run_tests.py
    python ml/tests/run_tests.py --quiet         only failures
    python ml/tests/run_tests.py --suite leakage

Exit code 0 when everything passes. Invoked by web/scripts/verify-ml-pipeline.js,
which also re-checks the snapshot independently in JavaScript — a de-identification
guarantee enforced only by the code that produced the data is not a guarantee.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ims_ml import cli   # noqa: E402

cli.init()

from tests import (   # noqa: E402
    test_deidentification,
    test_no_leakage,
    test_reproducibility,
    test_serving_contract,
    test_synthetic_recovery,
)
from tests.harness import run   # noqa: E402

MODULES = [
    test_deidentification,
    test_no_leakage,
    test_synthetic_recovery,
    test_reproducibility,
    test_serving_contract,
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--quiet", action="store_true", help="print only failing checks")
    ap.add_argument("--suite", default=None, help="substring filter on suite names")
    args = ap.parse_args()

    tests = [t for m in MODULES for t in m.TESTS]
    if args.suite:
        tests = [t for t in tests if args.suite.lower() in t[0].lower()]
        if not tests:
            print(f"No suite matches {args.suite!r}")
            return 2

    print(f"ML pipeline verification — {len(tests)} suites\n{'=' * 60}")
    return run(tests, verbose=not args.quiet)


if __name__ == "__main__":
    raise SystemExit(main())
