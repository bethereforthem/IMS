-- ===========================================================================
-- INTERPOL liaison officer.
--
-- Adds the role only. `institution_type` already carries INTERNATIONAL and
-- `suspect_status` already carries INTERPOL_FLAGGED, so no other enum moves.
--
-- Run this file on its own and WITHOUT a surrounding transaction. Postgres will
-- add an enum value inside a transaction block but refuses to let the same
-- transaction *use* it, so the account that carries this role has to be created
-- afterwards — see scripts/seed-interpol-officer.js.
-- ===========================================================================

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'INTERPOL_OFFICER';
