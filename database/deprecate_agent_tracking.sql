-- ============================================================================
-- IMS v3.0 — Deprecate the officer-rescue / agent-tracking subsystem (P08)
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- PURPOSE
--   P08 removed the officer-rescue subsystem from the UI, both API stacks, the
--   mobile app and the permission matrix. It protected OFFICERS rather than the
--   public and sat outside the prevention-and-tracking mandate.
--
--   This script deprecates the DATA that subsystem produced. It does NOT drop
--   anything. Historical location data may have evidential value — whether it is
--   destroyed is the system owner's decision, not the migration's, and SECTION 5
--   sets out exactly what dropping would cost.
--
-- WHAT THIS SCRIPT DOES
--   1. Revokes all access from the application roles, so nothing can read or
--      write these tables even by accident.
--   2. Marks every affected table and column deprecated with a COMMENT carrying
--      the date and the reason, so the next person to open the schema is not
--      left guessing why four populated tables have no code behind them.
--   3. Deletes the two dead service-control switches, because a toggle on the
--      admin page that silently governs nothing is worse than no toggle.
--
-- WHAT IT DELIBERATELY DOES NOT DO
--   No DROP TABLE. No DROP COLUMN. No DELETE from any tracking table. Re-runnable
--   and reversible: SECTION 6 restores access in one statement.
--
-- APPLY BY HAND
--   Paste into the Supabase SQL Editor and run top-to-bottom, then verify with
--   node web/scripts/verify-rescue-removal.js --live
-- ============================================================================


-- ============================================================================
-- SECTION 1: MEASURE BEFORE YOU DECIDE
--
-- Run this FIRST and keep the output. It is the evidence base for the drop
-- decision in SECTION 5, and after a drop it is unrecoverable.
-- ============================================================================

--   SELECT 'agent_tracking_sessions' AS table_name, count(*) AS rows,
--          min(started_at) AS earliest, max(started_at) AS latest
--     FROM public.agent_tracking_sessions
--   UNION ALL
--   SELECT 'agent_location_pings', count(*), min(pinged_at), max(pinged_at)
--     FROM public.agent_location_pings
--   UNION ALL
--   SELECT 'agent_availability', count(*), min(last_known_at), max(last_known_at)
--     FROM public.agent_availability
--   UNION ALL
--   SELECT 'agent_offline_events', count(*), min(occurred_at), max(occurred_at)
--     FROM public.agent_offline_events;
--
--   -- Field reports that still point at a tracking session:
--   SELECT count(*) FROM public.field_reports WHERE tracking_session_id IS NOT NULL;


-- ============================================================================
-- SECTION 2: REVOKE ACCESS
--
-- The application reaches Postgres as the service_role, which bypasses RLS —
-- so RLS alone would not stop a stray query. An explicit REVOKE does.
--
-- `postgres` and the migration owner keep their access: the point is to make the
-- tables unreachable by the application, not to lock the DBA out of data that
-- may be needed for an evidential export.
-- ============================================================================

REVOKE ALL ON public.agent_tracking_sessions FROM anon, authenticated, service_role;
REVOKE ALL ON public.agent_location_pings    FROM anon, authenticated, service_role;
REVOKE ALL ON public.agent_availability      FROM anon, authenticated, service_role;
REVOKE ALL ON public.agent_offline_events    FROM anon, authenticated, service_role;

-- RLS stays enabled and denies anon regardless — belt and braces.
ALTER TABLE public.agent_tracking_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_location_pings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_availability      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_offline_events    ENABLE ROW LEVEL SECURITY;


-- ============================================================================
-- SECTION 3: MARK DEPRECATED
--
-- A COMMENT is the only deprecation marker Postgres has that survives a schema
-- dump and shows up in every inspection tool. Without it these read as four
-- ordinary tables that the application has simply forgotten to use.
-- ============================================================================

COMMENT ON TABLE public.agent_tracking_sessions IS
  'DEPRECATED 2026-08-29 (P08). The officer-rescue subsystem that wrote this was '
  'removed: it tracked officers, not subjects, and sat outside the '
  'prevention-and-tracking mandate. No application code reads or writes this '
  'table. RETAINED, not dropped, because the positions recorded here may have '
  'evidential value. See database/deprecate_agent_tracking.sql.';

COMMENT ON TABLE public.agent_location_pings IS
  'DEPRECATED 2026-08-29 (P08). Per-officer GPS positions at 15-second intervals. '
  'This is the largest and most sensitive table of the four — it is a movement '
  'history of named serving officers. No application code reads or writes it. '
  'RETAINED pending an explicit retention decision.';

COMMENT ON TABLE public.agent_availability IS
  'DEPRECATED 2026-08-29 (P08). Per-officer online/offline heartbeat state. '
  'Current-state only, no history; of the four tables this is the one with the '
  'least evidential value and the clearest case for dropping.';

COMMENT ON TABLE public.agent_offline_events IS
  'DEPRECATED 2026-08-29 (P08). Officer went-offline / came-back events. '
  'No application code reads or writes it.';

COMMENT ON COLUMN public.field_reports.tracking_session_id IS
  'DEPRECATED 2026-08-29 (P08). Back-reference to agent_tracking_sessions. No '
  'longer written, no longer mapped on the FieldReport entity, and absent from '
  'every API response. Left in place so existing rows keep their link to '
  'retained tracking data.';


-- ============================================================================
-- SECTION 4: REMOVE THE DEAD SERVICE SWITCHES
--
-- `agent_tracking` and `sos` were entries in the service-control matrix that
-- gated /api/v1/agent-tracking and /api/v1/alerts/sos. Both route prefixes are
-- gone, so both switches now govern nothing while still rendering as working
-- controls on the admin page. That is worse than absent: an administrator could
-- disable a service and believe they had.
--
-- Guarded, because service_controls may not exist in every environment.
-- ============================================================================

