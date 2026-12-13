-- P0 fixes 2 + 3 — run BEFORE deploying the P0 build. Hand-run, production console.
-- Idempotent: safe to re-run. Additive only: no existing table is altered.
BEGIN;

CREATE TABLE IF NOT EXISTS subscription_period_credits (
  credit_key      text      PRIMARY KEY,
  subscription_id text      NOT NULL REFERENCES subscriptions(id),
  player_id       text      NOT NULL REFERENCES player_profiles(id),
  stripes_granted integer   NOT NULL,
  created_at      timestamp without time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS subscription_period_credits_sub_idx
  ON subscription_period_credits (subscription_id);

COMMIT;

-- Verify (expect 1 row, 5 columns):
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
--  WHERE table_name = 'subscription_period_credits' ORDER BY ordinal_position;

-- Rollback (only if the P0 build is rolled back AND the table is empty):
-- DROP TABLE subscription_period_credits;
