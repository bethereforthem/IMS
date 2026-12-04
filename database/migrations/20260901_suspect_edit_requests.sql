-- ===========================================================================
-- Suspect edit requests — supervised amendment of a registry record.
--
-- A suspect file may only be amended by the officer who registered it, and the
-- amendment does not take effect when they save it: it is held here until a
-- supervisor of the same institution approves it. That is the whole point of the
-- table. The registry is the identity spine the rest of the system resolves
-- against, so an unreviewed edit to a name, a status or a threat level silently
-- rewrites what every other institution sees.
--
-- Nothing here duplicates `audit_log`. The audit trail records that a thing
-- happened; this table holds the *pending* change itself — the proposed values,
-- which have to survive until someone rules on them.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.suspect_edit_requests (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    suspect_id      UUID NOT NULL REFERENCES public.suspects(id) ON DELETE CASCADE,

    -- Who asked. Constrained to the registering officer in the service layer, not
    -- here: ownership is `suspects.created_by`, and a FK cannot express "equal to
    -- a column on the referenced row".
    requested_by    UUID NOT NULL REFERENCES public.users(id),
    requested_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- The "why". NOT NULL and length-checked because an amendment with no stated
    -- reason is exactly what this table exists to prevent.
    reason          TEXT NOT NULL CHECK (length(btrim(reason)) >= 10),

    -- { "field": { "from": <old>, "to": <new> } } — the old value is captured at
    -- request time so a reviewer can see what the officer believed they were
    -- changing, even if the record moved underneath them in the meantime.
    changes         JSONB NOT NULL CHECK (jsonb_typeof(changes) = 'object'
                                          AND changes <> '{}'::jsonb),

    status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')),

    decided_by      UUID REFERENCES public.users(id),
    decided_at      TIMESTAMPTZ,
    decision_note   TEXT,

    -- Set once the approved values have actually been written onto the suspect
    -- row. Distinct from status='APPROVED': approval is the decision, this is the
    -- effect, and a failure between the two must not look like success.
    applied         BOOLEAN NOT NULL DEFAULT FALSE,
    applied_at      TIMESTAMPTZ,

    -- A decision must carry a decider, and an undecided request must carry
    -- neither. Enforced here so no code path can leave a half-decided row.
    CONSTRAINT suspect_edit_decision_complete CHECK (
        (status = 'PENDING'  AND decided_by IS NULL AND decided_at IS NULL)
        OR (status <> 'PENDING' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
    ),
    CONSTRAINT suspect_edit_applied_only_when_approved CHECK (
        NOT applied OR (status = 'APPROVED' AND applied_at IS NOT NULL)
    )
);

-- The supervisor's queue: pending requests, oldest first.
CREATE INDEX IF NOT EXISTS idx_suspect_edit_requests_pending
    ON public.suspect_edit_requests (status, requested_at)
    WHERE status = 'PENDING';

-- "What have I asked for" and "what is outstanding on this file".
CREATE INDEX IF NOT EXISTS idx_suspect_edit_requests_requester
    ON public.suspect_edit_requests (requested_by, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_suspect_edit_requests_suspect
    ON public.suspect_edit_requests (suspect_id, requested_at DESC);

-- One open request per file. Two officers cannot queue conflicting amendments to
-- the same record, and a reviewer never has to work out which of several pending
-- versions is current.
CREATE UNIQUE INDEX IF NOT EXISTS uq_suspect_edit_requests_one_open
    ON public.suspect_edit_requests (suspect_id)
    WHERE status = 'PENDING';

COMMENT ON TABLE public.suspect_edit_requests IS
    'Pending amendments to suspect registry records, awaiting supervisor approval.';
