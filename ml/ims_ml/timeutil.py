"""Timestamp parsing and bucketing. Every module uses these — never `pd.to_datetime` directly.

This module exists because of a specific bug. PostgREST returns timestamps with
fractional seconds only when the value has them:

    2026-06-29T11:47:00+00:00        <- no fraction
    2026-07-06T22:19:19.98+00:00     <- fraction

`pd.to_datetime` infers ONE format from the first element and coerces everything
that disagrees to NaT. With `errors="coerce"` that is silent: 58 of 72
intelligence events became NaT, the extractor reported a four-day corpus, and
every temporal split downstream would have been drawn over the wrong window.

`format="ISO8601"` parses both shapes. `parse_ts` also refuses to lose rows
quietly — anything that genuinely fails to parse is reported, not dropped.
"""

from __future__ import annotations

import warnings

import pandas as pd


def parse_ts(series: pd.Series, *, label: str = "", tolerate: float = 0.0) -> pd.Series:
    """Parse an ISO-8601 series to tz-aware UTC.

    `tolerate` is the fraction of unparseable non-null values allowed before
    this raises. It defaults to zero: in this corpus every timestamp is written
    by the same application and any failure means a format assumption broke.
    """
    s = pd.Series(series)
    parsed = pd.to_datetime(s, errors="coerce", utc=True, format="ISO8601")

    non_null = s.notna() & (s.astype(str).str.strip() != "")
    lost = int((non_null & parsed.isna()).sum())
    if lost:
        rate = lost / max(int(non_null.sum()), 1)
        msg = f"{label or 'timestamps'}: {lost} of {int(non_null.sum())} values failed to parse ({rate:.1%})"
        if rate > tolerate:
            raise ValueError(msg + ". Refusing to continue — silently dropping timestamps corrupts every temporal split.")
        warnings.warn(msg)
    return parsed


def to_bucket(ts: pd.Series, freq: str) -> pd.Series:
    """Floor timestamps to the start of their period, as a tz-naive UTC date.

    Tz-naive because the bucket is a calendar label, not an instant, and keeping
    it tz-aware makes every later merge and comparison a source of subtle
    off-by-one-hour bugs.
    """
    return pd.Series(ts).dt.tz_convert("UTC").dt.tz_localize(None).dt.to_period(freq).dt.start_time


def bucket_range(start, end, freq: str) -> pd.DatetimeIndex:
    """Every bucket from `start` to `end` inclusive, including empty ones.

    Task A models "will there be an incident in district D next week", so weeks
    in which nothing happened are observations, not absences. Building the panel
    off observed buckets alone would silently condition the whole model on
    "given something already happened".
    """
    s = pd.Timestamp(start).to_period(freq).start_time
    e = pd.Timestamp(end).to_period(freq).start_time
    return pd.period_range(s, e, freq=freq).to_timestamp()
