-- ============================================================================
-- Person Profile Migration
--
-- Adds the extended civil profile that the Investigation Report Form already
-- collects but the `suspects` registry has nowhere to store.
--
-- WHY A SEPARATE TABLE RATHER THAN COLUMNS ON `suspects`:
--   `suspects` is the identity spine — every institution's records hang off it
--   and a dozen routes select from it by name. Widening it by 30 columns would
--   put civil-profile data inside every existing suspect query and change the
--   shape of responses across the whole system. A 1:1 side table keeps the
--   registry exactly as it is: nothing that reads `suspects` today sees any
--   difference, and the intelligence layer joins the profile only where it
--   needs it.
--
-- SAFETY: strictly ADDITIVE. Creates one table, its indexes and its policies.
-- No existing table, column, constraint, trigger, policy or row is altered.
--
-- Run in the Supabase SQL editor. Safe to re-run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.person_profiles (
  suspect_id            UUID PRIMARY KEY
                          REFERENCES public.suspects(id) ON DELETE CASCADE,

  -- ── Identity ──────────────────────────────────────────────────────────────
  party_status          TEXT,
  father_name           TEXT,
  mother_name           TEXT,
  spouse_name           TEXT,

  -- ── Birthplace ────────────────────────────────────────────────────────────
  birth_country         TEXT,
  birth_province        TEXT,
  birth_district        TEXT,
  birth_sector          TEXT,
  birth_cell            TEXT,
  birth_village         TEXT,

  -- ── Residence ─────────────────────────────────────────────────────────────
  residence_country     TEXT,
  residence_province    TEXT,
  residence_district    TEXT,
  residence_sector      TEXT,
  residence_cell        TEXT,
  residence_village     TEXT,

  -- ── Domicile ──────────────────────────────────────────────────────────────
  domicile_country      TEXT,
  domicile_province     TEXT,
  domicile_district     TEXT,
  domicile_sector       TEXT,
  domicile_cell         TEXT,
  domicile_village      TEXT,

  -- ── Contact ───────────────────────────────────────────────────────────────
  -- Telephone/email are stored in the clear here exactly as the investigation
  -- report already stores them. The National ID is deliberately NOT duplicated
  -- into this table: `suspects.national_id_hash` remains the only place an NID
  -- is held, and only ever as a SHA-256 digest.
  telephone             TEXT,
  email                 TEXT,
  alternative_contact   TEXT,

  -- ── Personal ──────────────────────────────────────────────────────────────
  marital_status        TEXT,
  profession            TEXT,
  education_level       TEXT,
  number_of_children    TEXT,
  properties            TEXT,
  health_status         TEXT,

  -- ── Provenance (spec §8) ──────────────────────────────────────────────────
  -- Per-field origin: { "father_name": "TEST_DATA", "telephone": "SOURCE" }.
  -- This is what lets the UI mark a value as generated for testing rather than
  -- letting fabricated data masquerade as an institutional record. It is only
  -- ever surfaced to users whose role permits it.
  field_sources         JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Where any SOURCE-marked values were harvested from, e.g. the case
  -- reference of the investigation report that carried them.
  source_references     TEXT[],

  -- 'SOURCE'  — every field came from a real record
  -- 'MIXED'   — some fields real, some generated for testing
  -- 'TEST_DATA' — the whole profile was generated
  data_source           TEXT NOT NULL DEFAULT 'TEST_DATA'
                          CHECK (data_source IN ('SOURCE', 'MIXED', 'TEST_DATA')),

  generated_at          TIMESTAMPTZ,
  generated_by          TEXT,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Lookup paths the intelligence layer uses
CREATE INDEX IF NOT EXISTS idx_person_profiles_telephone
  ON public.person_profiles(telephone) WHERE telephone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_person_profiles_email
  ON public.person_profiles(email) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_person_profiles_residence_district
  ON public.person_profiles(residence_district) WHERE residence_district IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_person_profiles_birth_district
  ON public.person_profiles(birth_district) WHERE birth_district IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_person_profiles_data_source
  ON public.person_profiles(data_source);

CREATE OR REPLACE FUNCTION public.touch_person_profile()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DO $$ BEGIN
  CREATE TRIGGER trg_person_profiles_updated_at
    BEFORE UPDATE ON public.person_profiles
    FOR EACH ROW EXECUTE FUNCTION public.touch_person_profile();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Row level security
--
-- The API reaches Postgres with the service-role key (which bypasses RLS) and
-- enforces access in application code — lib/intel/access.ts gates a profile
-- behind the same clearance and institution checks as the `suspects` row it
-- describes, exactly as every other table in this system works.
--
-- RLS is therefore enabled with NO permissive policy: deny by default. If this
-- table is ever reached with an anon or authenticated key it returns nothing,
-- rather than leaking civil profiles. A permissive policy here would have to
-- re-implement the clearance rules in SQL and would drift from the ones the
-- application actually enforces.
-- ---------------------------------------------------------------------------
-- ENABLE (not FORCE): FORCE would also apply to the table owner, and this
-- migration should not depend on which role ends up owning the table.
ALTER TABLE public.person_profiles ENABLE ROW LEVEL SECURITY;

-- Deliberately no CREATE POLICY. Deny-by-default is the intended posture.
-- If a future feature needs direct client access, add a policy that mirrors
-- the checks in lib/intel/access.ts rather than one that merely proves the
-- referenced suspect exists.

-- ============================================================================
-- Verification — run after applying:
--
--   SELECT COUNT(*) FROM public.person_profiles;           -- expect 0
--   SELECT COUNT(*) FROM public.suspects;                  -- unchanged
--   \d public.suspects                                     -- unchanged
--
-- Then populate:
--   cd web && node scripts/enrich-persons.js
--   cd web && node scripts/audit-persons.js
-- ============================================================================