DO $$ BEGIN
  IF to_regclass('public.service_controls') IS NOT NULL THEN
    DELETE FROM public.service_controls WHERE service IN ('agent_tracking', 'sos');
  END IF;
EXCEPTION WHEN undefined_column THEN
  -- Column is named differently in this environment; leave the rows and say so.
  RAISE NOTICE 'service_controls exists but has no `service` column — remove the '
               'agent_tracking and sos rows by hand.';
END $$;


-- ============================================================================
-- SECTION 5: WHAT DROPPING WOULD COST  ← THE DECISION IS YOURS
--
-- Do NOT run anything in this section without deciding deliberately. The
-- statements are commented out on purpose.
--
-- ── The case FOR dropping ──────────────────────────────────────────────────
--
--   * agent_location_pings is a continuous GPS movement history of named,
--     serving officers, at 15-second resolution, with no retention limit and now
--     no purpose. Under Law No. 058/2021 personal data must not be kept beyond
--     the purpose it was collected for, and that purpose no longer exists. This
--     is the strongest argument on either side, and it is a legal one.
--   * It is almost certainly the largest table in the schema by row count: four
--     pings a minute per active officer.
--   * Data that cannot be read by any code is data nobody is auditing, which
--     makes it a quiet liability in a breach.
--
-- ── The case AGAINST dropping ──────────────────────────────────────────────
--
--   * Evidential value. If an officer's conduct at a scene is ever questioned —
--     a use-of-force complaint, a disciplinary hearing, a defence challenge to
--     where an officer says they were — these rows are the only record that can
--     answer it. Destroying them removes evidence that could exonerate as
--     readily as implicate.
--   * Irreversibility. Everything else in P08 is a revert away. This is not.
--   * Chain of custody. If any of these positions has already been cited in a
--     case file, dropping the table breaks a reference that a court may later
--     ask you to produce.
--
-- ── The mechanical cost ────────────────────────────────────────────────────
--
--   * ORDER MATTERS. agent_location_pings has an FK to agent_tracking_sessions
--     (ON DELETE CASCADE), and field_reports.tracking_session_id references
--     agent_tracking_sessions. Dropping the sessions table requires either
--     dropping that column first or using CASCADE, and CASCADE here would
--     silently remove the column from field_reports — a table you are keeping.
--   * agent_availability.last_alert_id and agent_offline_events.alert_id
--     reference alerts(id) with ON DELETE SET NULL. Dropping those tables does
--     not touch alerts. Alerts raised by the subsystem SURVIVE either way — they
--     are ordinary rows in a shared table, which is why P08 did not delete them.
--   * No view, function or trigger outside these four tables depends on them;
--     verified by the reference sweep in verify-rescue-removal.js.
--
-- ── A middle path worth considering ────────────────────────────────────────
--
--   Export, then drop the pings only. The sessions, availability and offline
--   events are small and cheap to keep; the pings are the volume, the privacy
--   exposure and the legal exposure. Something like:
--
--     COPY (SELECT * FROM public.agent_location_pings)
--       TO '/secure/export/agent_location_pings_2026-08-29.csv' CSV HEADER;
--
--   then drop only that table, keeping the sessions as a record that tracking
--   occurred without keeping the minute-by-minute trace of where.
--
-- ── If you decide to drop everything, this is the correct order ────────────
--
--   ALTER TABLE public.field_reports DROP COLUMN IF EXISTS tracking_session_id;
--   DROP TABLE IF EXISTS public.agent_location_pings;
--   DROP TABLE IF EXISTS public.agent_offline_events;
--   DROP TABLE IF EXISTS public.agent_availability;
--   DROP TABLE IF EXISTS public.agent_tracking_sessions;
--
--   Note the absence of CASCADE. If any statement fails on an unexpected
--   dependency, that is the script telling you something still references the
--   data — investigate rather than reaching for CASCADE.
-- ============================================================================


-- ============================================================================
-- SECTION 6: HOW TO UNDO THIS SCRIPT
--
-- Everything above is reversible. Restoring access:
--
--   GRANT ALL ON public.agent_tracking_sessions TO service_role;
--   GRANT ALL ON public.agent_location_pings    TO service_role;
--   GRANT ALL ON public.agent_availability      TO service_role;
--   GRANT ALL ON public.agent_offline_events    TO service_role;
--
-- The COMMENTs are documentation and can be replaced with NULL. The deleted
-- service_controls rows would need re-inserting, but they govern route prefixes
-- that no longer exist, so restoring them would achieve nothing on its own.
--
-- Reverting the CODE removal is a git revert of the P08 commit — which is the
-- whole reason the tables were not dropped in the same change.
-- ============================================================================


-- ============================================================================
-- SECTION 7: VERIFICATION
--
--   -- All four tables still exist (this script drops nothing):
--   SELECT table_name FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('agent_tracking_sessions','agent_location_pings',
--                         'agent_availability','agent_offline_events')
--    ORDER BY table_name;
--
--   -- All four are marked deprecated:
--   SELECT c.relname, obj_description(c.oid) AS comment
--     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--    WHERE n.nspname = 'public'
--      AND c.relname LIKE 'agent\_%'
--    ORDER BY c.relname;
--
--   -- service_role can no longer reach them:
--   SELECT table_name, privilege_type FROM information_schema.role_table_grants
--    WHERE grantee = 'service_role' AND table_name LIKE 'agent\_%';
--   -- (expected: no rows)
-- ============================================================================
