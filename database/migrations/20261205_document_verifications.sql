-- ===========================================================================
-- Document verification registry — the QR code printed on every exported PDF.
--
-- Each time an investigation report, intelligence report or custody record is
-- exported, the backend files one row here and hands back a random code. The
-- PDF prints that code as a QR pointing at the public page /verify/<code>.
-- Anyone holding the paper (a court clerk, a border officer, a partner agency)
-- can scan it and learn whether the system really issued that document, when,
-- by whom, and whether it has since been revoked.
--
-- WHAT THE PUBLIC PAGE MAY SHOW. These documents are classified, and the person
-- scanning is unauthenticated. So the registry stores only what identifies the
-- *document*, never what it says: type, reference number, issuing institution
-- and officer, time, and a SHA-256 fingerprint of the content. The title and
-- subject are deliberately not stored — a custody record's title is a person's
-- name, and a verifier does not need it to compare a fingerprint.
--
-- THE FINGERPRINT. The exporting client hashes a canonical form of the content
-- and the first 16 hex characters are printed on the page. The verifier
-- compares the printed value with the one shown here: a document whose
-- fingerprint does not match has been reissued or altered.
--
-- The code is 80 random bits — it is the access token for the public lookup,
-- so it must not be guessable or enumerable.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.document_verifications (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{8,40}$'),
    doc_type        TEXT NOT NULL CHECK (doc_type IN
                        ('INVESTIGATION_REPORT', 'INTEL_REPORT', 'CUSTODY_RECORD')),
    reference       TEXT CHECK (length(reference) <= 120),
    classification  TEXT CHECK (length(classification) <= 40),
    content_hash    TEXT NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    page_count      INTEGER CHECK (page_count IS NULL OR page_count BETWEEN 1 AND 10000),

    issued_by       UUID REFERENCES public.users(id) ON DELETE SET NULL,
    issued_by_name  TEXT,
    issued_by_badge TEXT,
    institution     TEXT,
    issued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

    revoked_at      TIMESTAMPTZ,
    revoked_by      UUID REFERENCES public.users(id) ON DELETE SET NULL,
    revoked_reason  TEXT CHECK (revoked_reason IS NULL OR length(revoked_reason) <= 500),

    -- Every public scan, counted. A document scanned hundreds of times is
    -- circulating further than it should, and that is worth seeing.
    scan_count      INTEGER NOT NULL DEFAULT 0,
    last_scanned_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_docver_reference ON public.document_verifications (reference);
CREATE INDEX IF NOT EXISTS idx_docver_issued_by ON public.document_verifications (issued_by, issued_at DESC);

-- The backend is the only reader and writer; keep the Supabase REST roles out.
ALTER TABLE public.document_verifications ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.document_verifications FROM %I', r);
    END IF;
  END LOOP;
END $$;
