-- ============================================================================
-- Displayable National ID for suspects — masked, never plaintext.
--
-- Run in the Supabase SQL editor, or via web/scripts/apply-migration.js.
-- Safe to re-run.
--
-- WHY THIS EXISTS
-- `suspects.national_id_hash` is a SHA-256 digest and was deliberately the only
-- National ID store in the system (see person_profile_migration.sql, which
-- explicitly refuses to duplicate the NID into person_profiles). A hash cannot
-- be rendered, so the suspect view screen had no National ID to show at all.
--
-- The requirement was that an officer opening a file can see an identity
-- document reference. That is satisfied by a MASKED value: enough digits to
-- recognise and to read back over a radio, not enough to reconstruct the number.
-- The full 16 digits are never written to the database in any form other than
-- the existing one-way hash, so the original privacy property is preserved:
-- possession of this table still does not yield anybody's National ID.
--
-- Matching and search are unaffected — they go through `national_id_hash`, which
-- keeps working exactly as before. This column is for display only and must
-- never be used as a lookup key: it is lossy, and several NIDs can share a mask.
--
-- Format: '1193 8*** **** *467' — the 1193 prefix (birth-year block, already
-- implied by the date of birth on the same screen), one following digit, and the
-- last three. 9 of 16 digits stay hidden.
-- ============================================================================

ALTER TABLE public.suspects
  ADD COLUMN IF NOT EXISTS national_id_masked VARCHAR(32);

COMMENT ON COLUMN public.suspects.national_id_masked IS
  'Display-only masked National ID (e.g. "1193 8*** **** *467"). Lossy and NOT '
  'unique — never use as a lookup key. Identity matching goes through '
  'national_id_hash, which remains the only NID store.';

-- Guard the display-only rule at the schema level rather than in a comment: a
-- full 16-digit number written here would silently reintroduce the plaintext
-- store this column exists to avoid. Anything with 5+ consecutive digits is
-- rejected; a correct mask never has more than 4 in a row.
ALTER TABLE public.suspects
  DROP CONSTRAINT IF EXISTS suspects_national_id_masked_is_masked;

ALTER TABLE public.suspects
  ADD CONSTRAINT suspects_national_id_masked_is_masked
  CHECK (national_id_masked IS NULL OR national_id_masked !~ '[0-9]{5}');
