-- ============================================================================
-- Institution Account Delegation Migration
-- ============================================================================
--
-- Lets the system administrator hand account creation to the leaders of an
-- institution, without handing them the admin console.
--
-- Two independent limits apply to a delegated leader, and the LOWER of the two
-- always wins:
--
--   1. `max_clearance` here — the ceiling the system administrator sets for the
--      institution as a whole.
--   2. The leader's OWN clearance — enforced in code for every actor, including
--      the system administrator. Nobody grants access above their own level.
--
-- Storing (1) per institution rather than per person is deliberate. A commander
-- is a post, not a person: when the post changes hands the delegation must
-- follow the post, and a per-person grant would silently lapse — or worse,
-- silently persist for someone who has moved on.
--
-- Rows exist for every institution, disabled. A missing row and a disabled row
-- would otherwise mean the same thing but read differently in the admin UI, and
-- "no row" is indistinguishable from "table never migrated".
--
--   node web/scripts/apply-migration.js database/institution_delegation_migration.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.institution_account_delegations (
  institution      TEXT        PRIMARY KEY
                     CHECK (institution IN ('NISS','RNP','RIB','RDF','RCS')),

  -- Off until a system administrator turns it on. The endpoints check this on
  -- every call rather than at sign-in, so switching it off takes effect at once
  -- instead of whenever the leader's token happens to expire.
  enabled          BOOLEAN     NOT NULL DEFAULT FALSE,

  -- The highest clearance this institution's leaders may grant. Capped again in
  -- code by the granting leader's own clearance.
  max_clearance    TEXT        NOT NULL DEFAULT 'UNCLASSIFIED'
                     CHECK (max_clearance IN (
                       'UNCLASSIFIED','CONFIDENTIAL','SECRET','TOP_SECRET'
                     )),

  -- Who granted it, kept denormalised: the audit answer to "who opened this
  -- door" must survive the granting administrator's account being deleted.
  granted_by       UUID        REFERENCES public.users(id) ON DELETE SET NULL,
  granted_by_name  TEXT,
  granted_by_badge TEXT,
  granted_at       TIMESTAMPTZ,

  -- Free text from the administrator: why this institution was trusted with it.
  note             TEXT,

  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.institution_account_delegations IS
  'Per-institution grant letting that institution''s leaders open accounts for their own members. Disabled by default.';
COMMENT ON COLUMN public.institution_account_delegations.max_clearance IS
  'Institution ceiling. The granting leader''s own clearance is a second ceiling, applied in code; the lower of the two wins.';

-- ── Seed one row per institution, disabled ───────────────────────────────────
--
-- The five services that command their own personnel, and only those.
--
-- VILLAGE_LEADER holds the most restricted permission set in the system and has
-- no members to enrol. SYSTEM is not a service anyone commands. INTERNATIONAL is
-- absent because the INTERPOL liaison is deliberately shaped as a registrar
-- rather than a commander (see INTERPOL_OFFICER in Rbac.java) — giving that post
-- staff-enrolment powers, even switched off, would contradict the role it was
-- designed as. Adding it later is one row here and one line in the matrix.

INSERT INTO public.institution_account_delegations (institution, enabled, max_clearance)
VALUES
  ('NISS', FALSE, 'UNCLASSIFIED'),
  ('RNP',  FALSE, 'UNCLASSIFIED'),
  ('RIB',  FALSE, 'UNCLASSIFIED'),
  ('RDF',  FALSE, 'UNCLASSIFIED'),
  ('RCS',  FALSE, 'UNCLASSIFIED')
ON CONFLICT (institution) DO NOTHING;

-- ── Record who created each account ──────────────────────────────────────────
--
-- Until now an account carried no trace of who opened it. That was survivable
-- while only the system administrator could, because the audit log named the
-- one actor who ever did it. Once leaders can enrol their own members, "which
-- commander enrolled this officer" becomes a question asked of the account
-- itself — typically while the audit log is being searched for something else.
--
-- Denormalised alongside the id for the same reason as above: the answer must
-- outlive the creator's account.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS created_by       UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by_name  TEXT,
  ADD COLUMN IF NOT EXISTS created_by_badge TEXT;

CREATE INDEX IF NOT EXISTS idx_users_created_by
  ON public.users(created_by) WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_institution_active
  ON public.users(institution, active);
