"""Training entrypoints. One per task, plus `run_all.py`.

Each is seeded, config-driven, CPU-only, and writes a metrics report to
ml/evaluation/reports/. Re-running with the same snapshot and seed reproduces
the numbers exactly; ml/tests/test_reproducibility.py asserts it.
"""
