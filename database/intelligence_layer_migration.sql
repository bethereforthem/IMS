-- ============================================================================
-- Intelligence Layer Migration
--
-- Adds the cross-institution intelligence search / graph / mapping capability.
--
-- SAFETY: this migration is strictly ADDITIVE. It creates two new tables, a set
-- of indexes, and nothing else. It does not alter, drop or rewrite any existing
-- table, column, constraint, trigger, policy or row. The intelligence layer
-- reads the operational tables and never writes to them (spec §21), so no
-- existing module changes behaviour as a result of running this.
--
-- Run in the Supabase SQL editor. Safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Extensions
--
-- pg_trgm powers fuzzy / partial name matching. Without it the ILIKE '%term%'
-- lookups behind the search box are sequential scans; with it they use a GIN
-- index. Supabase ships the extension, it just is not enabled by default.
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------------
-- 1. Generated intelligence reports (spec §15)
--
-- The report is a snapshot: it stores the graph, map view, timeline and the
-- investigator's own assessment as they stood when the report was signed, so a
-- report stays reproducible even after the underlying records change. It
-- references source records but never modifies them.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.intel_reports (
  id                 UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
  report_number      VARCHAR(40)   UNIQUE NOT NULL,

  -- What was investigated
  subject_node_id    TEXT          NOT NULL,           -- e.g. 'person:<uuid>'
  subject_type       TEXT          NOT NULL,
  subject_label      TEXT          NOT NULL,

  -- Who produced it
  investigator_id    UUID          REFERENCES public.users(id),
  investigator_name  TEXT,
  investigator_badge TEXT,
  investigator_rank  TEXT,
  investigator_phone TEXT,
  institution        institution_type,

  classification     clearance_level NOT NULL DEFAULT 'CONFIDENTIAL',
  case_reference     TEXT,

  -- Frozen analysis payload: { graph, geo, timeline, correlations, subject,
  -- filters, assessment, conclusion, recommendations, signature }
  payload            JSONB         NOT NULL DEFAULT '{}',

  -- Free-text sections the investigator authors (also mirrored into payload
  -- so a single JSON read renders the whole report)
  assessment         TEXT,
  conclusion         TEXT,
  recommendations    TEXT,

  status             TEXT          NOT NULL DEFAULT 'DRAFT'
                       CHECK (status IN ('DRAFT', 'FINAL')),
  finalised_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_intel_reports_investigator
  ON public.intel_reports(investigator_id);
CREATE INDEX IF NOT EXISTS idx_intel_reports_subject
  ON public.intel_reports(subject_node_id);
CREATE INDEX IF NOT EXISTS idx_intel_reports_institution
  ON public.intel_reports(institution);
CREATE INDEX IF NOT EXISTS idx_intel_reports_created
  ON public.intel_reports(created_at DESC);

CREATE OR REPLACE FUNCTION public.touch_intel_report()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DO $$ BEGIN
  CREATE TRIGGER trg_intel_reports_updated_at
    BEFORE UPDATE ON public.intel_reports
    FOR EACH ROW EXECUTE FUNCTION public.touch_intel_report();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Report numbering: IMS-INT-{YEAR}-{NNNNN}
CREATE SEQUENCE IF NOT EXISTS public.intel_report_seq START 1;

CREATE OR REPLACE FUNCTION public.generate_intel_report_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.report_number IS NULL OR NEW.report_number = '' THEN
    NEW.report_number := 'IMS-INT-' || TO_CHAR(NOW(), 'YYYY')
                         || '-' || LPAD(NEXTVAL('public.intel_report_seq')::TEXT, 5, '0');
  END IF;
  RETURN NEW;
END;
$$;

DO $$ BEGIN
  CREATE TRIGGER trg_intel_reports_number
    BEFORE INSERT ON public.intel_reports
    FOR EACH ROW EXECUTE FUNCTION public.generate_intel_report_number();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 2. Intelligence activity log (spec §12)
--
-- audit_log already records reads of individual records. This table records the
-- *investigative* activity that sits above them — what was searched for, which
-- graph was opened, how far it was expanded, which report was generated. That
-- is a different question from "who read row X", and answering it from
-- audit_log alone is not possible.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.intel_activity_log (
  id                BIGSERIAL     PRIMARY KEY,
  activity          TEXT          NOT NULL,     -- SEARCH | GRAPH | ENTITY | MAP | EXPORT | REPORT
  actor_id          UUID,
  actor_badge       TEXT,
  actor_name        TEXT,
  actor_role        TEXT,
  actor_institution TEXT,

  query             TEXT,                       -- raw search term, when applicable
  query_kinds       TEXT[],                     -- how the term was interpreted
  subject_node_id   TEXT,
  filters           JSONB,
  result_count      INTEGER,
  restricted_count  INTEGER,                    -- records withheld from this caller
  depth             INTEGER,

  ip_address        TEXT,
  device_info       TEXT,
  gps_lat           DOUBLE PRECISION,
  gps_lng           DOUBLE PRECISION,
  session_id        UUID,
  event_timestamp   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_intel_activity_actor
  ON public.intel_activity_log(actor_id, event_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_intel_activity_time
  ON public.intel_activity_log(event_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_intel_activity_subject
  ON public.intel_activity_log(subject_node_id);
CREATE INDEX IF NOT EXISTS idx_intel_activity_type
  ON public.intel_activity_log(activity);

-- ---------------------------------------------------------------------------
-- 3. Search indexes on the EXISTING operational tables
--
-- Indexes only — no column or constraint on these tables is touched. Each one
-- backs a lookup the intelligence search performs on every query.
-- ---------------------------------------------------------------------------

-- Partial / fuzzy name search over the suspect registry
CREATE INDEX IF NOT EXISTS idx_suspects_full_name_trgm
  ON public.suspects USING GIN (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_suspects_ims_ref_trgm
  ON public.suspects USING GIN (ims_reference gin_trgm_ops);

-- National ID lookups (already non-unique; this makes the equality scan an
-- index probe instead of a table scan)
CREATE INDEX IF NOT EXISTS idx_suspects_nid_hash
  ON public.suspects(national_id_hash)
  WHERE national_id_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_suspects_passport
  ON public.suspects(passport_number)
  WHERE passport_number IS NOT NULL;

-- Case search: reference, title, location, crime type, date
CREATE INDEX IF NOT EXISTS idx_cases_reference_trgm
  ON public.cases USING GIN (case_reference gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_cases_title_trgm
  ON public.cases USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_cases_location_trgm
  ON public.cases USING GIN (location_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_cases_incident_date
  ON public.cases(incident_date DESC);
CREATE INDEX IF NOT EXISTS idx_cases_category
  ON public.cases(category);
CREATE INDEX IF NOT EXISTS idx_cases_lead_institution
  ON public.cases(lead_institution);

-- Relationship traversal: both directions of the case↔suspect join
CREATE INDEX IF NOT EXISTS idx_case_suspects_suspect
  ON public.case_suspects(suspect_id);
CREATE INDEX IF NOT EXISTS idx_case_suspects_case
  ON public.case_suspects(case_id);

-- Warrants / custody / events, all queried by suspect during expansion
CREATE INDEX IF NOT EXISTS idx_warrants_suspect
  ON public.warrants(suspect_id);
CREATE INDEX IF NOT EXISTS idx_corrections_suspect
  ON public.corrections_records(suspect_id);
CREATE INDEX IF NOT EXISTS idx_corrections_case
  ON public.corrections_records(case_id)
  WHERE case_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_corrections_facility_trgm
  ON public.corrections_records USING GIN (facility_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_intel_events_suspect
  ON public.intelligence_events(suspect_id)
  WHERE suspect_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_intel_events_timestamp
  ON public.intelligence_events(event_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_location_records_suspect
  ON public.location_records(suspect_id);

-- Investigation report JSON: GIN makes containment queries on report_data
-- usable if the layer ever pushes identifier matching down into Postgres.
CREATE INDEX IF NOT EXISTS idx_investigation_reports_data
  ON public.investigation_reports USING GIN (report_data jsonb_path_ops);

-- ---------------------------------------------------------------------------
-- 4. Row level security
--
-- The API reaches Postgres through the service-role key and enforces access in
-- application code (access.ts), exactly as every other route in this system
-- does. RLS is enabled here anyway so that if these tables are ever exposed to
-- an anon/authenticated client, the default is deny rather than open.
-- ---------------------------------------------------------------------------
ALTER TABLE public.intel_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intel_activity_log ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "intel_reports_own_or_institution"
    ON public.intel_reports FOR SELECT
    USING (
      investigator_id = auth.uid()
      OR institution = (SELECT institution FROM public.users WHERE id = auth.uid())
      OR (SELECT institution FROM public.users WHERE id = auth.uid()) = 'NISS'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "intel_activity_log_auditors"
    ON public.intel_activity_log FOR SELECT
    USING (
      actor_id = auth.uid()
      OR (SELECT role FROM public.users WHERE id = auth.uid())
         IN ('NISS_DIRECTOR', 'NISS_OFFICER', 'SIEM_ANALYST', 'SYSTEM_ADMIN')
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================================
-- Verification — run these after applying:
--
--   SELECT COUNT(*) FROM public.intel_reports;         -- expect 0
--   SELECT COUNT(*) FROM public.intel_activity_log;    -- expect 0
--   SELECT indexname FROM pg_indexes
--    WHERE schemaname = 'public' AND indexname LIKE 'idx_%trgm';
-- ============================================================================
