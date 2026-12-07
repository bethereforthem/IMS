"""Filesystem layout. Every other module asks here rather than joining paths."""

from __future__ import annotations

import sys
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ROOT.parent

CONFIG_DIR = ML_ROOT / "config"
DATA_DIR = ML_ROOT / "data"
SNAPSHOT_DIR = DATA_DIR / "snapshots"
REPORT_DIR = ML_ROOT / "evaluation" / "reports"
ARTIFACT_DIR = ML_ROOT / "models" / "artifacts"
SERVING_OUT = ML_ROOT / "serving" / "out"

# The authoritative administrative hierarchy, shared with the web app.
ADMIN_DIVISIONS_CSV = REPO_ROOT / "data" / "Rwanda_Administrative_Divisions.csv"

# Secrets live where the Node scripts already keep them. ml/ never gets its own
# copy of a service-role key.
# backend/.env first: it holds IMS_DB_* for the local database, the only one ml/ may use.
ENV_FILES = [REPO_ROOT / "backend" / ".env", REPO_ROOT / "web" / ".env.local", REPO_ROOT / ".env"]


def ensure_dirs() -> None:
    for d in (SNAPSHOT_DIR, REPORT_DIR, ARTIFACT_DIR, SERVING_OUT):
        d.mkdir(parents=True, exist_ok=True)


def bootstrap_path() -> None:
    """Put ml/ on sys.path so entrypoints can import sibling packages.

    Scripts under ml/training and ml/data are run directly (`python
    ml/training/train_task_a.py`), which puts their own directory on sys.path
    rather than ml/. This makes `features`, `models` and `ims_ml` importable
    regardless of where the interpreter was started from.
    """
    p = str(ML_ROOT)
    if p not in sys.path:
        sys.path.insert(0, p)
