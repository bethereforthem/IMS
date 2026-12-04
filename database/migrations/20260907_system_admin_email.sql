-- ===========================================================================
-- 20260907_system_admin_email.sql
--
-- Give the estate's system administrator (SYS-ADM-001) a real, deliverable
-- mailbox: davidkayigamba2@gmail.com.
--
-- Why this is two statements and not one
-- --------------------------------------
-- `users.email` is UNIQUE, and that address was already held by NISS-DIR-01
-- (Kayigamba David) — the same person's operational director account. A single
-- UPDATE would fail on users_email_key. NISS-DIR-01 is therefore moved to a
-- **plus-alias of the same inbox** first: Gmail delivers `+niss` to the same
-- mailbox, so that account keeps receiving its own mail (OTP, notifications)
-- while the bare address frees up for the administrator.
--
-- This matters now because account creation e-mails the new operator their
-- temporary credentials. The sender is the administrator's account, and an
-- administrator whose own address is a placeholder (`sysadmin@rcims.gov.rw`
-- resolves nowhere) cannot receive the bounce, the reply, or their own reset.
--
-- Re-runnable: both statements are keyed on the badge number and are no-ops
-- once applied. No explicit BEGIN — `scripts/apply-migration.js` already runs
-- the whole file in one transaction, and a nested COMMIT here would close it
-- early.
-- ===========================================================================

-- 1. Free the address. Ordered first — the UNIQUE index is checked per
--    statement, so the administrator's update below would fail otherwise.
UPDATE public.users
   SET email      = 'davidkayigamba2+niss@gmail.com',
       updated_at = now()
 WHERE badge_number = 'NISS-DIR-01'
   AND email = 'davidkayigamba2@gmail.com';

-- 2. The estate administrator takes the bare address.
UPDATE public.users
   SET email      = 'davidkayigamba2@gmail.com',
       updated_at = now()
 WHERE badge_number = 'SYS-ADM-001';
