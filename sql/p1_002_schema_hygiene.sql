-- P1 fix 20 — schema hygiene. Hand-run in the production console, one STEP at a
-- time, in order. Every step is safe to re-run. Do NOT wrap the whole file in
-- one transaction: steps 3 and 6 use CONCURRENTLY, which cannot run inside one.
-- Can run before or after the P1 deploy, except where a step says otherwise.

-- ── STEP 1 — preflight (read-only). Every count must be 0 before step 2. ──────
SELECT
  (SELECT count(*) FROM player_profiles WHERE chip_balance < 0) AS negative_chip_balances,
  (SELECT count(*) FROM player_profiles WHERE stripes < 0)      AS negative_stripes,
  (SELECT count(*) FROM crews WHERE chip_bank < 0)              AS negative_crew_banks,
  (SELECT count(*) FROM users)                                  AS legacy_users_rows,
  (SELECT count(*) FROM (
     SELECT player_id, game_id, hand_id FROM hand_xp_awards
     GROUP BY 1, 2, 3 HAVING count(*) > 1) d)                  AS duplicate_xp_keys;
-- If legacy_users_rows > 0: STOP before step 7 and send me the count.
-- If any negative count > 0: STOP before step 2 and send me
--   SELECT id, chip_balance, stripes FROM player_profiles WHERE chip_balance < 0 OR stripes < 0;

-- ── STEP 2 — non-negative balances (instant: not-valid skips the scan) ────────
ALTER TABLE player_profiles DROP CONSTRAINT IF EXISTS player_profiles_chip_balance_nonneg;
ALTER TABLE player_profiles ADD CONSTRAINT player_profiles_chip_balance_nonneg CHECK (chip_balance >= 0) NOT VALID;
ALTER TABLE player_profiles DROP CONSTRAINT IF EXISTS player_profiles_stripes_nonneg;
ALTER TABLE player_profiles ADD CONSTRAINT player_profiles_stripes_nonneg CHECK (stripes >= 0) NOT VALID;
ALTER TABLE crews DROP CONSTRAINT IF EXISTS crews_chip_bank_nonneg;
ALTER TABLE crews ADD CONSTRAINT crews_chip_bank_nonneg CHECK (chip_bank >= 0) NOT VALID;
-- then validate existing rows (brief SHARE UPDATE EXCLUSIVE lock; writes continue):
ALTER TABLE player_profiles VALIDATE CONSTRAINT player_profiles_chip_balance_nonneg;
ALTER TABLE player_profiles VALIDATE CONSTRAINT player_profiles_stripes_nonneg;
ALTER TABLE crews VALIDATE CONSTRAINT crews_chip_bank_nonneg;
-- Emergency rollback if a code path is found that legitimately dips below 0:
--   ALTER TABLE player_profiles DROP CONSTRAINT player_profiles_chip_balance_nonneg;  (etc.)

-- ── STEP 3 — index for economy reports / float alerts (no write lock) ─────────
CREATE INDEX CONCURRENTLY IF NOT EXISTS chip_tx_source_created_idx
  ON chip_transactions (source, created_at);

-- ── STEP 4 — hand_xp_awards: promote the unique index to the primary key ──────
-- (instant: reuses the existing index; renames it to hand_xp_awards_pkey)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hand_xp_awards_pkey') THEN
    ALTER TABLE hand_xp_awards ADD CONSTRAINT hand_xp_awards_pkey PRIMARY KEY USING INDEX hand_xp_awards_unique;
  END IF;
END $$;

-- ── STEP 5 — drop the backup table from May (verify first) ────────────────────
-- SELECT count(*) FROM cosmetic_items_backup_20260524;   -- note the number, then:
DROP TABLE IF EXISTS cosmetic_items_backup_20260524;

-- ── STEP 6 — drop duplicate indexes (each duplicates a unique constraint) ─────
DROP INDEX CONCURRENTLY IF EXISTS idx_pt_token;       -- = purchase_transactions_purchase_token_key
DROP INDEX CONCURRENTLY IF EXISTS idx_crews_invite;   -- subsumed by crews_invite_code_key (global UNIQUE)

-- ── STEP 7 — drop the legacy users table (only if step 1 showed 0 rows) ───────
DROP TABLE IF EXISTS users;

-- ── STEP 8 — verify (read-only) ───────────────────────────────────────────────
SELECT conname, convalidated FROM pg_constraint
 WHERE conname IN ('player_profiles_chip_balance_nonneg','player_profiles_stripes_nonneg',
                   'crews_chip_bank_nonneg','hand_xp_awards_pkey');          -- 4 rows, all true
SELECT indexname FROM pg_indexes
 WHERE indexname IN ('chip_tx_source_created_idx','idx_pt_token','idx_crews_invite','hand_xp_awards_unique');
                                                                             -- only chip_tx_source_created_idx
SELECT count(*) AS public_tables FROM information_schema.tables WHERE table_schema = 'public';
                                                                             -- 38 + 2 new (P0, P1) - 2 dropped = 38
