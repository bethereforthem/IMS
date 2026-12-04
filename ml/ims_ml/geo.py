"""Administrative geography: the 30 districts, their centres, and text resolution.

The district is the spatial unit for Task A. Sector was tried first and is the
wrong unit for this corpus: 416 sectors against ~150 events means ~0.36 events
per sector over the whole history, so almost every cell is structurally zero and
a model trained on it learns "predict zero" with excellent accuracy and no value.
"""

from __future__ import annotations

import re
from functools import lru_cache

import pandas as pd

from . import paths

_CENTROIDS = paths.DATA_DIR / "reference" / "rw_district_centroids.csv"


@lru_cache(maxsize=1)
def districts() -> pd.DataFrame:
    """province, district, lat, lng — one row per district, all 30."""
    df = pd.read_csv(_CENTROIDS, comment="#")
    df["district"] = df["district"].str.strip()
    return df


@lru_cache(maxsize=1)
def district_list() -> tuple[str, ...]:
    return tuple(districts()["district"].tolist())


@lru_cache(maxsize=1)
def _lookup() -> dict[str, str]:
    return {d.lower(): d for d in district_list()}


@lru_cache(maxsize=1)
def district_province() -> dict[str, str]:
    return dict(zip(districts()["district"], districts()["province"]))


def centroid(district: str) -> tuple[float, float] | None:
    row = districts()[districts()["district"] == district]
    if row.empty:
        return None
    return float(row.iloc[0]["lat"]), float(row.iloc[0]["lng"])


def resolve_district(text: str | None) -> str | None:
    """Best-effort district from a free-text place string.

    `cases.location_name` is prose written by an officer: "Musanze District
    SACCO offices", "Nyamirambo, Nyarugenge District", "Kigali (online)". This
    resolves the ~80% that name a district outright and returns None for the
    rest, which are then excluded rather than guessed at — a case assigned to
    the wrong district is a false signal in exactly the place the model is
    supposed to be trustworthy.

    Runs BEFORE de-identification. The text itself never reaches a snapshot.
    """
    if not text or not isinstance(text, str):
        return None
    low = text.lower()
    for name_low, name in _lookup().items():
        # Word-boundary match so "Ngoma" does not fire inside another token.
        if re.search(rf"\b{re.escape(name_low)}\b", low):
            return name
    return None


def nearest_district(lat: float | None, lng: float | None, max_km: float = 40.0) -> str | None:
    """District whose centre is closest to a coordinate, within `max_km`.

    Used for `intelligence_events`, which carry coordinates but no
    administrative fields. Centre-distance is a crude assignment — Rwandan
    districts are ~700 km2 and irregular — so the cap rejects a point that is
    not plausibly inside any district rather than snapping it to a far one.
    """
    if lat is None or lng is None or pd.isna(lat) or pd.isna(lng):
        return None
    d = districts()
    dlat = (d["lat"] - float(lat)) * 111.0
    dlng = (d["lng"] - float(lng)) * 111.0 * 0.9994  # cos(~2 deg S) ~ 0.9994
    dist = (dlat ** 2 + dlng ** 2) ** 0.5
    i = dist.idxmin()
    return str(d.loc[i, "district"]) if dist[i] <= max_km else None
