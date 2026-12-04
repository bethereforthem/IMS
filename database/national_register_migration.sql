-- ============================================================================
-- IMS v3.0 — National Register Migration (P01)
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- PURPOSE
--   The register models suspects, cases, warrants, custody and intelligence
--   events. It has no concept of:
--     * an officer who deserted from service   (mandate 2a-2e)
--     * a person in transit across the country (mandate 2a)
--     * a person summoned who refused to appear(mandate 2c)
--     * a stored photograph or scanned document(identity-verification clause)
--   Those four gaps are why institutions still keep records outside the system.
--   This migration adds them as first-class, centrally-held record types.
--
-- ADDITIVE ONLY
--   Creates enums, tables, indexes, triggers, RLS policies and one storage
--   bucket. Alters nothing that already exists. Drops nothing. Every statement
--   is guarded, so the script is safely re-runnable.
--
-- APPLY BY HAND
--   Paste this file into the Supabase SQL Editor and run it top-to-bottom.
--   Writing this file does NOT apply it. Verify afterwards with:
--     node web/scripts/verify-register-schema.js --live
--
-- IDENTITY MODEL
--   These tables do NOT duplicate identity. `suspects` remains the identity
--   spine; every record here references suspects(id). Extended civil profile
--   lives in person_profiles (person_profile_migration.sql). National IDs are
--   never stored here in any form — suspects.national_id_hash is the only NID
--   store and it is hash-only.
-- ============================================================================


-- ============================================================================
-- SECTION 1: ENUMS
-- DO/EXCEPTION pattern, matching supabase_migration.sql, so re-runs are safe.
-- These are all new types, so no ALTER TYPE ... ADD VALUE and therefore no
-- COMMIT is required before first use.
-- ============================================================================

