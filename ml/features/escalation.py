"""Task C: escalation risk for a community-reported subject.

A community report is filed by a village leader about a named person. Escalation
is the moment that report stops being a note and starts having consequences for
that person — a case opened, a status advanced, a formal escalation recorded.

This module's main job in the current corpus is to establish, checkably, that
the task has NO LABEL. It tries every definition of escalation the schema
supports and reports the positive count for each, so a no-ship verdict names all
of them rather than a single field someone can dismiss as the wrong choice.

That is the whole finding, and it is worth stating plainly: this is the task
with the highest stakes for an individual — being flagged as likely to escalate
puts a named person under suspicion at a checkpoint — and it is the task with
the least evidence. It stays unbuilt until the register records outcomes.
"""

from __future__ import annotations

import pandas as pd

FEATURE_COLUMNS = [
    "type_is_violent", "type_is_property", "type_is_drugs",
    "reporter_district_report_count", "subject_prior_reports",
    "subject_has_case", "subject_threat_level",
]

VIOLENT_TYPES = {"ASSAULT", "DOMESTIC_VIOLENCE", "THREATS"}
PROPERTY_TYPES = {"THEFT", "PROPERTY_DAMAGE"}
DRUG_TYPES = {"DRUG_DEALING"}


def candidate_labels(ctr: pd.DataFrame) -> dict[str, dict]:
    """Every escalation definition the schema supports, with its positive count."""
    out: dict[str, dict] = {}

    esc = ctr["escalated"].astype(str).str.lower().isin(["true", "1"])
    out["escalated_flag"] = {
        "definition": "community_threat_records.escalated is true",
        "positives": int(esc.sum()),
        "n": int(len(ctr)),
    }

    opened = ctr["case_key"].notna()
    out["case_opened"] = {
        "definition": "the report was linked to a formal case (case_id set)",
        "positives": int(opened.sum()),
        "n": int(len(ctr)),
    }

    advanced = ctr["status"].notna() & (ctr["status"].astype(str) != "REPORTED")
    out["status_advanced"] = {
        "definition": "status moved beyond REPORTED (UNDER_REVIEW, ESCALATED, ...)",
        "positives": int(advanced.sum()),
        "n": int(len(ctr)),
        "observed_statuses": ctr["status"].value_counts(dropna=False).to_dict(),
    }

    reasons = ctr["escalation_reasons"].fillna("").astype(str).str.len() > 0
    out["escalation_reason_recorded"] = {
        "definition": "at least one escalation_reasons entry",
        "positives": int(reasons.sum()),
        "n": int(len(ctr)),
    }

    return out


def build(snap, cfg) -> tuple[pd.DataFrame, dict]:
    """Return (rows, diagnostics). `rows` is empty when no label has positives."""
    ctr = snap.table("community_threat_records")
    diag: dict = {
        "reports": int(len(ctr)),
        "candidate_labels": candidate_labels(ctr),
        "min_positives_required": int(cfg["task_c_escalation"]["min_positives"]),
    }

    usable = {k: v for k, v in diag["candidate_labels"].items()
              if v["positives"] >= diag["min_positives_required"]}
    diag["usable_labels"] = list(usable)

    if not usable:
        best = max(diag["candidate_labels"].values(), key=lambda v: v["positives"])
        diag["error"] = (
            f"no escalation label has positives: the best of "
            f"{len(diag['candidate_labels'])} candidate definitions yields "
            f"{best['positives']} positives across {best['n']} community reports "
            f"(need >= {diag['min_positives_required']}). The register does not yet "
            f"record what happened after a report was filed."
        )
        return pd.DataFrame(), diag

    label_name = next(iter(usable))
    diag["label_used"] = label_name

    df = pd.DataFrame({
        "report_key": ctr["community_report_key"],
        "subject_key": ctr["subject_key"],
        "district": ctr["district"],
        "reported_at": ctr["reported_at"],
        "type_is_violent": ctr["insecurity_type"].isin(VIOLENT_TYPES).astype(int),
        "type_is_property": ctr["insecurity_type"].isin(PROPERTY_TYPES).astype(int),
        "type_is_drugs": ctr["insecurity_type"].isin(DRUG_TYPES).astype(int),
    })
    df["reporter_district_report_count"] = df.groupby("district")["report_key"].transform("count")
    df["subject_prior_reports"] = df.groupby("subject_key").cumcount()

    links = snap.table("case_suspects")
    df["subject_has_case"] = df["subject_key"].isin(set(links["subject_key"].dropna())).astype(int)
    suspects = snap.table("suspects")[["subject_key", "threat_level"]]
    df = df.merge(suspects, on="subject_key", how="left")
    df["subject_threat_level"] = pd.to_numeric(df["threat_level"], errors="coerce").fillna(0)

    if label_name == "escalated_flag":
        df["label"] = ctr["escalated"].astype(str).str.lower().isin(["true", "1"]).astype(int).to_numpy()
    elif label_name == "case_opened":
        df["label"] = ctr["case_key"].notna().astype(int).to_numpy()
    elif label_name == "status_advanced":
        df["label"] = (ctr["status"].astype(str) != "REPORTED").astype(int).to_numpy()
    else:
        df["label"] = (ctr["escalation_reasons"].fillna("").astype(str).str.len() > 0).astype(int).to_numpy()

    return df.sort_values("reported_at").reset_index(drop=True), diag
