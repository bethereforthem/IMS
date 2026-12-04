-- ===========================================================================
-- Operations Planning & Monitoring Map — Phase 1 (Foundation)
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- WHAT THIS ADDS
--   operations        the container for one planned operation (lifecycle, AOI,
--                     classification, lead + participating institutions)
--   operation_phases  ordered phases inside an operation (Move to RV, Cordon…)
--   map_objects       every symbol / line / area / circle / text on the plan
--   plan_versions     an immutable snapshot after every save; amendments (FRAGOs)
--                     to an approved plan are versions with is_amendment = TRUE
--
--   Every map action is ALSO written to the existing append-only audit_log by the
--   backend (event types OPS_*). Nothing here replaces that trail.
--
-- GEOMETRY
--   The application reads and writes GeoJSON (WGS84 / EPSG:4326) in the *_json
--   columns. PostGIS derives a real geometry from it in a STORED generated column,
--   so spatial queries (point-in-polygon, distance, intersects) and GiST indexes
--   work without the Java side ever handling a geometry type. The GeoJSON column
--   is the single source of truth; the geometry column can never drift from it.
--
--   Circles have no GeoJSON form: they are stored as a Point plus radius_m.
--
-- ACCESS
--   The Java backend connects as the table owner and enforces role, institution
--   and clearance itself (see OperationAccess.java). Row-level security is
--   switched ON with no policies, and the Supabase API roles are revoked, so the
--   public REST endpoint cannot read these tables with the anon key.
--
-- APPLY
--   Paste into the Supabase SQL editor and run top to bottom. Re-runnable.
--   Requires the PostGIS extension (enabled in SECTION 0). The plain
--   postgres:16-alpine image in docker-compose.yml does NOT ship PostGIS; use
--   postgis/postgis:16-3.4-alpine for local Docker databases.
-- ===========================================================================


-- ===========================================================================
-- SECTION 0: PostGIS
-- Supabase keeps extensions in the `extensions` schema, which is already on the
-- default search_path. A plain Postgres has no such schema.
-- ===========================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
  ELSE
    CREATE EXTENSION IF NOT EXISTS postgis;
  END IF;
END $$;


-- ===========================================================================
-- SECTION 1: operations
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.operations (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code_name                 VARCHAR(120) NOT NULL CHECK (length(btrim(code_name)) BETWEEN 2 AND 120),
    op_type                   VARCHAR(40)  NOT NULL CHECK (op_type IN (
                                  'CORDON_SEARCH', 'CHECKPOINT', 'ARREST_RAID', 'VIP_ESCORT',
                                  'EVENT_SECURITY', 'BORDER_PATROL', 'MISSING_PERSON',
                                  'PRISONER_TRANSFER', 'CUSTOM')),
    -- Lifecycle: DRAFT → SUBMITTED → APPROVED → ACTIVE → COMPLETED → ARCHIVED.
    -- SUBMITTED may be returned to DRAFT by the approver. Enforced in the service;
    -- the CHECK only stops an unknown value from ever being stored.
    status                    VARCHAR(20)  NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
                                  'DRAFT', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'COMPLETED', 'ARCHIVED')),
    lead_institution          institution_type NOT NULL,
    participating_institutions institution_type[] NOT NULL DEFAULT '{}',
    classification            clearance_level NOT NULL DEFAULT 'CONFIDENTIAL',
    commander_id              UUID REFERENCES public.users(id) ON DELETE SET NULL,
    mission                   TEXT CHECK (mission IS NULL OR length(mission) <= 4000),
    -- Area of operations, a GeoJSON Polygon / MultiPolygon. NULL until drawn.
    aoi_json                  JSONB,
    aoi                       geometry(Geometry, 4326)
                              GENERATED ALWAYS AS (
                                CASE WHEN aoi_json IS NULL THEN NULL
                                     ELSE ST_SetSRID(ST_GeomFromGeoJSON(aoi_json), 4326) END
                              ) STORED,
    starts_at                 TIMESTAMPTZ,
    ends_at                   TIMESTAMPTZ,
    -- Template checklist: [{ "key": "...", "done": bool }]. Labels live in the client.
    checklist                 JSONB NOT NULL DEFAULT '[]'::jsonb,
    -- Bumped on every save; equals the newest plan_versions.version.
    plan_version              INTEGER NOT NULL DEFAULT 1,
    amendment_count           INTEGER NOT NULL DEFAULT 0,

    created_by                UUID NOT NULL REFERENCES public.users(id),
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by                UUID REFERENCES public.users(id),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_by              UUID REFERENCES public.users(id),
    submitted_at              TIMESTAMPTZ,
    approved_by               UUID REFERENCES public.users(id),
    approved_at               TIMESTAMPTZ,
    activated_at              TIMESTAMPTZ,
    completed_at              TIMESTAMPTZ,
    archived_at               TIMESTAMPTZ,

    CONSTRAINT operations_window CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);

