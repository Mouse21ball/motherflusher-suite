-- P1 fix 13 — run BEFORE deploying the P1 build. Hand-run, production console.
-- Idempotent. Additive only.
BEGIN;

CREATE TABLE IF NOT EXISTS pubsub_processed_messages (
  message_id    text PRIMARY KEY,
  subscription  text NOT NULL,
  processed_at  timestamp without time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pubsub_processed_messages_processed_idx
  ON pubsub_processed_messages (processed_at);

COMMIT;

-- Verify (expect 3 rows):
-- SELECT column_name, data_type FROM information_schema.columns
--  WHERE table_name = 'pubsub_processed_messages' ORDER BY ordinal_position;
