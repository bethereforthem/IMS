#!/usr/bin/env python
"""Build a versioned, de-identified training snapshot from the live register.

    python ml/data/extract.py                 # write a new snapshot
    python ml/data/extract.py --dry-run       # extract + check, write nothing
    python ml/data/extract.py --tag pre-p14   # human-readable suffix

Output: ml/data/snapshots/<UTC-date>_<config-hash>[_<tag>]/
            <table>.csv              one per source, de-identified
            manifest.json            provenance, row counts, checksums, columns
            DEIDENTIFICATION.txt     what was removed and why

The snapshot is the unit of reproducibility: a metrics report names the snapshot
it was computed from, and re-running training against that directory reproduces
the numbers exactly. Snapshots are gitignored — the manifest is the thing that
travels, and it is enough to tell whether two results are comparable.

WHAT THIS DELIBERATELY DOES NOT EMIT: names, national IDs, passport numbers,
phone numbers, addresses, photographs, face embeddings, and every free-text
field (descriptions, notes, case summaries, investigation report bodies). The
investigation reports are the richest text in the register and would be the
obvious thing to mine; they are also where victim and witness names live, so
they are excluded wholesale rather than filtered. See ml/FAIRNESS.md.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ims_ml import config as cfg_mod          # noqa: E402
from ims_ml import db as db_mod               # noqa: E402
from ims_ml import deident, geo, paths, timeutil  # noqa: E402


def _derive_district(df: pd.DataFrame, source_cfg: dict) -> pd.DataFrame:
    """Attach a `district` column before any text is dropped."""
    col = source_cfg.get("derive_district_from")
    if col and col in df.columns:
        df["district"] = df[col].map(geo.resolve_district)
    elif "district" not in df.columns and {"location_lat", "location_lng"} <= set(df.columns):
        df["district"] = [
            geo.nearest_district(a, b) for a, b in zip(df["location_lat"], df["location_lng"])
        ]
    return df


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="extract and verify, write nothing")
    ap.add_argument("--tag", default=None, help="human-readable suffix for the snapshot directory")
    ap.add_argument("--config", default=None, type=Path)
    args = ap.parse_args()

    cfg = cfg_mod.load_config(args.config)
    rules = cfg_mod.load_deny_rules()
    env = cfg_mod.load_env()
    client = db_mod.from_env(env)
    salt = deident.get_salt()
    paths.ensure_dirs()

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    name = f"{stamp}_{cfg['_config_hash']}" + (f"_{args.tag}" if args.tag else "")
    out_dir = paths.SNAPSHOT_DIR / name

    frames: dict[str, pd.DataFrame] = {}
    per_table: dict[str, dict] = {}

    for table, source_cfg in cfg["extraction"]["sources"].items():
        raw = client.select(table, source_cfg["columns"])
        df = pd.DataFrame(raw, columns=source_cfg["columns"]) if raw else pd.DataFrame(columns=source_cfg["columns"])
        raw_rows = len(df)

        df = _derive_district(df, source_cfg)
        clean = deident.deidentify(df, table, source_cfg, rules, salt)

        tcol = source_cfg.get("time_column")
        span = {}
        if tcol and tcol in clean.columns and not clean[tcol].dropna().empty:
            ts = timeutil.parse_ts(clean[tcol], label=f"{table}.{tcol}").dropna()
            if not ts.empty:
                span = {"min": ts.min().isoformat(), "max": ts.max().isoformat()}

        frames[table] = clean
        per_table[table] = {
            "rows": raw_rows,
            "columns_emitted": list(clean.columns),
            "columns_requested": source_cfg["columns"],
            "hashed": source_cfg.get("hash_columns", []),
            "dropped_after_derive": source_cfg.get("drop_after_derive", []),
            "time_column": tcol,
            "time_span": span,
        }
        print(f"  {table:<28} {raw_rows:>5} rows  ->  {len(clean.columns)} columns"
              + (f"  [{span['min'][:10]} .. {span['max'][:10]}]" if span else "  [no timestamps]"))

    if args.dry_run:
        print(f"\nDry run: {sum(len(f) for f in frames.values())} rows passed de-identification. Nothing written.")
        return 0

    out_dir.mkdir(parents=True, exist_ok=True)
    for table, df in frames.items():
        fp = out_dir / f"{table}.csv"
        df.to_csv(fp, index=False)
        per_table[table]["file"] = fp.name
        per_table[table]["sha256"] = _sha256(fp)

    manifest = {
        "snapshot": name,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "config_path": cfg["_config_path"],
        "config_hash": cfg["_config_hash"],
        "seed": cfg["seed"],
        "deny_rules_sha256": hashlib.sha256(
            (paths.CONFIG_DIR / "deny_columns.json").read_bytes()
        ).hexdigest()[:16],
        "salt_fingerprint": hashlib.sha256(salt).hexdigest()[:12],
        "tables": per_table,
        "total_rows": sum(len(f) for f in frames.values()),
        "deidentification": {
            "identifier_strategy": "HMAC-SHA256(salt, '<entity>:<uuid>') truncated to 16 hex chars",
            "coordinate_precision_dp": cfg_mod.load_deny_rules()["precision_limits"],
            "free_text_emitted": False,
            "images_or_embeddings_emitted": False,
        },
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    (out_dir / "DEIDENTIFICATION.txt").write_text(
        "This snapshot is derived from the IMS register and is de-identified.\n\n"
        "Removed entirely (never requested from the database):\n"
        "  names, aliases, national IDs, passport numbers, phone numbers, email\n"
        "  addresses, residential and domicile addresses, dates and places of\n"
        "  birth, parent names, photographs, mugshot hashes, face embeddings,\n"
        "  media URLs, and every free-text field including case summaries,\n"
        "  officer notes, incident descriptions and investigation report bodies.\n\n"
        "Transformed:\n"
        "  Row and subject identifiers are HMAC-SHA256 surrogates under a salt\n"
        "  held only on the extracting host. Coordinates are rounded to 2 decimal\n"
        "  places (~1.1 km), coarser than the district the models actually use.\n\n"
        "Still sensitive:\n"
        "  Subject keys are stable across tables, so this snapshot supports\n"
        "  linkage BETWEEN its own rows. Combined with the live register by\n"
        "  someone holding the salt, subjects are re-identifiable. Treat this\n"
        "  directory as restricted; it is gitignored for that reason.\n",
        encoding="utf-8",
    )

    print(f"\nSnapshot written: {out_dir}")
    print(f"  {manifest['total_rows']} rows across {len(frames)} tables, config {cfg['_config_hash']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
