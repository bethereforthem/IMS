-- ============================================================================
-- P11 — Multi-modal identity verification
--
-- Additive and re-runnable. Paste into the Supabase SQL editor BY HAND; writing
-- this file does not apply it.
--
-- Two things are added:
--   1. person_face_embeddings — the face-matching corpus.
--   2. nid_verifications is GENERALISED in place into the log of every identity
--      verification attempt, whatever method was used.
--
-- Nothing is dropped and no existing column changes meaning, so the migration is
-- safe to apply while the current build is running.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. person_face_embeddings — one embedding per stored FACE image
--
-- WHY NOT pgvector.
-- schema.sql declares `suspects.face_embedding vector(512)` and an ivfflat
-- index, but that file was never the live schema; supabase_migration.sql omits
-- the column with the note "enable pgvector in Supabase then add manually", and
-- a probe of the live database on 2026-08-30 confirms `suspects.face_embedding`
-- does not exist and the extension is not enabled. Requiring it here would make
-- P11 undeployable until somebody with dashboard access enables an extension.
--
-- So the embedding is a plain REAL[]. At the current corpus size the matcher
-- reads every embedding and scores them in Java, which is the right shape for
-- hundreds or low thousands of faces and the wrong one for a million. The
-- upgrade path is written down at the bottom of this file rather than left to
-- be rediscovered.
--
-- WHY A SEPARATE TABLE, not a column on person_media.
-- An embedding is derived data with a model version attached. When the model is
-- replaced every embedding must be recomputed while the images stay untouched,
-- and one image can legitimately carry an embedding per model during a
-- migration. A column would force a rewrite of the media table to change model.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.person_face_embeddings (
  id              UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),

  -- The image this was computed from. CASCADE because an embedding without its
  -- source image is not evidence of anything — deleting the photograph must
  -- delete the biometric derived from it, which is also what Law No. 058/2021
  -- erasure requires.
  media_id        UUID          NOT NULL REFERENCES public.person_media(id) ON DELETE CASCADE,

  -- Denormalised from person_media so the matcher can score the whole corpus
  -- without a join, and so a candidate can be attributed without a second read.
  suspect_id      UUID          NOT NULL REFERENCES public.suspects(id) ON DELETE CASCADE,

  -- The model that produced it, and the length it produced. Two embeddings from
  -- different models are not comparable, and a matcher that assumed they were
  -- would return confident nonsense. The matcher filters on both.
  model           VARCHAR(60)   NOT NULL,
  dimension       INTEGER       NOT NULL,

  -- L2-normalised float vector. Normalised on write so that the matcher's
  -- cosine similarity is a dot product and cannot be skewed by a client that
  -- sent an unnormalised vector.
  embedding       REAL[]        NOT NULL,

  -- Where the vector was computed. Extraction happens on the capture device or
  -- at the edge node; the server never runs a model. Recording which one lets a
  -- bad extractor build be traced through its embeddings.
  capture_source  media_capture_source NOT NULL DEFAULT 'MOBILE_CAMERA',
  extracted_by    UUID          REFERENCES public.users(id),

  -- Inherited from the subject at write time, same rule as person_media: an
  -- officer who may not read a person's file may not match against their face.
  clearance_level clearance_level NOT NULL DEFAULT 'CONFIDENTIAL',

  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  -- One embedding per image per model. Re-extracting with the same model
  -- replaces rather than accumulates.
  CONSTRAINT person_face_embeddings_media_model_key UNIQUE (media_id, model),

  -- A vector of the wrong length is a bug in the extractor, and storing it would
  -- silently poison every future match. Refuse it at the boundary.
  CONSTRAINT person_face_embeddings_dimension_check
    CHECK (dimension > 0 AND array_length(embedding, 1) = dimension)
);

CREATE INDEX IF NOT EXISTS idx_face_emb_suspect
  ON public.person_face_embeddings(suspect_id);
CREATE INDEX IF NOT EXISTS idx_face_emb_model
  ON public.person_face_embeddings(model, dimension);
CREATE INDEX IF NOT EXISTS idx_face_emb_clearance
  ON public.person_face_embeddings(clearance_level);

COMMENT ON TABLE public.person_face_embeddings IS
  'Face-match corpus (P11). Derived from person_media FACE images. Never returned '
  'to a client: a client holding embeddings can match offline, against everyone, '
  'forever.';


-- ----------------------------------------------------------------------------
-- 2. nid_verifications, generalised
--
-- The table already logs NID checks with officer, GPS, outcome and the linked
-- suspect. P11 needs the same log for five methods rather than two, so it is
-- widened rather than replaced — the existing rows, readers and indexes stay
-- valid and no reader has to learn a second table.
--
-- `method` (the nid_method enum, NID_SCAN | NID_MANUAL) is DELIBERATELY LEFT
-- ALONE. `ALTER TYPE ... ADD VALUE` cannot be used in the same transaction that
-- then writes the new value, and the Supabase editor's batching makes that a
-- trap rather than a rule. `verification_method` below carries the real method
-- under a CHECK constraint; `method` keeps being populated with the closest
-- legacy value so anything already reading it keeps working.
-- ----------------------------------------------------------------------------

