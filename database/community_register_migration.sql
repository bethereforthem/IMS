-- ============================================================================
-- IMS v3.0 — Community Threat Register Migration (P07)
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- PURPOSE
--   Mandate clause 2f. The village leader is the earliest prevention sensor in
--   the country: they see the threat before it is a case. Their reports already
--   reach the system, but they land in `intelligence_events.notes` as a JSON
--   blob. A blob cannot be filtered, counted, reported on, escalated or fed to a
--   model — so the one channel that sees a problem first is the only channel
--   whose records are not first-class.
--
--   This migration gives the COMMUNITY_THREAT record type declared in
--   national_register_migration.sql (P01) a table of its own, on the same shape
--   as service_desertions / transit_records / convocation_records.
--
-- ADDITIVE ONLY
--   One enum, one table, its indexes, one trigger, one RLS policy, and five
--   nullable columns on `users`. Alters no existing column, drops nothing, and
--   every statement is guarded — safely re-runnable.
--
-- APPLY BY HAND
--   Paste this file into the Supabase SQL Editor and run it top-to-bottom.
--   Writing this file does NOT apply it. Then backfill and verify:
--     node web/scripts/backfill-community-reports.js --apply
--     node web/scripts/verify-community-register.js --live
--
-- IDENTITY MODEL
--   Unchanged from P01. `suspects` is the identity spine and this table
--   references it. The extended civil profile is written to `person_profiles`
--   by PersonResolutionService; the `person_profile` JSONB column here is the
--   report AS SUBMITTED, kept for provenance and for the legacy read path, not
--   a second copy of the person's identity. No National ID is stored in any
--   form — `masked_national_id` holds the ••••1234 display value only.
-- ============================================================================


-- ============================================================================
-- SECTION 1: ENUM
-- ============================================================================