CREATE INDEX IF NOT EXISTS idx_operations_status   ON public.operations(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_operations_lead     ON public.operations(lead_institution);
CREATE INDEX IF NOT EXISTS idx_operations_partners ON public.operations USING GIN (participating_institutions);
CREATE INDEX IF NOT EXISTS idx_operations_aoi      ON public.operations USING GIST (aoi);


-- ===========================================================================
-- SECTION 2: operation_phases
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.operation_phases (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operation_id  UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    name          VARCHAR(120) NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    ord           INTEGER NOT NULL,
    starts_at     TIMESTAMPTZ,
    ends_at       TIMESTAMPTZ,
    description   TEXT CHECK (description IS NULL OR length(description) <= 2000),
    UNIQUE (operation_id, ord) DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_phases_operation ON public.operation_phases(operation_id, ord);


-- ===========================================================================
-- SECTION 3: map_objects
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.map_objects (
    -- Client-generated, so undo/redo can recreate an object under the same id.
    id                UUID PRIMARY KEY,
    operation_id      UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    phase_id          UUID REFERENCES public.operation_phases(id) ON DELETE SET NULL,
    kind              VARCHAR(20) NOT NULL CHECK (kind IN (
                          'symbol', 'line', 'polygon', 'rectangle', 'circle', 'route', 'text', 'freehand')),
    -- Pre-styled tactical graphic, e.g. AOI, INNER_CORDON, PHASE_LINE, AXIS, NO_GO,
    -- SECTOR, SEARCH_AREA, SEARCH_CELL. NULL for a plain drawing.
    graphic_type      VARCHAR(40),
    -- Palette code for symbols (CP, RVP, OBJECTIVE, UNIT…) or CUSTOM.
    symbol_code       VARCHAR(60),
    affiliation       VARCHAR(10) NOT NULL DEFAULT 'FRIEND'
                      CHECK (affiliation IN ('FRIEND', 'HOSTILE', 'NEUTRAL', 'UNKNOWN')),
    -- PRESENT = solid outline (confirmed / in place); PLANNED = dashed (planned / suspected).
    status            VARCHAR(10) NOT NULL DEFAULT 'PLANNED'
                      CHECK (status IN ('PRESENT', 'PLANNED')),
    label             VARCHAR(200),
    geometry_json     JSONB NOT NULL,
    geom              geometry(Geometry, 4326)
                      GENERATED ALWAYS AS (ST_SetSRID(ST_GeomFromGeoJSON(geometry_json), 4326)) STORED,
    radius_m          NUMERIC(10, 2) CHECK (radius_m IS NULL OR radius_m > 0),
    style             JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- call_sign, assigned_units, time_from, time_to, notes, institution badge,
    -- custom icon/colour, parent_id (search cells), cleared flag…
    properties        JSONB NOT NULL DEFAULT '{}'::jsonb,
    classification    clearance_level NOT NULL DEFAULT 'CONFIDENTIAL',
    owner_institution institution_type NOT NULL,
    -- Institutions (besides the owner) allowed to see this object. NULL = every
    -- institution taking part in the operation.
    releasable_to     institution_type[],
    rev               INTEGER NOT NULL DEFAULT 1,
    created_by        UUID NOT NULL REFERENCES public.users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by        UUID REFERENCES public.users(id),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Soft delete: the plan history and the audit trail must keep what was removed.
    deleted_at        TIMESTAMPTZ,
    deleted_by        UUID REFERENCES public.users(id),
    delete_reason     TEXT CHECK (delete_reason IS NULL OR length(delete_reason) <= 1000),

    CONSTRAINT map_objects_circle_radius CHECK (kind <> 'circle' OR radius_m IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_map_objects_operation ON public.map_objects(operation_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_map_objects_phase     ON public.map_objects(phase_id);
CREATE INDEX IF NOT EXISTS idx_map_objects_geom      ON public.map_objects USING GIST (geom);


-- ===========================================================================
-- SECTION 4: plan_versions (immutable)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.plan_versions (
    id             BIGSERIAL PRIMARY KEY,
    operation_id   UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    version        INTEGER NOT NULL,
    -- Short machine description of what the save did: "object.create", "restore:12"…
    change         VARCHAR(200) NOT NULL,
    -- Free text the user gave. Mandatory for an amendment (enforced in the service).
    reason         TEXT CHECK (reason IS NULL OR length(reason) <= 2000),
    is_amendment   BOOLEAN NOT NULL DEFAULT FALSE,
    amendment_no   INTEGER,
    status_at_save VARCHAR(20) NOT NULL,
    -- The whole plan at this version: operation fields, phases, live objects.
    snapshot       JSONB NOT NULL,
    created_by     UUID NOT NULL REFERENCES public.users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (operation_id, version)
);

CREATE INDEX IF NOT EXISTS idx_plan_versions_op ON public.plan_versions(operation_id, version DESC);

-- Versions are history: once written they never change. Same posture as audit_log.
CREATE OR REPLACE FUNCTION public.plan_versions_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'plan_versions is append-only';
END $$;

DROP TRIGGER IF EXISTS trg_plan_versions_immutable ON public.plan_versions;
CREATE TRIGGER trg_plan_versions_immutable
  BEFORE UPDATE OR DELETE ON public.plan_versions
  FOR EACH ROW EXECUTE FUNCTION public.plan_versions_immutable();


-- ===========================================================================
-- SECTION 5: Lock the tables away from the Supabase REST roles
-- ===========================================================================
ALTER TABLE public.operations       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_phases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.map_objects      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_versions    ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.operations, public.operation_phases, '
                     'public.map_objects, public.plan_versions FROM %I', r);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.plan_versions_id_seq FROM %I', r);
    END IF;
  END LOOP;
END $$;


-- ===========================================================================
-- SECTION 6: Verify
-- ===========================================================================
--   SELECT postgis_full_version();
--   SELECT to_regclass('public.operations'), to_regclass('public.map_objects'),
--          to_regclass('public.operation_phases'), to_regclass('public.plan_versions');
--
-- ROLLBACK (destroys every plan — only on an empty install):
--   DROP TABLE public.plan_versions, public.map_objects,
--              public.operation_phases, public.operations CASCADE;
--   DROP FUNCTION public.plan_versions_immutable();