ALTER TABLE public.nid_verifications
  ADD COLUMN IF NOT EXISTS verification_method  TEXT,
  ADD COLUMN IF NOT EXISTS confidence           DECIMAL(5,4),
  ADD COLUMN IF NOT EXISTS candidate_count      INTEGER,
  ADD COLUMN IF NOT EXISTS confirmed_by         UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS confirmed_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS device_type          TEXT,
  ADD COLUMN IF NOT EXISTS actor_institution    TEXT,
  ADD COLUMN IF NOT EXISTS outcome              TEXT;

-- Backfill before the constraint, so an existing row cannot fail it.
UPDATE public.nid_verifications
   SET verification_method = CASE method::text
                               WHEN 'NID_SCAN' THEN 'ID_SCAN'
                               ELSE 'MANUAL_ID'
                             END
 WHERE verification_method IS NULL;

UPDATE public.nid_verifications
   SET outcome = CASE WHEN suspect_id_linked IS NULL THEN 'NO_MATCH' ELSE 'RESOLVED' END
 WHERE outcome IS NULL;

DO $$ BEGIN
  ALTER TABLE public.nid_verifications
    ADD CONSTRAINT nid_verifications_method_check
    CHECK (verification_method IN
      ('ID_SCAN','PASSPORT_SCAN','MANUAL_ID','FACE_SCAN','NAME_SEARCH','PHONE_SEARCH'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.nid_verifications
    ADD CONSTRAINT nid_verifications_outcome_check
    CHECK (outcome IN ('RESOLVED','NO_MATCH','CANDIDATES','AMBIGUOUS','REFUSED'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A face scan, a name search and a phone search have no National ID to hash.
-- The column was NOT NULL because the table only ever logged NID checks.
ALTER TABLE public.nid_verifications
  ALTER COLUMN national_id_hash DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_nid_verif_method
  ON public.nid_verifications(verification_method, verified_at DESC);

COMMENT ON COLUMN public.nid_verifications.national_id_hash IS
  'SHA-256 of the digits-only National ID, or NULL for methods that carry no ID. '
  'The plaintext is never stored — including when it came out of OCR, where it is '
  'hashed before the extraction result reaches any store, log or error message.';

COMMENT ON COLUMN public.nid_verifications.confidence IS
  'Face-match cosine similarity, 0-1. NULL for deterministic methods, which are '
  'either an exact match or no match and have no meaningful confidence.';

COMMENT ON COLUMN public.nid_verifications.confirmed_by IS
  'A face match is advisory. This is the officer who confirmed a candidate is the '
  'person in front of them — the confirmation is the record, not the match.';


-- ----------------------------------------------------------------------------
-- 3. Document scans must not store a plaintext National ID
--
-- border_verifications.doc_number and .raw_ocr_text were designed for passports,
-- where the schema permits plaintext. A NATIONAL_ID scan puts the sixteen digits
-- in both — the exact thing global rule 4 forbids, and the OCR dump puts them
-- there a second time in free text.
--
-- The application now hashes on the way in for NATIONAL_ID documents and stores
-- no OCR dump for them. This comment is the record of why those columns are
-- masked for one doc_type and not another.
--
-- A probe of the live table on 2026-08-30 found NO NATIONAL_ID rows carrying a
-- doc_number, so there is nothing to remediate. Should that stop being true, the
-- statement to run is in section 5.
-- ----------------------------------------------------------------------------

COMMENT ON COLUMN public.border_verifications.doc_number IS
  'Passport and other document numbers in the clear. For doc_type = NATIONAL_ID '
  'this holds a masked form only — the digits are SHA-256''d into '
  'suspects.national_id_hash and never stored here.';

COMMENT ON COLUMN public.border_verifications.raw_ocr_text IS
  'Raw OCR dump, for audit of a scan that went wrong. NEVER populated for '
  'doc_type = NATIONAL_ID: the dump contains the sixteen digits in free text and '
  'no redaction of an unstructured field can be trusted to have caught them.';


-- ----------------------------------------------------------------------------
-- 4. Verification
-- ----------------------------------------------------------------------------
-- SELECT count(*) FROM public.person_face_embeddings;
-- SELECT verification_method, count(*) FROM public.nid_verifications GROUP BY 1;
-- SELECT is_nullable FROM information_schema.columns
--  WHERE table_name = 'nid_verifications' AND column_name = 'national_id_hash';


-- ----------------------------------------------------------------------------
-- 5. Not run automatically — the two statements someone may eventually need
-- ----------------------------------------------------------------------------
--
-- (a) Remediating historical plaintext National IDs in border_verifications,
--     if any appear. Irreversible; the digits are gone afterwards.
--
--     UPDATE public.border_verifications
--        SET doc_number = '••••' || right(regexp_replace(doc_number, '\D', '', 'g'), 4),
--            raw_ocr_text = NULL
--      WHERE doc_type = 'NATIONAL_ID'
--        AND doc_number ~ '^\d{8,}$';
--
-- (b) Moving the face corpus to pgvector, once the extension is enabled and the
--     corpus outgrows a full scan. The matcher's threshold and its
--     advisory-only contract do not change — only where the arithmetic happens.
--
--     CREATE EXTENSION IF NOT EXISTS vector;
--     ALTER TABLE public.person_face_embeddings ADD COLUMN embedding_v vector(512);
--     UPDATE public.person_face_embeddings SET embedding_v = embedding::vector;
--     CREATE INDEX ON public.person_face_embeddings
--       USING ivfflat (embedding_v vector_cosine_ops) WITH (lists = 100);
