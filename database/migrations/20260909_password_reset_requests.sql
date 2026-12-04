-- ===========================================================================
-- Password reset requests — the locked-out operator's only self-service action.
--
-- An operator who has forgotten their password cannot be allowed to reset it,
-- because at the moment they ask, the system has no idea who they are. Everything
-- they type on the sign-in screen is unauthenticated assertion, and an attacker
-- who knows a badge number types exactly the same thing. A self-service reset
-- link e-mailed to the address on file would be the usual answer, and it is the
-- wrong one here: this system holds classified material, the mailbox is not
-- controlled by the institution, and a compromised inbox would become a complete
-- account takeover with no human ever looking at it.
--
-- So the request grants nothing. It files a ticket. A system administrator reads
-- it, satisfies themselves out of band that the person is who they claim to be —
-- the phone number is in the row precisely so they can ring it — and then, if
-- satisfied, performs the reset through the existing audited administrative path.
-- This table is the queue, not the mechanism.
--
-- EVERY FIELD BELOW IS SELF-REPORTED AND UNVERIFIED. That is not a defect, it is
-- the entire premise: an unauthenticated stranger is describing themselves. The
-- one column the system fills in is `matched_user_id`, and it exists so the
-- administrator can see whether the claim corresponds to a real account without
-- the claimant ever learning the answer.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.password_reset_requests (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- ── What the requester typed ─────────────────────────────────────────────
    -- Length-checked, not format-checked. A locked-out officer under stress
    -- typing their own name must not be argued with by a regex; the
    -- administrator is the validator here, and they are about to phone.
    full_name           TEXT NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 120),
    institution         TEXT NOT NULL CHECK (length(btrim(institution)) BETWEEN 2 AND 120),
    badge_number        TEXT NOT NULL CHECK (length(btrim(badge_number)) BETWEEN 3 AND 60),
    email               TEXT NOT NULL CHECK (length(btrim(email)) BETWEEN 5 AND 160
                                             AND position('@' IN email) > 1),
    phone               TEXT NOT NULL CHECK (length(btrim(phone)) BETWEEN 7 AND 40),

    -- ── What the server observed ─────────────────────────────────────────────
    -- Kept because a reset request is a security event in its own right: a burst
    -- of them from one address is someone working through badge numbers, and
    -- without these columns that is invisible.
    ip_address          TEXT,
    user_agent          TEXT,

    -- The account this badge actually belongs to, resolved at submission time, or
    -- NULL if no such badge exists.
    --
    -- ON DELETE SET NULL rather than CASCADE: if the account is later removed the
    -- request must survive as a record that somebody asked about it. Deleting the
    -- evidence along with the account is exactly backwards.
    --
    -- This is never returned to the requester under any circumstance. Echoing it
    -- back — even as a subtly different message — would turn this form into a
    -- badge-number oracle, which is a worse leak than the login screen's, because
    -- it needs no password guess to operate.
    matched_user_id     UUID REFERENCES public.users(id) ON DELETE SET NULL,

    requested_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- ── The administrator's disposition ──────────────────────────────────────
    -- HANDLED means "I dealt with this person", NOT "the password was reset".
    -- The reset itself happens through POST /admin/users/{id}/reset and is
    -- audited there. Conflating the two would let this table imply a credential
    -- change that never happened.
    status              TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'HANDLED', 'DISMISSED')),

    reviewed_by         UUID REFERENCES public.users(id),
    reviewed_at         TIMESTAMPTZ,
    review_note         TEXT CHECK (review_note IS NULL OR length(review_note) <= 2000),

    -- A decided request must carry a decider, and a pending one must not. Enforced
    -- here so no code path can leave a half-reviewed row.
    CONSTRAINT password_reset_review_complete CHECK (
        (status = 'PENDING'  AND reviewed_by IS NULL AND reviewed_at IS NULL)
        OR (status <> 'PENDING' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    )
);

-- The administrator's queue: outstanding requests, oldest first, because the
-- person who has been locked out longest is the one still unable to work.
CREATE INDEX IF NOT EXISTS idx_password_reset_requests_pending
    ON public.password_reset_requests (status, requested_at)
    WHERE status = 'PENDING';

-- "Has this badge asked before?" — a repeat request is either a genuine second
-- attempt or somebody probing, and the administrator needs to tell them apart.
CREATE INDEX IF NOT EXISTS idx_password_reset_requests_badge
    ON public.password_reset_requests (upper(btrim(badge_number)), requested_at DESC);

-- Backs the per-address flood check.
CREATE INDEX IF NOT EXISTS idx_password_reset_requests_source
    ON public.password_reset_requests (ip_address, requested_at DESC);

COMMENT ON TABLE public.password_reset_requests IS
    'Unauthenticated "I have forgotten my password" requests awaiting administrator '
    'review. Grants nothing on its own; every field except matched_user_id is '
    'self-reported and unverified.';