-- The discriminator that lets a single query span every kind of adverse record
-- the register holds. Used by the P10 clearance check and P12 reporting to name
-- what a hit actually is, without each caller hardcoding a table list.
DO $$ BEGIN
  CREATE TYPE public.register_record_type AS ENUM (
    'DESERTION',
    'TRANSIT',
    'CONVOCATION_NONCOMPLIANCE',
    'COMMUNITY_THREAT',
    'NATIONAL_SECURITY',
    'CRIMINAL_CASE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Desertion lifecycle. CLEARED means the declaration was withdrawn (recorded in
-- error or exonerated); RETURNED means they came back voluntarily.
DO $$ BEGIN
  CREATE TYPE public.desertion_status AS ENUM (
    'DESERTED', 'RETURNED', 'APPREHENDED', 'DECEASED', 'CLEARED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Movement lifecycle. ABORTED covers a journey recorded then abandoned.
DO $$ BEGIN
  CREATE TYPE public.transit_status AS ENUM (
    'PLANNED', 'IN_TRANSIT', 'ARRIVED', 'ABORTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Convocation lifecycle (mandate 2c).
--   ISSUED             — summons served, report_by date not yet passed
--   COMPLIED           — the person reported to the RIB office
--   NON_COMPLIANT      — report_by passed with no appearance; person is adverse
--   CLEARED_INNOCENT   — reported, found not guilty; record is erased (P05)
--   ESCALATED_TO_CASE  — reported or apprehended, implicated; a case now holds it
DO $$ BEGIN
  CREATE TYPE public.convocation_status AS ENUM (
    'ISSUED', 'COMPLIED', 'NON_COMPLIANT', 'CLEARED_INNOCENT', 'ESCALATED_TO_CASE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.person_media_type AS ENUM (
    'FACE', 'ID_DOCUMENT', 'PASSPORT', 'SCENE', 'OTHER'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.media_capture_source AS ENUM (
    'MOBILE_CAMERA', 'UPLOAD', 'EDGE_NODE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 2: TABLES
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 2a. service_desertions — mandate 2a-2e
--
-- An officer of RNP, RDF, RIB, RCS or NISS who left service without authority.
-- Trained, often armed, and a national-security subject: this is why the record
-- must be centrally held rather than staying inside the losing institution.
--
-- `institution` is the institution the person deserted FROM, and is the write
-- scope: an institution may only record its own desertions. Enforce that in the
-- service layer — it is not expressible as a column constraint.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_desertions (
  id                    UUID             PRIMARY KEY DEFAULT uuid_generate_v4(),
  suspect_id            UUID             NOT NULL REFERENCES public.suspects(id),

  -- Originating institution. RNP | RIB | RDF | NISS | RCS.
  institution           institution_type NOT NULL,

  -- Service identity. `service_rank` rather than `rank`: RANK() is a window
  -- function and an unquoted `rank` column is a standing source of ambiguity in
  -- native queries.
  service_number        VARCHAR(50),
  service_rank          VARCHAR(100),
  unit                  VARCHAR(255),
  duty_station          VARCHAR(255),

  -- Where the person was last based, for P09 filtering and P13 features.
  province              TEXT,
  district              TEXT,
  sector                TEXT,

  last_seen_on_duty     DATE,
  declared_deserted_at  DATE             NOT NULL DEFAULT CURRENT_DATE,

  -- The highest-signal field in the table. A firearm still outstanding is what
  -- turns this from a personnel matter into a public-safety one, so it is a
  -- first-class indexed boolean and not a line buried in equipment_taken.
  weapon_taken          BOOLEAN          NOT NULL DEFAULT FALSE,
  weapon_description    TEXT,
  equipment_taken       JSONB            NOT NULL DEFAULT '[]'::jsonb,

  circumstances         TEXT,

  status                desertion_status NOT NULL DEFAULT 'DESERTED',
  resolution_notes      TEXT,
  resolved_at           TIMESTAMPTZ,
  resolved_by           UUID             REFERENCES public.users(id),

  -- Deserter records are CONFIDENTIAL at minimum; NISS records may be TOP_SECRET.
  clearance_level       clearance_level  NOT NULL DEFAULT 'CONFIDENTIAL',

  recorded_by           UUID             REFERENCES public.users(id),
  created_at            TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_desertions_suspect
  ON public.service_desertions(suspect_id);
CREATE INDEX IF NOT EXISTS idx_desertions_institution
  ON public.service_desertions(institution);
CREATE INDEX IF NOT EXISTS idx_desertions_status
  ON public.service_desertions(status);
CREATE INDEX IF NOT EXISTS idx_desertions_clearance
  ON public.service_desertions(clearance_level);
CREATE INDEX IF NOT EXISTS idx_desertions_created
  ON public.service_desertions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_desertions_district
  ON public.service_desertions(district) WHERE district IS NOT NULL;
-- Partial index: "who is still out, and armed" is the query that runs on every
-- dashboard load, and it is a small slice of the table.
CREATE INDEX IF NOT EXISTS idx_desertions_outstanding_weapon
  ON public.service_desertions(institution, declared_deserted_at DESC)
  WHERE status = 'DESERTED' AND weapon_taken = TRUE;


-- ----------------------------------------------------------------------------
-- 2b. transit_records — mandate 2a
--
-- The movement layer: who is moving, from where, to where, when, under whose
-- escort. This is the half of the system goal that is about knowing "when they
-- are going", not merely where they have been.
--
-- Origin and destination are recorded, not sensed. Sensed movement belongs to
-- location_records and the edge camera layer.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transit_records (
  id                      UUID             PRIMARY KEY DEFAULT uuid_generate_v4(),
  suspect_id              UUID             NOT NULL REFERENCES public.suspects(id),

  -- Recording institution. RNP in practice (mandate 2a) but not constrained to
  -- it, so a border or corrections transfer can use the same table later.
  institution             institution_type NOT NULL,

  origin_province         TEXT,
  origin_district         TEXT,
  origin_sector           TEXT,
  origin_description      TEXT,
  origin_lat              DOUBLE PRECISION,
  origin_lng              DOUBLE PRECISION,

  destination_province    TEXT,
  destination_district    TEXT,
  destination_sector      TEXT,
  destination_description TEXT,
  destination_lat         DOUBLE PRECISION,
  destination_lng         DOUBLE PRECISION,

  -- ROAD | RAIL | AIR | WATER | FOOT — free text rather than an enum because
  -- the operational vocabulary here is still settling; promote to an enum once
  -- P04 has real usage data.
  mode_of_travel          VARCHAR(50),
  carrier_name            VARCHAR(255),
  vehicle_plate           VARCHAR(30),

  departure_at            TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  expected_arrival_at     TIMESTAMPTZ,
  actual_arrival_at       TIMESTAMPTZ,

  purpose                 TEXT,
  escorting_officer_id    UUID             REFERENCES public.users(id),

  -- 1-5, same scale as suspects.threat_level, so the two are comparable.
  risk_assessment         INTEGER          CHECK (risk_assessment BETWEEN 1 AND 5),
  risk_notes              TEXT,

  -- Set TRUE when the automatic register check at creation found an adverse
  -- record. Stored rather than re-derived so a report over last quarter does not
  -- depend on today's register state.
  adverse_record_found    BOOLEAN          NOT NULL DEFAULT FALSE,

  status                  transit_status   NOT NULL DEFAULT 'PLANNED',
  clearance_level         clearance_level  NOT NULL DEFAULT 'CONFIDENTIAL',

  recorded_by             UUID             REFERENCES public.users(id),
  created_at              TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transit_suspect
  ON public.transit_records(suspect_id);
CREATE INDEX IF NOT EXISTS idx_transit_institution
  ON public.transit_records(institution);
CREATE INDEX IF NOT EXISTS idx_transit_status
  ON public.transit_records(status);
CREATE INDEX IF NOT EXISTS idx_transit_clearance
  ON public.transit_records(clearance_level);
CREATE INDEX IF NOT EXISTS idx_transit_departure
  ON public.transit_records(departure_at DESC);
CREATE INDEX IF NOT EXISTS idx_transit_created
  ON public.transit_records(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transit_origin_district
  ON public.transit_records(origin_district) WHERE origin_district IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transit_destination_district
  ON public.transit_records(destination_district) WHERE destination_district IS NOT NULL;


-- ----------------------------------------------------------------------------
-- 2c. convocation_records — mandate 2c
--
-- RIB summoned a person; the lifecycle from there determines whether they are
-- an adverse subject, a case, or nobody.
--
-- ERASURE: CLEARED_INNOCENT is the status a row passes through immediately
-- before it is DELETED. The mandate requires a person found not guilty to leave
-- the system. The audit trail of that erasure is a non-identifying stub written
-- to audit_log by the application (no name, no NID, no NID hash) — see P05.
-- Nothing in this table is designed to survive that deletion.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.convocation_records (
  id                    UUID               PRIMARY KEY DEFAULT uuid_generate_v4(),
  suspect_id            UUID               NOT NULL REFERENCES public.suspects(id),

  -- Always RIB per the mandate; kept as a column so the write scope is explicit
  -- and reportable rather than implied.
  institution           institution_type   NOT NULL DEFAULT 'RIB',
  issuing_office        VARCHAR(255)       NOT NULL,

  -- Operator-supplied summons reference, unique across the register.
  convocation_reference VARCHAR(50)        NOT NULL UNIQUE,

  issued_at             TIMESTAMPTZ        NOT NULL DEFAULT NOW(),

  -- The date by which the person must present themselves. NON_COMPLIANT is
  -- DERIVED at query time from this column plus status — deliberately not
  -- materialised by a scheduler, so there is no cron to fail silently.
  report_by             DATE               NOT NULL,

  -- HAND_DELIVERY | POST | LOCAL_LEADER | PHONE | OTHER
  delivery_method       VARCHAR(50),
  service_proof         TEXT,
  subject_matter        TEXT,

  status                convocation_status NOT NULL DEFAULT 'ISSUED',

  appeared_at           TIMESTAMPTZ,
  case_id               UUID               REFERENCES public.cases(id),

  cleared_at            TIMESTAMPTZ,
  cleared_by            UUID               REFERENCES public.users(id),
  clearance_reason      TEXT,

  clearance_level       clearance_level    NOT NULL DEFAULT 'CONFIDENTIAL',

  province              TEXT,
  district              TEXT,
  sector                TEXT,

  recorded_by           UUID               REFERENCES public.users(id),
  created_at            TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ        NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_convocations_suspect
  ON public.convocation_records(suspect_id);
CREATE INDEX IF NOT EXISTS idx_convocations_status
  ON public.convocation_records(status);
CREATE INDEX IF NOT EXISTS idx_convocations_institution
  ON public.convocation_records(institution);
CREATE INDEX IF NOT EXISTS idx_convocations_clearance
  ON public.convocation_records(clearance_level);
CREATE INDEX IF NOT EXISTS idx_convocations_created
  ON public.convocation_records(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_convocations_district
  ON public.convocation_records(district) WHERE district IS NOT NULL;
-- Drives both the "Outstanding" queue and the P10 adverse-record check: the
-- overdue derivation is (status = 'ISSUED' AND report_by < CURRENT_DATE).
CREATE INDEX IF NOT EXISTS idx_convocations_outstanding
  ON public.convocation_records(report_by)
  WHERE status IN ('ISSUED', 'NON_COMPLIANT');


-- ----------------------------------------------------------------------------
-- 2d. person_media — identity-verification clause
--
-- "Whoever is recorded in the system, his/her images should be stored." This is
-- the store behind face scan (P11), the photograph on every intake form (P02)
-- and the visual confirmation at a checkpoint (P10).
--
-- PRIVACY: rows hold a bucket + object path, never image bytes and never a
-- public URL. The bucket created in SECTION 5 is PRIVATE — unlike the existing
-- public `field-media` bucket — so every read must go through a signed URL
-- issued by the application after an authorisation check.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.person_media (
  id              UUID                 PRIMARY KEY DEFAULT uuid_generate_v4(),
  suspect_id      UUID                 NOT NULL REFERENCES public.suspects(id) ON DELETE CASCADE,

  media_type      person_media_type    NOT NULL,
  capture_source  media_capture_source NOT NULL DEFAULT 'UPLOAD',

  storage_bucket  VARCHAR(100)         NOT NULL DEFAULT 'person-media',
  storage_path    TEXT                 NOT NULL,
  mime_type       VARCHAR(100),
  size_bytes      BIGINT,

  -- SHA-256 of the file. Deduplicates re-uploads and detects tampering; it is
  -- also what lets a media row be referenced in an audit entry without naming
  -- the subject.
  sha256          VARCHAR(64),

  -- The single image shown as "the" photograph of this person. Enforced by a
  -- partial unique index below rather than by convention.
  is_primary      BOOLEAN              NOT NULL DEFAULT FALSE,

  captured_by     UUID                 REFERENCES public.users(id),
  captured_at     TIMESTAMPTZ          NOT NULL DEFAULT NOW(),

  clearance_level clearance_level      NOT NULL DEFAULT 'CONFIDENTIAL',
  notes           TEXT,

  created_at      TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ          NOT NULL DEFAULT NOW(),

  CONSTRAINT person_media_bucket_path_key UNIQUE (storage_bucket, storage_path)
);

CREATE INDEX IF NOT EXISTS idx_person_media_suspect
  ON public.person_media(suspect_id);
CREATE INDEX IF NOT EXISTS idx_person_media_type
  ON public.person_media(media_type);
CREATE INDEX IF NOT EXISTS idx_person_media_sha
  ON public.person_media(sha256) WHERE sha256 IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_person_media_clearance
  ON public.person_media(clearance_level);
CREATE INDEX IF NOT EXISTS idx_person_media_captured
  ON public.person_media(captured_at DESC);

-- At most one primary image per person. A plain boolean invites two rows both
-- claiming to be the photograph, and the "profile picture" then depends on row
-- order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_person_media_one_primary
  ON public.person_media(suspect_id, media_type)
  WHERE is_primary = TRUE;


-- ============================================================================
-- SECTION 3: TRIGGERS
-- Reuses public.update_updated_at() from supabase_migration.sql SECTION 4a.
-- ============================================================================

DO $$ BEGIN
  CREATE TRIGGER trg_desertions_updated_at
    BEFORE UPDATE ON public.service_desertions
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_transit_updated_at
    BEFORE UPDATE ON public.transit_records
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_convocations_updated_at
    BEFORE UPDATE ON public.convocation_records
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER trg_person_media_updated_at
    BEFORE UPDATE ON public.person_media
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 4: ROW LEVEL SECURITY
-- Same posture as every existing table: deny anon outright. All application
-- access goes through the Java backend using the service_role key, which
-- bypasses RLS. This is defence in depth against a leaked anon key, not the
-- primary access control — that lives in the service layer.
-- ============================================================================

ALTER TABLE public.service_desertions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transit_records      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.convocation_records  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.person_media         ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "deny_anon_desertions"   ON public.service_desertions  FOR ALL TO anon USING (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "deny_anon_transit"      ON public.transit_records     FOR ALL TO anon USING (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "deny_anon_convocations" ON public.convocation_records FOR ALL TO anon USING (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "deny_anon_person_media" ON public.person_media        FOR ALL TO anon USING (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 5: STORAGE BUCKET — person-media
--
-- PRIVATE, deliberately. The existing `field-media` bucket is public so that
-- getPublicUrl() works without signing; that is acceptable for incident photos
-- and wrong for biometric and identity-document images. Anything here must be
-- served through a signed URL minted after an authorisation check.
--
-- 20 MB cap and still images only: this bucket holds faces and documents, not
-- video. Video evidence belongs in field-media.
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'person-media',
  'person-media',
  false,
  20971520,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;


-- ============================================================================
-- SECTION 6: VERIFICATION
--
-- Run these after applying. Each should return the expected count.
--
--   -- 4 tables
--   SELECT count(*) FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('service_desertions','transit_records',
--                         'convocation_records','person_media');
--
--   -- 6 enums
--   SELECT typname, count(*) AS values
--     FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
--    WHERE typname IN ('register_record_type','desertion_status','transit_status',
--                      'convocation_status','person_media_type','media_capture_source')
--    GROUP BY typname ORDER BY typname;
--
--   -- private bucket
--   SELECT id, public FROM storage.buckets WHERE id = 'person-media';
--
-- Or simply:  node web/scripts/verify-register-schema.js --live
-- ============================================================================
