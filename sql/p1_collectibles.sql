-- Dot P1 retention — Collectibles (earn-only trophies).
-- Hand-run BEFORE deploying the build that awards/reads player_collectibles
-- (settlement hooks insert into it; deploying first would fail those inserts
-- — they are savepoint-guarded so hands still settle, but no trophies would
-- land and GET /api/collectibles would error). Run in BOTH production and
-- development so schemas match and Replit proposes no migration on publish.
-- Idempotent, additive only.
--
-- One row per player per collectible; the primary key is the idempotency
-- (award inserts are ON CONFLICT DO NOTHING). Catalog lives in
-- shared/collectibles.ts — no seed rows needed; existing players backfill
-- lazily on first GET /api/collectibles from their counters.

CREATE TABLE IF NOT EXISTS player_collectibles (
  player_id      text NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
  collectible_id text NOT NULL,
  earned_at      timestamp NOT NULL DEFAULT now(),
  CONSTRAINT player_collectibles_pkey PRIMARY KEY (player_id, collectible_id)
);

-- Verify (expect the table + its pkey index):
-- SELECT indexname FROM pg_indexes WHERE tablename = 'player_collectibles'
--  ORDER BY indexname;