-- Community report lifecycle.
--   REPORTED           — filed by the village leader, not yet triaged
--   UNDER_REVIEW       — an RNP/RIB officer has picked it up
--   ACTIONED           — acted on; the outcome lives in review_notes or a case
--   DISMISSED          — reviewed and judged not to describe a threat
--   ESCALATED_TO_CASE  — a case now carries it; case_id is set
--
-- DISMISSED is deliberately not a delete. A report that turns out to be a
-- neighbour dispute is itself intelligence about the reporter, and erasing it
-- would let the same unfounded report be filed indefinitely.
DO $$ BEGIN
  CREATE TYPE public.community_threat_status AS ENUM (
    'REPORTED', 'UNDER_REVIEW', 'ACTIONED', 'DISMISSED', 'ESCALATED_TO_CASE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 2: TABLE — community_threat_records
--
-- One row per community insecurity report. The report is ABOUT a person
-- (suspect_id, always resolved through PersonResolutionService) and is FILED BY
-- a village leader (reporter_id).
--
-- `intelligence_event_id` is the link back to the event that used to be the
-- whole record. It stays populated for new reports too: the event is what the
-- intel graph, the alert feed and the 360° profile traverse, and duplicating
-- that plumbing would be a second source of truth for "what happened".
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.community_threat_records (
  id                      UUID             PRIMARY KEY DEFAULT uuid_generate_v4(),

  -- The person reported. Never nullable: an unresolvable submission is refused
  -- at intake rather than stored as a report about nobody.
  suspect_id              UUID             NOT NULL REFERENCES public.suspects(id),

  -- The event carrying this report. Nullable only so a future channel can file
  -- a structured report without one; every row the backfill writes has it.
  intelligence_event_id   UUID             REFERENCES public.intelligence_events(id),

  reporter_id             UUID             REFERENCES public.users(id),

  -- Who filed it. VILLAGE_LEADER for the community channel; the column exists
  -- because P09's universal filter needs the same key on every register table.
  institution             institution_type NOT NULL DEFAULT 'VILLAGE_LEADER',

  -- What was reported. Free-text vocabulary agreed with the intake form
  -- (THEFT, DRUG_DEALING, GBV, SUSPICIOUS_MOVEMENT, ...) rather than an enum:
  -- adding a category must not require a migration in the field.
  insecurity_type         VARCHAR(100)     NOT NULL,
  description             TEXT             NOT NULL,

  -- The name as the reporter gave it, which is not always the registry name.
  person_name             VARCHAR(255),
  -- ••••1234. The convention the village form has always displayed; the
  -- plaintext is hashed into suspects.national_id_hash and discarded.
  masked_national_id      VARCHAR(32),

  -- The 20-field civil profile AS SUBMITTED. Provenance, not identity: the
  -- authoritative copy is person_profiles.
  person_profile          JSONB            NOT NULL DEFAULT '{}'::jsonb,
  file_urls               JSONB            NOT NULL DEFAULT '[]'::jsonb,

  -- Where the incident was reported. Indexed because "what is happening in my
  -- district" is the query P09 and P12 exist to answer, and because the
  -- own-area register view scopes on village.
  province                TEXT,
  district                TEXT,
  sector                  TEXT,
  cell                    TEXT,
  village                 TEXT,
  location_lat            DECIMAL(10,7),
  location_lng            DECIMAL(10,7),
  location_description    TEXT,

  -- How the register decided who this is. Kept per report, not per person: the
  -- same person may be matched by NID in one report and by name in the next,
  -- and which one it was is what an analyst needs to judge the link.
  matched_existing_record BOOLEAN          NOT NULL DEFAULT FALSE,
  resolution_method       VARCHAR(30),
  identity_fields_filled  JSONB            NOT NULL DEFAULT '[]'::jsonb,
  profile_fields_written  JSONB            NOT NULL DEFAULT '[]'::jsonb,

  -- Escalation (mandate 2f). Set when the reported person already carries a
  -- warrant, an open desertion, a non-compliant convocation or a live transit
  -- flag — the reasons are stored so the alert can be explained after the fact.
  escalated               BOOLEAN          NOT NULL DEFAULT FALSE,
  escalation_reasons      JSONB            NOT NULL DEFAULT '[]'::jsonb,
  escalated_at            TIMESTAMPTZ,

  status                  community_threat_status NOT NULL DEFAULT 'REPORTED',
  reviewed_by             UUID             REFERENCES public.users(id),
  reviewed_at             TIMESTAMPTZ,
  review_notes            TEXT,
  case_id                 UUID             REFERENCES public.cases(id),

  -- UNCLASSIFIED by default and by design: a community report must be visible
  -- to the RNP and RIB officers who act on it. Raising it is a deliberate act,
  -- not a default.
  clearance_level         clearance_level  NOT NULL DEFAULT 'UNCLASSIFIED',

  -- P13 feature extraction reads this column to label the signal's provenance.
  -- A model trained on community reports and institutional records mixed
  -- together cannot be told which of the two it learned from.
  signal_source           VARCHAR(40)      NOT NULL DEFAULT 'COMMUNITY_REPORT',

  reported_at             TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  created_at              TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_threat_suspect
  ON public.community_threat_records(suspect_id);
CREATE INDEX IF NOT EXISTS idx_community_threat_reporter
  ON public.community_threat_records(reporter_id);
CREATE INDEX IF NOT EXISTS idx_community_threat_institution
  ON public.community_threat_records(institution);
CREATE INDEX IF NOT EXISTS idx_community_threat_status
  ON public.community_threat_records(status);
CREATE INDEX IF NOT EXISTS idx_community_threat_clearance
  ON public.community_threat_records(clearance_level);
CREATE INDEX IF NOT EXISTS idx_community_threat_created
  ON public.community_threat_records(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_threat_reported
  ON public.community_threat_records(reported_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_threat_district
  ON public.community_threat_records(district) WHERE district IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_community_threat_village
  ON public.community_threat_records(village) WHERE village IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_community_threat_type
  ON public.community_threat_records(insecurity_type);

-- Partial index: "what has been escalated and not yet triaged" is the query the
-- RNP and RIB dashboards open on, and it is a small slice of the table.
CREATE INDEX IF NOT EXISTS idx_community_threat_open_escalated
  ON public.community_threat_records(reported_at DESC)
  WHERE escalated = TRUE AND status = 'REPORTED';

-- The backfill's idempotency guard, and the invariant that one event cannot
-- produce two structured records. Enforced by the database rather than by the
-- script, so a second run — or a concurrent dual-write during the transition —
-- cannot double-count the register.
CREATE UNIQUE INDEX IF NOT EXISTS idx_community_threat_one_per_event
  ON public.community_threat_records(intelligence_event_id)
  WHERE intelligence_event_id IS NOT NULL;


-- ============================================================================
-- SECTION 3: users — area of responsibility
--
-- A village leader's "my village" register view needs to know which village is
-- theirs, and the users table has never recorded it: institution and role say
-- what someone is, never where. Five nullable columns, all additive.
--
-- NULL means unassigned. The service treats an unassigned leader as having the
-- area they have actually filed reports in, and NEVER as having none — falling
-- back to "no filter" would show one leader the whole country.
-- ============================================================================

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS area_province TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS area_district TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS area_sector   TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS area_cell     TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS area_village  TEXT;

CREATE INDEX IF NOT EXISTS idx_users_area_village
  ON public.users(area_village) WHERE area_village IS NOT NULL;


-- ============================================================================
-- SECTION 4: TRIGGER
-- Reuses public.update_updated_at() from supabase_migration.sql SECTION 4a.
-- ============================================================================

DO $$ BEGIN
  CREATE TRIGGER trg_community_threat_updated_at
    BEFORE UPDATE ON public.community_threat_records
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 5: ROW LEVEL SECURITY
-- Same posture as every other table: deny anon outright. Application access is
-- through the Java backend on the service_role key, which bypasses RLS. This is
-- defence in depth against a leaked anon key, not the primary access control.
-- ============================================================================

ALTER TABLE public.community_threat_records ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "deny_anon_community_threats"
    ON public.community_threat_records FOR ALL TO anon USING (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 6: VERIFICATION
--
-- Run these after applying. Each should return the expected result.
--
--   -- the table
--   SELECT count(*) FROM information_schema.tables
--    WHERE table_schema = 'public' AND table_name = 'community_threat_records';
--
--   -- the enum, 5 values
--   SELECT typname, count(*) AS values
--     FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
--    WHERE typname = 'community_threat_status' GROUP BY typname;
--
--   -- the five area columns
--   SELECT column_name FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'users'
--      AND column_name LIKE 'area\_%' ORDER BY column_name;
--
--   -- migration coverage: these two numbers must match once the backfill has
--   -- run. The left side is the legacy JSON corpus, the right the structured
--   -- register.
--   SELECT
--     (SELECT count(*) FROM public.intelligence_events
--       WHERE source_tag = 'OFFICER_REPORT' AND suspect_id IS NOT NULL
--         AND notes LIKE '%person_profile%')            AS legacy_reports,
--     (SELECT count(*) FROM public.community_threat_records) AS structured;
--
-- Or simply:  node web/scripts/verify-community-register.js --live
-- ============================================================================
