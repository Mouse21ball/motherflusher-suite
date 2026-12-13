-- Dot P1 retention — Mode Mastery per-mode win counters.
-- Hand-run BEFORE deploying the build that selects hands_won_* (profile
-- reads select all columns; deploying first breaks them). Run in BOTH
-- production and development so schemas match and Replit proposes no
-- migration on publish. Idempotent, additive only.
--
-- Badugi wins already exist as xp_badugis_won (incremented on every Badugi
-- hand win), so seed from it. Flushed Up / Box Chevy / Lady Luck had no
-- per-mode win counter; they start at 0 and accrue from deploy — mastery
-- levels for veterans in those modes initially reflect hands played, with
-- the win bonus building from here.

ALTER TABLE player_profiles
  ADD COLUMN IF NOT EXISTS hands_won_badugi     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hands_won_flushed_up integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hands_won_lady_luck  integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hands_won_box_chevy  integer NOT NULL DEFAULT 0;

-- Seed Badugi from the existing counter (only fills zeros, safe to re-run
-- before the new build starts incrementing; do not re-run after deploy).
UPDATE player_profiles
   SET hands_won_badugi = xp_badugis_won
 WHERE hands_won_badugi = 0 AND xp_badugis_won > 0;

-- Verify (expect 4 rows, integer, default 0):
-- SELECT column_name, data_type, column_default FROM information_schema.columns
--  WHERE table_name = 'player_profiles' AND column_name LIKE 'hands_won_%'
--  ORDER BY column_name;
