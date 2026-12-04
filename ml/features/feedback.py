"""Turn resolved commander feedback into supervised labels.

The register currently holds zero feedback rows, so everything here returns an
empty frame with a diagnostic explaining why. That is the honest state, and it
is worth being blunt about what it means: the system has been making predictions
with no mechanism that could ever tell it whether they were right.

Two distinct signals, deliberately kept separate:

  `observed_incident`  — ground truth from the register (ml/serving/resolve_feedback.py).
                         This is the only supervised label.
  `accurate`           — the commander's judgement. NOT a label. It measures
                         whether officers find predictions credible, which is a
                         real and important quantity, but treating it as truth
                         would train the system to predict what officers already
                         believe.

That second point is the trap this module exists to avoid. A model fitted to
`accurate` learns to agree with its users, and its apparent accuracy rises as it
becomes less informative.
"""

from __future__ import annotations

import pandas as pd


def build(snap) -> tuple[pd.DataFrame, dict]:
    fb = snap.table("ai_prediction_feedback")
    diag: dict = {
        "rows": int(len(fb)),
        "label_column": "observed_incident",
        "why_not_accurate": (
            "`accurate` is the commander's opinion. Training on it would fit the model to "
            "officer expectations rather than to outcomes."
        ),
    }

    if fb.empty:
        diag["error"] = (
            "no commander feedback recorded. POST /api/v1/ai-intelligence/feedback now stores "
            "the window each judgement refers to, and ml/serving/resolve_feedback.py fills in "
            "what actually happened once that window closes — so labels accrue from here on."
        )
        return pd.DataFrame(), diag

    if "observed_incident" not in fb.columns:
        diag["error"] = (
            "feedback rows exist but carry no resolved ground truth. Apply "
            "database/migrations/20260831_ml_prediction_provenance.sql and run "
            "ml/serving/resolve_feedback.py."
        )
        return pd.DataFrame(), diag

    resolved = fb[fb["observed_incident"].notna()].copy()
    diag["resolved"] = int(len(resolved))
    diag["unresolved"] = int(len(fb) - len(resolved))

    if resolved.empty:
        diag["error"] = "feedback exists but no window has closed yet; nothing to label."
        return pd.DataFrame(), diag

    resolved["label"] = resolved["observed_incident"].astype(int)
    diag["positives"] = int(resolved["label"].sum())
    diag["base_rate"] = float(resolved["label"].mean())

    if "accurate" in resolved.columns:
        agree = (resolved["accurate"].astype(bool) == resolved["observed_incident"].astype(bool))
        diag["officer_register_agreement"] = float(agree.mean())
        diag["agreement_note"] = (
            "Share of judgements where the commander's assessment matched the register. "
            "Low agreement is a finding about one of the two, not automatically about the model."
        )

    return resolved.reset_index(drop=True), diag
