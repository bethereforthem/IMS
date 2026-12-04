"""Load a de-identified snapshot directory into typed frames."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from ims_ml import paths, timeutil


class SnapshotNotFound(FileNotFoundError):
    pass


def latest_snapshot() -> Path:
    if not paths.SNAPSHOT_DIR.exists():
        raise SnapshotNotFound(
            f"No snapshots under {paths.SNAPSHOT_DIR}. Run: python ml/data/extract.py"
        )
    dirs = sorted((d for d in paths.SNAPSHOT_DIR.iterdir() if (d / "manifest.json").exists()))
    if not dirs:
        raise SnapshotNotFound(
            f"No snapshot with a manifest under {paths.SNAPSHOT_DIR}. Run: python ml/data/extract.py"
        )
    return dirs[-1]


def resolve(snapshot: str | Path | None) -> Path:
    if snapshot is None:
        return latest_snapshot()
    p = Path(snapshot)
    return p if p.is_absolute() or p.exists() else paths.SNAPSHOT_DIR / str(snapshot)


class Snapshot:
    """Frames plus the manifest, so every result can name its inputs."""

    def __init__(self, path: Path):
        self.path = path
        self.manifest = json.loads((path / "manifest.json").read_text(encoding="utf-8"))
        self._cache: dict[str, pd.DataFrame] = {}

    @property
    def name(self) -> str:
        return str(self.manifest["snapshot"])

    def table(self, name: str) -> pd.DataFrame:
        if name in self._cache:
            return self._cache[name]
        fp = self.path / f"{name}.csv"
        if not fp.exists():
            raise SnapshotNotFound(f"{name}.csv missing from snapshot {self.name}")
        df = pd.read_csv(fp)
        tcol = self.manifest["tables"].get(name, {}).get("time_column")
        for col in df.columns:
            # Parse every timestamp-shaped column, not only the declared one —
            # cases needs both incident_date and created_at.
            if col == tcol or col.endswith(("_at", "_date", "_timestamp")):
                df[col] = timeutil.parse_ts(df[col], label=f"{name}.{col}")
        self._cache[name] = df
        return df

    def provenance(self) -> dict:
        return {
            "snapshot": self.name,
            "created_at": self.manifest["created_at"],
            "config_hash": self.manifest["config_hash"],
            "total_rows": self.manifest["total_rows"],
            "row_counts": {t: m["rows"] for t, m in self.manifest["tables"].items()},
        }


def load(snapshot: str | Path | None = None) -> Snapshot:
    return Snapshot(resolve(snapshot))
