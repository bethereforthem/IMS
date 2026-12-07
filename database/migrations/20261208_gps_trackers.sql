-- ===========================================================================
-- GPS field trackers — devices, positions, SOS, operation assignment
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- WHAT THIS ADDS (proposal §3.2, Specific Objectives 2 and 7)
--   tracker_devices     one ESP32 + GPS + 4G tracker, carried by an officer or
--                       mounted in a patrol vehicle, owned by one institution
--   tracker_positions   every position a tracker reports (time series)
--   tracker_sos         SOS button presses, from alert to resolution
--   operation_trackers  trackers committed to an operation; drives the live
--                       layer on the operations map and the geofence check
--
-- HOW DATA ARRIVES
--   Trackers publish over MQTT/TLS to the broker embedded in the backend
--   (rw.gov.ims.tracking). Each device authenticates with its code and a secret
--   that is stored here only as a BCrypt hash. Nothing else writes these tables.
--
-- TIME SERIES
--   tracker_positions is a plain table with a (device, time) index. The proposal
--   names a time-series extension; TimescaleDB is not installed on this server,
--   and at pilot volumes (tens of devices, one fix every 30 s) a B-tree index is
--   enough. If it is installed later:
--     SELECT create_hypertable('tracker_positions', 'recorded_at', migrate_data => true);
--   (the primary key would then have to include recorded_at).
--
-- RETENTION
--   Positions are personal data about officers (Law N° 058/2021). The backend
--   deletes positions older than ims.tracking.retention-days (default 365).
--
-- APPLY
--   psql -h localhost -p 5433 -U postgres -d ims_db -f this-file. Re-runnable.
--   Requires PostGIS and 20261204_operations_map.sql.
-- ===========================================================================

-- Provenance for alerts raised by a tracker (SOS, geofence, offline).
-- ADD VALUE cannot run inside a transaction block with later use of the value;
-- psql runs each statement in its own transaction, which is what we need.
ALTER TYPE source_tag ADD VALUE IF NOT EXISTS 'GPS_TRACKER';

CREATE TABLE IF NOT EXISTS public.tracker_devices (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_code          TEXT NOT NULL UNIQUE CHECK (device_code ~ '^TRK-[A-Z0-9]{4,12}$'),
    label                TEXT,
    kind                 TEXT NOT NULL CHECK (kind IN ('OFFICER', 'VEHICLE')),
    institution          institution_type NOT NULL,
    assigned_officer_id  UUID REFERENCES public.users(id) ON DELETE SET NULL,
    vehicle_plate        TEXT,
    secret_hash          TEXT NOT NULL,
    status               TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
    firmware             TEXT,
    -- Last known state, so the live map is one indexed read rather than a
    -- "latest row per device" scan over the time series.
    last_seen_at         TIMESTAMPTZ,
    last_fix_at          TIMESTAMPTZ,
    last_lat             DOUBLE PRECISION,
    last_lng             DOUBLE PRECISION,
    last_speed_kmh       REAL,
    last_heading         REAL,
    last_battery_pct     SMALLINT,
    last_rssi            SMALLINT,
    last_satellites      SMALLINT,
    report_interval_s    INTEGER,
    -- Set when the device stopped reporting; cleared by its next packet.
    offline_since        TIMESTAMPTZ,
    -- TRUE when the device said it was being switched off, so going quiet is expected.
    powered_off          BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID NOT NULL REFERENCES public.users(id),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tracker_devices_institution ON public.tracker_devices (institution);
CREATE INDEX IF NOT EXISTS idx_tracker_devices_officer ON public.tracker_devices (assigned_officer_id);

CREATE TABLE IF NOT EXISTS public.tracker_positions (
    id           BIGSERIAL PRIMARY KEY,
    device_id    UUID NOT NULL REFERENCES public.tracker_devices(id) ON DELETE CASCADE,
    -- Who carried the tracker at the time, so a position stays attributable to a
    -- named officer after the device is reassigned (proposal: traceability).
    officer_id   UUID REFERENCES public.users(id) ON DELETE SET NULL,
    recorded_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lat          DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng          DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
    speed_kmh    REAL,
    heading      REAL,
    satellites   SMALLINT,
    hdop         REAL,
    battery_pct  SMALLINT,
    rssi         SMALLINT,
    -- Stored on the device while out of coverage and sent later.
    buffered     BOOLEAN NOT NULL DEFAULT FALSE,
    geom         geometry(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)) STORED
);
CREATE INDEX IF NOT EXISTS idx_tracker_positions_device_time ON public.tracker_positions (device_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracker_positions_time ON public.tracker_positions (recorded_at);
CREATE INDEX IF NOT EXISTS idx_tracker_positions_geom ON public.tracker_positions USING GIST (geom);

CREATE TABLE IF NOT EXISTS public.tracker_sos (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_id        UUID NOT NULL REFERENCES public.tracker_devices(id) ON DELETE CASCADE,
    officer_id       UUID REFERENCES public.users(id) ON DELETE SET NULL,
    -- The device's own id for the press; it repeats the SOS until acknowledged,
    -- and every repeat carries the same reference.
    device_ref       TEXT NOT NULL,
    lat              DOUBLE PRECISION,
    lng              DOUBLE PRECISION,
    battery_pct      SMALLINT,
    triggered_at     TIMESTAMPTZ NOT NULL,
    received_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status           TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
    alert_id         UUID,
    nearby           JSONB,
    acknowledged_by  UUID REFERENCES public.users(id),
    acknowledged_at  TIMESTAMPTZ,
    resolved_by      UUID REFERENCES public.users(id),
    resolved_at      TIMESTAMPTZ,
    resolution       TEXT,
    UNIQUE (device_id, device_ref)
);
CREATE INDEX IF NOT EXISTS idx_tracker_sos_open ON public.tracker_sos (status) WHERE status <> 'RESOLVED';

CREATE TABLE IF NOT EXISTS public.operation_trackers (
    operation_id            UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    device_id               UUID NOT NULL REFERENCES public.tracker_devices(id) ON DELETE CASCADE,
    assigned_by             UUID NOT NULL REFERENCES public.users(id),
    assigned_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Geofence state: alert on the transition out of the AOI, not on every fix.
    outside_aoi             BOOLEAN NOT NULL DEFAULT FALSE,
    last_geofence_alert_at  TIMESTAMPTZ,
    PRIMARY KEY (operation_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_operation_trackers_device ON public.operation_trackers (device_id);

-- Same lock-down as the operations tables: the backend is the only reader.
ALTER TABLE public.tracker_devices    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracker_positions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracker_sos        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_trackers ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.tracker_devices, public.tracker_positions, public.tracker_sos, '
                     'public.operation_trackers FROM %I', r);
      EXECUTE format('REVOKE ALL ON SEQUENCE public.tracker_positions_id_seq FROM %I', r);
    END IF;
  END LOOP;
END $$;
