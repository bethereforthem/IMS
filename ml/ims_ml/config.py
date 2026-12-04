"""Config loading, plus the hash that ties a result back to the settings that produced it."""

from __future__ import annotations

import hashlib
import json
import os
import random
from pathlib import Path
from typing import Any

import numpy as np
import yaml

from . import paths


def load_config(path: Path | None = None) -> dict[str, Any]:
    cfg_path = path or (paths.CONFIG_DIR / "default.yaml")
    with open(cfg_path, "r", encoding="utf-8") as fh:
        cfg = yaml.safe_load(fh)
    cfg["_config_path"] = str(cfg_path)
    cfg["_config_hash"] = config_hash(cfg)
    return cfg


def config_hash(cfg: dict[str, Any]) -> str:
    """Stable short hash of the settings, excluding bookkeeping keys.

    Recorded in every snapshot manifest and metrics report so a number can
    always be traced to the exact configuration behind it.
    """
    clean = {k: v for k, v in cfg.items() if not k.startswith("_")}
    blob = json.dumps(clean, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:12]


def load_deny_rules() -> dict[str, Any]:
    with open(paths.CONFIG_DIR / "deny_columns.json", "r", encoding="utf-8") as fh:
        return json.load(fh)


def seed_everything(seed: int) -> None:
    """Seed every source of randomness the pipeline touches.

    scikit-learn estimators additionally take `random_state=seed` explicitly —
    the global seed alone does not make them deterministic.
    """
    os.environ["PYTHONHASHSEED"] = str(seed)
    random.seed(seed)
    np.random.seed(seed)


def load_env() -> dict[str, str]:
    """Read SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY from the repo's env files.

    First file wins, matching web/scripts/lib/index.js — web/.env.local is what
    Next actually runs with, so it must also be what ml/ extracts with.
    """
    env: dict[str, str] = {}
    for f in paths.ENV_FILES:
        if not f.exists():
            continue
        for line in f.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            key = key.strip()
            if key and key not in env:
                env[key] = val.strip().strip("\"'")
    for k, v in os.environ.items():           # a real env var overrides the file
        if k.startswith(("SUPABASE_", "IMS_")):
            env[k] = v
    return env
