// ─── Load test: seed accounts into a STAGING database ────────────────────────
//   LT_DATABASE_URL=postgres://…staging… LT_ACCOUNTS=800 npx tsx script/loadtest/seed.ts
// Creates LT-#### profiles with 1,000,000 chips and a 2-day session each, and
// writes { profileId, sessionToken }[] to LT_ACCOUNTS_FILE (default
// /tmp/cgp-loadtest-accounts.json). Refuses anything that looks like production.
// Uses its own variable (LT_DATABASE_URL) so the workspace DATABASE_URL is never
// picked up by accident.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { assertStagingDatabase } from "./policy";

async function main() {
  const url = process.env.LT_DATABASE_URL;
  if (!url) throw new Error("LT_DATABASE_URL is required (a staging database, never production)");
  const count = Number(process.env.LT_ACCOUNTS ?? 400);
  const out = process.env.LT_ACCOUNTS_FILE ?? "/tmp/cgp-loadtest-accounts.json";

  const pool = new pg.Pool({ connectionString: url, max: 4 });
  try {
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM player_profiles WHERE display_name NOT LIKE 'LT-%'`,
    );
    assertStagingDatabase(Number(rows[0].n));

    const accounts: { profileId: string; sessionToken: string; name: string }[] = [];
    for (let i = 0; i < count; i++) {
      accounts.push({ profileId: randomUUID(), sessionToken: randomBytes(32).toString("hex"), name: `LT-${String(i).padStart(4, "0")}` });
    }
    const expires = new Date(Date.now() + 2 * 24 * 3600 * 1000);
    for (let i = 0; i < accounts.length; i += 200) {
      const batch = accounts.slice(i, i + 200);
      await pool.query(
        `INSERT INTO player_profiles (id, display_name, chip_balance)
         SELECT * FROM unnest($1::text[], $2::text[], $3::int[])`,
        [batch.map(a => a.profileId), batch.map(a => a.name), batch.map(() => 1_000_000)],
      );
      await pool.query(
        `INSERT INTO sessions (token, player_id, expires_at)
         SELECT * FROM unnest($1::text[], $2::text[], $3::timestamp[])`,
        // The server stores sha256(token) (storage.tokenKey); clients send the raw token.
        [batch.map(a => createHash("sha256").update(a.sessionToken).digest("hex")), batch.map(a => a.profileId), batch.map(() => expires)],
      );
    }
    writeFileSync(out, JSON.stringify(accounts));
    console.log(`[lt-seed] created ${accounts.length} accounts → ${out}`);
    console.log(`[lt-seed] cleanup: DELETE FROM player_profiles WHERE display_name LIKE 'LT-%';  (sessions cascade)`);
  } finally {
    await pool.end();
  }
}

main().catch(err => { console.error(`[lt-seed] ${err.message}`); process.exit(1); });
