-- ===========================================================================
-- 20260909_single_use_issued_password.sql
--
-- Make an issued password work exactly once.
--
-- The problem
-- -----------
-- Every account is opened with a password its holder did not choose: either the
-- standard temporary one (`Password@123`, the same string for every new account
-- and printed in the welcome letter) or one an administrator typed in. Until now
-- that credential kept working indefinitely. An operator who read the letter,
-- signed in, and never visited Settings left an account standing open on a
-- password that is written down in a mailbox — and, for the standard one, is
-- identical across the estate and known to anyone who has ever been enrolled.
--
-- The rule
-- --------
-- A password the holder did not choose is **consumed by its first successful
-- login**. It authenticates once; presenting it again is refused even though it
-- still verifies against the digest. The only way to keep the account usable is
-- to set your own password during that first session, which is what the welcome
-- letter already instructs and what the UI now forces before anything else.
--
-- A password the holder chose themselves is unaffected and reusable, as normal.
--
-- The two columns
-- ---------------
--   password_issued           TRUE from the moment an administrator sets the
--                             password (account creation or credentials reset);
--                             cleared the moment the holder changes it.
--   issued_password_used_at   Stamped on the first login that succeeds while the
--                             flag is set. Non-null with the flag still set is
--                             the "already used" state that login refuses.
--
-- Both together, never one alone:
--   (FALSE, NULL)      self-chosen password, unlimited use     ← normal state
--   (TRUE,  NULL)      issued, not yet used                    ← one login left
--   (TRUE,  <time>)    issued and spent                        ← refused
--
-- Why existing accounts default to FALSE
-- --------------------------------------
-- FALSE means "self-chosen, reusable". Backfilling TRUE would consume the
-- estate's entire set of live credentials at once: every operator still on an
-- administrator-issued password would be locked out on their next sign-in with
-- no warning and no self-service way back. The rule therefore applies from here
-- forward — to accounts created or reset after this migration. Existing accounts
-- come under it the first time their credentials are reset.
--
-- Re-runnable: both columns are IF NOT EXISTS and the index is too. No explicit
-- BEGIN — `scripts/apply-migration.js` runs the whole file in one transaction,
-- and a nested COMMIT here would close it early.
-- ===========================================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password_issued BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS issued_password_used_at TIMESTAMPTZ;

COMMENT ON COLUMN public.users.password_issued IS
  'TRUE while the account stands on a password an administrator set rather than '
  'one the holder chose. Cleared by a self-service password change.';

COMMENT ON COLUMN public.users.issued_password_used_at IS
  'When the issued password was first used to sign in. Non-null while '
  'password_issued is TRUE means the credential is spent and login refuses it.';

-- Answers "which accounts are sitting on an unused issued credential", which is
-- the list an administrator chases after a batch enrolment. Partial, because the
-- settled majority (FALSE, NULL) is never the subject of the question.
CREATE INDEX IF NOT EXISTS idx_users_issued_credential_pending
    ON public.users (created_at)
 WHERE password_issued AND issued_password_used_at IS NULL;
