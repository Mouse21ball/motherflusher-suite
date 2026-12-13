-- Dot P0 WS3 — tutorial completion persistence.
-- Hand-run BEFORE deploying the build that selects tutorials_completed
-- (getPlayerProfile selects all profile columns; deploying first breaks
-- profile reads). Run in BOTH production and development so schemas match
-- and Replit proposes no migration on publish. Idempotent, additive only.

ALTER TABLE player_profiles
  ADD COLUMN IF NOT EXISTS tutorials_completed jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Verify (expect 1 row, jsonb, default '[]'::jsonb):
-- SELECT column_name, data_type, column_default FROM information_schema.columns
--  WHERE table_name = 'player_profiles' AND column_name = 'tutorials_completed';
