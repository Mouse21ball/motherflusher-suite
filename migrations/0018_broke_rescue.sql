-- Broke rescue (Phase 2 Batch 2): server tracks each player's last broke-rescue
-- grant so the 24h cooldown is enforced authoritatively, mirroring
-- last_hourly_reward_at. The grant itself is recorded in chip_transactions
-- (source = 'brokeRescue'), so no further bookkeeping table is needed.
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS last_rescue_claim_at timestamp;
-- No data change needed: existing players start with NULL (never claimed).
