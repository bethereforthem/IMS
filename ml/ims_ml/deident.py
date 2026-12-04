"""De-identification. The only sanctioned path from the database into ml/data.

Two independent controls, because either one alone fails in a predictable way:

  1. A column allow-list (ml/config/default.yaml) plus a deny-list
     (ml/config/deny_columns.json) applied to column NAMES. Catches the fields
     someone knew were sensitive.

  2. A regex scan of every emitted CELL. Catches the field nobody thought about
     — a `location_description` that turns out to hold "next to <name>'s shop",
     a status column someone repurposed for notes.

Control 2 is the one that matters. Control 1 encodes what we already know; only
control 2 can catch what we got wrong. Both are enforced at extraction time and
re-checked from the outside by web/scripts/verify-ml-pipeline.js, so a snapshot
that slipped past the writer still fails the harness.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from pathlib import Path
from typing import Any

import pandas as pd

from . import paths

# Identifier columns are replaced by an HMAC surrogate. The DOMAIN is the entity
# the identifier refers to, never the column it was found in — `suspects.id` and
# `case_suspects.suspect_id` are the same person and must produce the same key,
# or the linkage task has nothing to join on.
ID_DOMAINS: dict[str, str] = {
    "suspect_id": "subject",
    "case_id": "case",
    "prediction_id": "prediction",
    "run_id": "run",
    "intelligence_event_id": "intel_event",
}

TABLE_ENTITY: dict[str, str] = {
    "community_threat_records": "community_report",
    "intelligence_events": "intel_event",
    "cases": "case",
    "suspects": "subject",
    "corrections_records": "corrections",
    "alerts": "alert",
    "ai_prediction_feedback": "feedback",
}

RENAME: dict[str, str] = {
    "suspect_id": "subject_key",
    "case_id": "case_key",
    "prediction_id": "prediction_key",
    "run_id": "run_key",
    "intelligence_event_id": "intel_event_key",
}


class DeidentificationError(RuntimeError):
    """Raised when data that must not leave the database was about to."""


# ── surrogate keys ───────────────────────────────────────────────────────────

SALT_FILE = paths.DATA_DIR / ".snapshot_salt"


def get_salt() -> bytes:
    """Per-deployment HMAC salt, generated once and never committed.

    Without a salt, an identifier hash is reversible by anyone who can enumerate
    the candidate space. UUIDv4 is not enumerable, so the salt is not load-
    bearing against an outsider — it is load-bearing against someone holding a
    copy of the register who wants to re-link an exported snapshot to it.

    Consequence, recorded honestly: surrogate keys are stable within a
    deployment but differ across machines, so two snapshots taken on different
    hosts cannot be joined. Model reproducibility does not depend on the salt
    (keys are never features, only join keys and group labels).
    """
    if SALT_FILE.exists():
        return SALT_FILE.read_bytes()
    paths.DATA_DIR.mkdir(parents=True, exist_ok=True)
    salt = secrets.token_bytes(32)
    SALT_FILE.write_bytes(salt)
    return salt


def hash_id(value: Any, domain: str, salt: bytes) -> str | None:
    if value is None or (isinstance(value, float) and pd.isna(value)) or value == "":
        return None
    msg = f"{domain}:{value}".encode("utf-8")
    return hmac.new(salt, msg, hashlib.sha256).hexdigest()[:16]


# ── deny-list enforcement ────────────────────────────────────────────────────

def blocked_columns(columns: list[str], rules: dict) -> dict[str, str]:
    """Return {column: matched_term} for every column the deny-list rejects."""
    exempt = {k for k in rules.get("column_exemptions", {}) if not k.startswith("_")}
    hits: dict[str, str] = {}
    for col in columns:
        if col in exempt:
            continue
        low = col.lower()
        for term in rules["columns"]:
            if term in low:
                hits[col] = term
                break
    return hits


def scan_values(df: pd.DataFrame, rules: dict) -> list[dict]:
    """Regex-scan every cell. Returns one finding per (column, pattern) hit.

    Runs over the stringified frame so numeric and list-valued columns are
    covered too — a 16-digit NID stored as an integer is still a NID.
    """
    findings: list[dict] = []
    compiled = [(p["name"], re.compile(p["regex"]), p["why"]) for p in rules["value_patterns"]]
    for col in df.columns:
        series = df[col].dropna().astype(str)
        if series.empty:
            continue
        for name, rx, why in compiled:
            mask = series.str.contains(rx, regex=True, na=False)
            if mask.any():
                sample = series[mask].iloc[0]
                findings.append({
                    "column": col,
                    "pattern": name,
                    "why": why,
                    "matches": int(mask.sum()),
                    # The sample is redacted: a leak report that quotes the leak
                    # writes the identifier into the log file that gets emailed.
                    "sample_redacted": f"<{len(sample)} chars, starts {sample[:3]!r}>",
                })
    return findings


def deidentify(df: pd.DataFrame, table: str, source_cfg: dict, rules: dict, salt: bytes) -> pd.DataFrame:
    """Hash identifiers, degrade coordinates, drop derived-from columns, verify.

    Raises rather than dropping on a deny-list hit. A column that should not be
    here is a bug in the extraction config, and silently removing it would let
    that bug persist unnoticed until a column the models need disappears too.
    """
    out = df.copy()

    for col in source_cfg.get("hash_columns", []):
        if col not in out.columns:
            continue
        domain = TABLE_ENTITY.get(table, table) if col == "id" else ID_DOMAINS.get(col, col)
        new_name = f"{TABLE_ENTITY.get(table, table)}_key" if col == "id" else RENAME.get(col, f"{col}_key")
        out[new_name] = out[col].map(lambda v: hash_id(v, domain, salt))
        out = out.drop(columns=[col])

    for col in source_cfg.get("drop_after_derive", []):
        if col in out.columns:
            out = out.drop(columns=[col])

    for col, places in rules.get("precision_limits", {}).items():
        if col.startswith("_") or col not in out.columns:
            continue
        out[col] = pd.to_numeric(out[col], errors="coerce").round(places)

    # List-valued columns (escalation_reasons) arrive as Python lists from JSON.
    # Flatten to a sorted, comma-joined string so the value scan sees the
    # contents rather than "[]".
    for col in out.columns:
        if out[col].map(lambda v: isinstance(v, (list, dict))).any():
            out[col] = out[col].map(
                lambda v: ",".join(sorted(map(str, v))) if isinstance(v, list) else (str(v) if v else "")
            )

    bad = blocked_columns(list(out.columns), rules)
    if bad:
        raise DeidentificationError(
            f"{table}: columns rejected by the deny-list: "
            + ", ".join(f"{c} (matched {t!r})" for c, t in bad.items())
            + ". Remove them from the allow-list in ml/config/default.yaml, or, if the "
              "field is genuinely non-identifying, add a justified entry to "
              "column_exemptions in ml/config/deny_columns.json."
        )

    findings = scan_values(out, rules)
    if findings:
        detail = "; ".join(f"{f['column']} matched {f['pattern']} x{f['matches']}" for f in findings)
        raise DeidentificationError(f"{table}: identifying values found in emitted data: {detail}")

    return out
