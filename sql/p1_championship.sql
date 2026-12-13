-- Dot P1 retention — Weekly Yard Championship daily points.
-- Hand-run BEFORE deploying the build that writes championship_daily
-- (settlement transactions insert into it; deploying first breaks hand
-- settlement). Run in BOTH production and development so schemas match
-- and Replit proposes no migration on publish. Idempotent, additive only.
--
-- One row per player per ET day; points stored already daily-capped.
-- Standings aggregate by week_key (Monday's ET date) — rollover is
-- key-computed, no cron or snapshot table.

CREATE TABLE IF NOT EXISTS championship_daily (
  week_key   text NOT NULL,
  day_key    text NOT NULL,
  player_id  text NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
  points     integer NOT NULL DEFAULT 0,
  hands      integer NOT NULL DEFAULT 0,
  wins       integer NOT NULL DEFAULT 0,
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT championship_daily_pkey PRIMARY KEY (day_key, player_id)
);

CREATE INDEX IF NOT EXISTS championship_daily_week_idx
  ON championship_daily (week_key);
CREATE INDEX IF NOT EXISTS championship_daily_player_idx
  ON championship_daily (player_id);

-- Verify (expect the table + 3 indexes incl. pkey):
-- SELECT indexname FROM pg_indexes WHERE tablename = 'championship_daily'
--  ORDER BY indexname;
