-- ===========================================================================
-- Deprecate the camera-node subsystem (CCTV edge nodes, face recognition, ANPR)
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- WHY
--   The project proposal (Group 4, December 2026, §1.3 Scope) makes GPS tracking
--   the only IoT function: "cameras and other sensors are outside the scope".
--   The Raspberry Pi node agent (edge/) was removed from the codebase, the API no
--   longer accepts CCTV_NODE events or EDGE_NODE media, and the border map no
--   longer shows camera detections.
--
-- WHAT THIS DOES (same approach as deprecate_agent_tracking.sql)
--   1. Revokes the Supabase API roles' access to camera_nodes.
--   2. Marks the table, columns and enum values deprecated with a COMMENT.
--
-- WHAT IT DELIBERATELY DOES NOT DO
--   No DROP, no DELETE. The 10 registered nodes and the CCTV_NODE intelligence
--   events already recorded may have evidential value; destroying them is the
--   system owner's decision. Enum values cannot be removed from PostgreSQL types
--   without rebuilding them, and old rows still use them.
--
--   To measure before deciding:
--     SELECT count(*) FROM public.camera_nodes;
--     SELECT count(*) FROM public.intelligence_events WHERE source_tag = 'CCTV_NODE';
--     SELECT count(*) FROM public.location_records WHERE detecting_node_id IS NOT NULL;
--
-- APPLY
--   psql -h localhost -p 5433 -U postgres -d ims_db -f this-file. Re-runnable.
-- ===========================================================================

DO $$
DECLARE r TEXT;
BEGIN
  IF to_regclass('public.camera_nodes') IS NOT NULL THEN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON public.camera_nodes FROM %I', r);
      END IF;
    END LOOP;
    EXECUTE 'ALTER TABLE public.camera_nodes ENABLE ROW LEVEL SECURITY';
    EXECUTE $c$COMMENT ON TABLE public.camera_nodes IS
      'DEPRECATED 2026-12-08: camera nodes are out of scope (proposal §1.3). Kept for history; nothing writes or reads it.'$c$;
  END IF;
END $$;

COMMENT ON COLUMN public.intelligence_events.camera_node_id IS
  'DEPRECATED 2026-12-08: camera nodes are out of scope. Set only on CCTV_NODE events recorded before; never written now.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'location_records' AND column_name = 'detecting_node_id') THEN
    EXECUTE $c$COMMENT ON COLUMN public.location_records.detecting_node_id IS
      'DEPRECATED 2026-12-08: camera nodes are out of scope. Historical CCTV detections only.'$c$;
  END IF;
END $$;

COMMENT ON TYPE source_tag IS
  'Origin of an intelligence event. CCTV_NODE is DEPRECATED (2026-12-08, camera nodes out of scope): kept for old rows, '
  'rejected by the API. GPS_TRACKER marks alerts raised by the field-tracker pipeline.';
