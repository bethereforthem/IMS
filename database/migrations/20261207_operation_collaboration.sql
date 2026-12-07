-- ===========================================================================
-- Operations Planning Map — Collaboration (share links, invitations, collaborators)
-- Sentinel — National Intelligence Platform
-- Classification: RESTRICTED — Law Enforcement Use Only
--
-- WHAT THIS ADDS
--   operation_collaborators  named people given access to one plan, beyond the
--                            institutions that lead or take part in it
--   operation_invitations    an invitation to one person; they accept or decline
--   operation_share_links    a link + access key; a signed-in user who presents
--                            both becomes a collaborator
--
-- ACCESS RULES (enforced in OperationAccess.java, not here)
--   A collaborator still needs the role permission (ops:read to view, ops:plan
--   to edit) and clearance at or above the plan's classification. Collaboration
--   never grants lifecycle actions (submit, approve, activate...): those stay
--   with the institutions in the operation.
--
-- SECRETS
--   Neither the link token nor the access key is stored. The token is kept as a
--   SHA-256 digest (it is a lookup value with 256 bits of entropy); the key as a
--   BCrypt hash. Both are shown to the creator once.
--
-- APPLY
--   psql -h localhost -p 5433 -U postgres -d ims_db -f this-file. Re-runnable.
--   Requires 20261204_operations_map.sql.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.operation_share_links (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operation_id     UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    token_hash       TEXT NOT NULL UNIQUE,
    key_hash         TEXT NOT NULL,
    role             TEXT NOT NULL CHECK (role IN ('VIEWER', 'EDITOR')),
    label            TEXT,
    max_uses         INTEGER NOT NULL CHECK (max_uses BETWEEN 1 AND 100),
    use_count        INTEGER NOT NULL DEFAULT 0,
    failed_attempts  INTEGER NOT NULL DEFAULT 0,
    locked_until     TIMESTAMPTZ,
    expires_at       TIMESTAMPTZ NOT NULL,
    created_by       UUID NOT NULL REFERENCES public.users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at       TIMESTAMPTZ,
    revoked_by       UUID REFERENCES public.users(id),
    last_used_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_op_share_links_op ON public.operation_share_links (operation_id);

CREATE TABLE IF NOT EXISTS public.operation_collaborators (
    operation_id  UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    user_id       UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    role          TEXT NOT NULL CHECK (role IN ('VIEWER', 'EDITOR')),
    via           TEXT NOT NULL CHECK (via IN ('INVITE', 'LINK')),
    link_id       UUID REFERENCES public.operation_share_links(id) ON DELETE SET NULL,
    added_by      UUID REFERENCES public.users(id),
    added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (operation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_op_collaborators_user ON public.operation_collaborators (user_id);

CREATE TABLE IF NOT EXISTS public.operation_invitations (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operation_id  UUID NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
    invitee_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    role          TEXT NOT NULL CHECK (role IN ('VIEWER', 'EDITOR')),
    message       TEXT,
    status        TEXT NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED')),
    invited_by    UUID NOT NULL REFERENCES public.users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at    TIMESTAMPTZ NOT NULL,
    responded_at  TIMESTAMPTZ
);
-- One open invitation per person per plan; re-inviting replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_op_invitation_pending
    ON public.operation_invitations (operation_id, invitee_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_op_invitations_invitee
    ON public.operation_invitations (invitee_id) WHERE status = 'PENDING';

-- Same lock-down as the other operations tables: the backend is the only reader.
ALTER TABLE public.operation_share_links   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_collaborators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_invitations   ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.operation_share_links, public.operation_collaborators, '
                     'public.operation_invitations FROM %I', r);
    END IF;
  END LOOP;
END $$;
