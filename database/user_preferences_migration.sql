-- ============================================================================
-- user_preferences — per-account UI preferences (theme first)
--
-- Run in the Supabase SQL editor. Additive only: creates one table, alters
-- nothing existing.
--
-- Why a side table rather than columns on `users`
-- -----------------------------------------------
-- `users` is the identity spine that dozens of API routes select from, and
-- several of them return the row more or less verbatim. Widening it changes
-- those response shapes. A 1:1 side table keyed by user_id keeps preferences
-- out of every existing payload — the same reasoning behind person_profiles.
--
-- The application degrades gracefully if this migration has NOT been run:
-- GET /api/v1/me/preferences reports { persisted: false } and the theme falls
-- back to per-user localStorage, which already survives logout and browser
-- restart. Applying this adds cross-device sync on top.
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_preferences (
    user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

    -- 'light' | 'dark' | 'system'. Constrained rather than an enum so adding a
    -- future option is a single ALTER instead of an enum migration.
    theme       TEXT NOT NULL DEFAULT 'dark'
                CHECK (theme IN ('light', 'dark', 'system')),

    -- Room for later UI preferences without another migration.
    settings    JSONB NOT NULL DEFAULT '{}'::jsonb,

    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  user_preferences IS
    'Per-user UI preferences. Never security-relevant; readable and writable only by the owning account.';
COMMENT ON COLUMN user_preferences.theme IS
    'Appearance choice. "system" means follow the device colour scheme.';

-- Preferences are always fetched by the owner, one row at a time; the primary
-- key already serves that. No further indexes needed.

-- ---------------------------------------------------------------------------
-- Row level security
--
-- The application reaches Supabase with the service_role key and enforces
-- identity in withAuth, so these policies are defence in depth for any future
-- anon/authenticated client — service_role bypasses RLS regardless.
-- ---------------------------------------------------------------------------
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE tablename = 'user_preferences' AND policyname = 'own_preferences'
    ) THEN
        CREATE POLICY own_preferences ON user_preferences
            FOR ALL
            USING (user_id = auth.uid())
            WITH CHECK (user_id = auth.uid());
    END IF;
END $$;
