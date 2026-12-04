"""The snapshot must contain nothing that identifies a person."""

from __future__ import annotations

import re

import pandas as pd

from ims_ml import config as cfg_mod
from ims_ml import deident
from features import snapshot as snap_mod


def test_snapshot_is_clean(s) -> None:
    rules = cfg_mod.load_deny_rules()
    snap = snap_mod.load()
    s.check(True, f"snapshot under test: {snap.name}")

    csvs = sorted(snap.path.glob("*.csv"))
    s.check(len(csvs) > 0, "snapshot contains CSV files", f"{len(csvs)} files")

    for fp in csvs:
        df = pd.read_csv(fp)

        bad = deident.blocked_columns(list(df.columns), rules)
        s.check(not bad, f"{fp.name}: no deny-listed column names",
                "" if not bad else f"rejected: {bad}")

        findings = deident.scan_values(df, rules)
        s.check(not findings, f"{fp.name}: no identifying values in any cell",
                "" if not findings else
                "; ".join(f"{f['column']} matched {f['pattern']} x{f['matches']}" for f in findings))


def test_surrogate_keys_are_hashes(s) -> None:
    """Key columns must be HMAC surrogates, never raw UUIDs."""
    snap = snap_mod.load()
    uuid_re = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-")
    hash_re = re.compile(r"^[0-9a-f]{16}$")

    checked = 0
    for fp in sorted(snap.path.glob("*.csv")):
        df = pd.read_csv(fp)
        for col in [c for c in df.columns if c.endswith("_key")]:
            vals = df[col].dropna().astype(str)
            if vals.empty:
                continue
            checked += 1
            s.check(not vals.str.match(uuid_re).any(), f"{fp.name}:{col} holds no raw UUID")
            s.check(vals.str.match(hash_re).all(), f"{fp.name}:{col} is a 16-hex surrogate",
                    f"example: {vals.iloc[0]}")
    s.check(checked > 0, "at least one surrogate key column exists", f"{checked} checked")


def test_keys_join_across_tables(s) -> None:
    """De-identification must not destroy the linkage the tasks depend on.

    A surrogate scheme that hashed per-column would pass every privacy check
    above and silently break Task B, because a subject in `suspects` would no
    longer match the same subject in `case_suspects`.
    """
    snap = snap_mod.load()
    suspects = set(snap.table("suspects")["subject_key"].dropna())
    links = snap.table("case_suspects")
    linked = set(links["subject_key"].dropna())
    overlap = suspects & linked
    s.check(len(overlap) > 0, "subject_key joins suspects to case_suspects",
            f"{len(overlap)} of {len(linked)} linked subjects resolve")

    cases = set(snap.table("cases")["case_key"].dropna())
    case_overlap = cases & set(links["case_key"].dropna())
    s.check(len(case_overlap) > 0, "case_key joins cases to case_suspects",
            f"{len(case_overlap)} cases resolve")


def test_coordinates_are_degraded(s) -> None:
    """Coordinates must be no finer than the configured precision."""
    rules = cfg_mod.load_deny_rules()
    limits = {k: v for k, v in rules["precision_limits"].items() if not k.startswith("_")}
    snap = snap_mod.load()

    checked = 0
    for fp in sorted(snap.path.glob("*.csv")):
        df = pd.read_csv(fp)
        for col, dp in limits.items():
            if col not in df.columns:
                continue
            vals = pd.to_numeric(df[col], errors="coerce").dropna()
            if vals.empty:
                continue
            checked += 1
            over = (vals.round(dp) != vals).sum()
            s.check(over == 0, f"{fp.name}:{col} rounded to {dp} dp",
                    f"{over} values finer than {dp} dp")
    s.check(checked > 0, "coordinate columns were present and checked", f"{checked} checked")


def test_manifest_records_provenance(s) -> None:
    snap = snap_mod.load()
    m = snap.manifest
    for key in ("config_hash", "seed", "deny_rules_sha256", "salt_fingerprint", "tables"):
        s.check(key in m, f"manifest records {key}")
    s.check(m["deidentification"]["free_text_emitted"] is False, "manifest asserts no free text")
    s.check(m["deidentification"]["images_or_embeddings_emitted"] is False,
            "manifest asserts no images or embeddings")
    for table, info in m["tables"].items():
        s.check("sha256" in info, f"manifest checksums {table}")


TESTS = [
    ("deident: snapshot has no identifying field", test_snapshot_is_clean),
    ("deident: identifiers are surrogates", test_surrogate_keys_are_hashes),
    ("deident: surrogate keys still join", test_keys_join_across_tables),
    ("deident: coordinates degraded", test_coordinates_are_degraded),
    ("deident: manifest records provenance", test_manifest_records_provenance),
]
