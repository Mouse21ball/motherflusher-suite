// P1 fix 20 — schema hygiene: code and production agree; no DDL at boot.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import * as schema from "../shared/schema";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("P1 fix 20 — schema hygiene", () => {
  it("the legacy users table is gone from the model", () => {
    expect((schema as any).users).toBeUndefined();
    expect(read("server/storage.ts")).not.toMatch(/\bcreateUser\(|\bgetUserByUsername\(/);
  });

  it("model declares the new constraints and index the SQL creates", () => {
    const src = read("shared/schema.ts");
    for (const name of ["player_profiles_chip_balance_nonneg", "player_profiles_stripes_nonneg",
                        "crews_chip_bank_nonneg", "hand_xp_awards_pkey", "chip_tx_source_created_idx"]) {
      expect(src).toContain(name);
      expect(read("sql/p1_002_schema_hygiene.sql")).toContain(name);
    }
    expect(src).not.toContain('uniqueIndex("hand_xp_awards_unique")');
  });

  it("CHECKs are added NOT VALID then validated, behind a preflight", () => {
    const sql = read("sql/p1_002_schema_hygiene.sql");
    expect(sql.indexOf("STEP 1")).toBeLessThan(sql.indexOf("NOT VALID"));
    expect(sql.match(/NOT VALID/g)?.length).toBe(3);
    expect(sql.match(/VALIDATE CONSTRAINT/g)?.length).toBe(3);
    expect(sql).toMatch(/CREATE INDEX CONCURRENTLY IF NOT EXISTS chip_tx_source_created_idx/);
    expect(sql).not.toMatch(/^\s*BEGIN;/m);   // CONCURRENTLY cannot run inside a transaction
  });

  it("the server runs no DDL at boot", () => {
    expect(read("server/index.ts")).not.toMatch(/CREATE (TABLE|INDEX)/);
  });
});
