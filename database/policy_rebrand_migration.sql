-- ============================================================================
-- Policy Rebrand Migration — "Rwanda Intelligence Management System" → "Sentinel"
-- ============================================================================
--
-- The policy documents shown on the /agree gate are DATA, not code. They were
-- seeded by policy_migration.sql with `ON CONFLICT (policy_type, version) DO
-- NOTHING`, so correcting that seed file does nothing to a database that has
-- already been seeded — the old product name keeps rendering on the acceptance
-- screen. This migration rewrites the stored rows in place.
--
-- The version is deliberately NOT bumped. A bump would invalidate every
-- existing row in user_policy_acceptances and force all officers to re-read and
-- re-accept four documents. This is a naming correction, not a change to the
-- obligations any officer already agreed to, so version 1 stays version 1 and
-- prior acceptances remain valid.
--
-- Re-runnable: the replace() calls are no-ops once the old strings are gone.
--
--   node web/scripts/apply-migration.js database/policy_rebrand_migration.sql
-- ============================================================================

UPDATE public.policy_documents
SET
  title = replace(
            replace(title, 'Rwanda Intelligence Management System', 'Sentinel'),
            'RCIMS', 'Sentinel'),

  summary = replace(
              replace(summary, 'Rwanda Intelligence Management System', 'Sentinel'),
              'RCIMS', 'Sentinel'),

  -- The long form appears inside the Terms as "The Rwanda Intelligence
  -- Management System (RCIMS) is a classified…". Collapsing it to "Sentinel is
  -- a classified…" has to happen before the generic replacements, otherwise it
  -- degrades into the ungrammatical "The Sentinel (Sentinel) is".
  content = replace(
              replace(
                replace(content,
                  'The Rwanda Intelligence Management System (RCIMS) is',
                  'Sentinel is'),
                'Rwanda Intelligence Management System', 'Sentinel'),
              'RCIMS', 'Sentinel'),

  updated_at = NOW()
WHERE title   LIKE '%RCIMS%' OR title   LIKE '%Rwanda Intelligence Management System%'
   OR summary LIKE '%RCIMS%' OR summary LIKE '%Rwanda Intelligence Management System%'
   OR content LIKE '%RCIMS%' OR content LIKE '%Rwanda Intelligence Management System%';

-- ── Verification ─────────────────────────────────────────────────────────────
-- Fails the transaction if any stale branding survived, so a partial rewrite is
-- never silently committed.
DO $$
DECLARE stale INTEGER;
BEGIN
  SELECT COUNT(*) INTO stale
  FROM public.policy_documents
  WHERE title   LIKE '%RCIMS%' OR title   LIKE '%Rwanda Intelligence Management System%'
     OR summary LIKE '%RCIMS%' OR summary LIKE '%Rwanda Intelligence Management System%'
     OR content LIKE '%RCIMS%' OR content LIKE '%Rwanda Intelligence Management System%';

  IF stale > 0 THEN
    RAISE EXCEPTION 'policy rebrand incomplete: % document(s) still carry the old system name', stale;
  END IF;
END $$;
