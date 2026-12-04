"""Calendar covariates, and an honest account of which of them are estimable.

`calendar_features` emits the full set. `estimable_features` reports which ones
this corpus can actually support, and training uses only those. The distinction
matters: a rainy-season indicator computed over a corpus that contains no rainy
season is a constant column, and a constant column that a model happens to weight
looks like a seasonal finding in the output.
"""

from __future__ import annotations

import pandas as pd

# Rwanda's two rainy seasons, matching web/src/lib/crimeAnalysis.ts.
RAINY_MONTHS = {3, 4, 5, 10, 11, 12}


def calendar_features(buckets: pd.Series) -> pd.DataFrame:
    b = pd.to_datetime(pd.Series(buckets))
    return pd.DataFrame({
        "cal_month": b.dt.month,
        "cal_iso_week": b.dt.isocalendar().week.astype(int),
        "cal_week_index": (b - b.min()).dt.days // 7,
        "cal_is_rainy_season": b.dt.month.isin(RAINY_MONTHS).astype(int),
        # [E3] in ml/data/DATA_SOURCES.md. Umuganda is the last Saturday of each
        # month; at weekly granularity that is "the week containing it".
        "cal_has_umuganda": b.map(_week_contains_last_saturday).astype(int),
    })


def _week_contains_last_saturday(week_start: pd.Timestamp) -> bool:
    week_start = pd.Timestamp(week_start)
    for offset in range(7):
        d = week_start + pd.Timedelta(days=offset)
        if d.weekday() == 5 and (d + pd.Timedelta(days=7)).month != d.month:
            return True
    return False


# Columns encoding an annual cycle. Estimating one requires observing at least
# one full cycle; anything less fits a trend and calls it a season.
SEASONAL_COLUMNS = {"cal_month", "cal_is_rainy_season", "cal_iso_week"}


def estimable_features(
    df: pd.DataFrame,
    columns: list[str],
    *,
    bucket_col: str = "bucket",
    min_distinct: int = 2,
    min_buckets_per_level: int = 5,
    require_full_year_for_seasonal: bool = True,
) -> tuple[list[str], dict[str, str]]:
    """Split calendar columns into (usable, {dropped: why}).

    Support is counted in distinct TIME BUCKETS, not rows. A district-week panel
    repeats every calendar value 30 times — once per district — so a row count
    makes four observed Umuganda weekends look like 120 observations. They are
    four, and the estimator should be told so.

    Three ways a column fails:

    - **Constant.** No variation to learn from.
    - **Too few buckets per level.** Below `min_buckets_per_level` any fitted
      coefficient is noise.
    - **A time index in disguise.** `cal_iso_week` takes a distinct value in
      every single week, so it identifies the fold rather than describing it.
      Under rolling-origin evaluation its test value has never been seen in
      training, and a linear model will happily extrapolate a trend off the end
      of the data.

    Seasonal columns fail additionally when the corpus spans less than a year.
    On this corpus every calendar feature is rejected, which is the correct
    result for 17 weeks of observation and is reported rather than hidden.
    """
    keep: list[str] = []
    dropped: dict[str, str] = {}

    span_days = 0
    if bucket_col in df.columns and not df[bucket_col].dropna().empty:
        b = pd.to_datetime(df[bucket_col])
        span_days = int((b.max() - b.min()).days)

    for col in columns:
        if col not in df.columns:
            dropped[col] = "absent from the panel"
            continue

        if require_full_year_for_seasonal and col in SEASONAL_COLUMNS and span_days < 365:
            dropped[col] = (
                f"seasonal, but the corpus spans {span_days} days — less than one annual "
                f"cycle, so any coefficient measures trend, not season"
            )
            continue

        buckets_per_level = df.groupby(col)[bucket_col].nunique() if bucket_col in df.columns else df[col].value_counts()
        if len(buckets_per_level) < min_distinct:
            only = buckets_per_level.index[0] if len(buckets_per_level) else "n/a"
            dropped[col] = f"constant over the corpus (always {only}) — no variation to learn from"
        elif int(buckets_per_level.min()) < min_buckets_per_level:
            dropped[col] = (
                f"rarest level is observed in only {int(buckets_per_level.min())} distinct "
                f"time bucket(s) across {len(buckets_per_level)} levels — below the "
                f"{min_buckets_per_level} needed to estimate an effect"
            )
        else:
            keep.append(col)

    return keep, dropped
