-- ============================================================================
-- P13 — provenance for served predictions.
--
-- The AI panel already shows a confidence percentage. Nothing in the schema
-- says what produced it, what it was computed from, or why a district scored
-- the way it did — so the number arrives on an officer's screen with no way to
-- interrogate it. These columns exist so that every prediction can carry, and
-- the UI can display:
--
--     model version · confidence · top contributing factors · data window
--
-- All columns are NULLABLE and every one has a default, so rows written by the
-- existing heuristic path in web/src/app/api/v1/ai-intelligence/analyze
-- continue to insert unchanged. The panels keep working before and after.
--
-- Run against the IMS database. Idempotent.
-- ============================================================================

-- ── ai_predictions ───────────────────────────────────────────────────────────

ALTER TABLE public.ai_predictions
  -- Which artefact produced this row, e.g.
  -- 'task_a-baseline_district_history-20260831_9a00298a46e9'. Distinct from
  -- ai_prediction_runs.model_version, which describes the run: a run may in
  -- future mix a shipped model for some districts with a fallback for others.
  ADD COLUMN IF NOT EXISTS model_version TEXT,

  -- MODEL      a learned model that passed the ship rule in ml/config/default.yaml
  -- BASELINE   an evaluated baseline, shipped because no model beat it
  -- HEURISTIC  the legacy spatial clustering in web/src/lib/crimeAnalysis.ts
  --
  -- An officer is entitled to know which of these they are looking at. The
  -- default is HEURISTIC so existing inserts label themselves honestly.
  ADD COLUMN IF NOT EXISTS prediction_kind TEXT NOT NULL DEFAULT 'HEURISTIC'
    CHECK (prediction_kind IN ('MODEL', 'BASELINE', 'HEURISTIC')),

  -- Ordered, human-readable drivers behind this score. Array of
  --   { "factor": "...", "detail": "...", "direction": "increases"|"decreases" }
  -- Never a raw coefficient dump: the audience is a patrol commander.
  ADD COLUMN IF NOT EXISTS contributing_factors JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- The observation window the score was computed from. Without it a stale
  -- prediction is indistinguishable from a current one — the failure that
  -- produced the "No spatial clusters found" run, where a 14-day decay was
  -- applied to data seven weeks old.
  ADD COLUMN IF NOT EXISTS data_window_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS data_window_end   TIMESTAMPTZ,

  -- Out-of-sample average precision of the scorer behind this row, from the
  -- temporal-split evaluation. NULL means unevaluated, which the UI must say
  -- out loud rather than imply skill by omission.
  ADD COLUMN IF NOT EXISTS evaluated_average_precision NUMERIC(6,4),
  ADD COLUMN IF NOT EXISTS evaluation_report TEXT;

COMMENT ON COLUMN public.ai_predictions.prediction_kind IS
  'MODEL | BASELINE | HEURISTIC — what class of scorer produced this row. See ml/RESULTS.md.';
COMMENT ON COLUMN public.ai_predictions.contributing_factors IS
  'Ordered [{factor, detail, direction}] shown to officers as the reasons behind the score.';
COMMENT ON COLUMN public.ai_predictions.evaluated_average_precision IS
  'Out-of-sample AP from rolling-origin evaluation. NULL = never evaluated.';

-- ── ai_prediction_runs ───────────────────────────────────────────────────────

ALTER TABLE public.ai_prediction_runs
  ADD COLUMN IF NOT EXISTS data_window_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS data_window_end   TIMESTAMPTZ,
  -- The de-identified snapshot the run was computed from, e.g.
  -- '20260831_9a00298a46e9'. Ties a served prediction to a reproducible
  -- training snapshot and the metrics report generated alongside it.
  ADD COLUMN IF NOT EXISTS snapshot_id TEXT,
  ADD COLUMN IF NOT EXISTS prediction_kind TEXT NOT NULL DEFAULT 'HEURISTIC'
    CHECK (prediction_kind IN ('MODEL', 'BASELINE', 'HEURISTIC')),
  -- Headline evaluation numbers, so the panel can state the scorer's measured
  -- accuracy without a second round trip.
  ADD COLUMN IF NOT EXISTS evaluation_summary JSONB;

COMMENT ON COLUMN public.ai_prediction_runs.snapshot_id IS
  'De-identified training snapshot behind this run (ml/data/snapshots/<id>).';

-- ── feedback: close the loop ─────────────────────────────────────────────────
--
-- ai_prediction_feedback records whether a commander thought a prediction was
-- accurate, but nothing records WHEN the window it referred to closed — so the
-- feedback cannot be turned into a supervised label without guessing which
-- prediction period it judged.

ALTER TABLE public.ai_prediction_feedback
  ADD COLUMN IF NOT EXISTS predicted_for_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS predicted_for_end   TIMESTAMPTZ,
  -- Set by the batch job once the window has elapsed and the register can be
  -- consulted: did an incident actually occur in that zone and period? This is
  -- the ground truth the officer's opinion is compared against.
  ADD COLUMN IF NOT EXISTS observed_incident BOOLEAN,
  ADD COLUMN IF NOT EXISTS observed_incident_count INTEGER,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_ai_feedback_unresolved
  ON public.ai_prediction_feedback(predicted_for_end)
  WHERE resolved_at IS NULL;

COMMENT ON COLUMN public.ai_prediction_feedback.observed_incident IS
  'Ground truth from the register after the window closed. Distinct from `accurate`, which is the commander''s judgement.';
