// P2 fix 25 — shared/schema.ts must describe the database production actually has.
// Runs only with DATABASE_URL (CI builds that database from sql/schema.sql, a
// schema-only dump of production). It catches the failure the hand-run-ALTER
// rule invites: code that expects a column production never received.
import { describe, it, expect, afterAll } from "vitest";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import pg from "pg";
import * as schema from "../shared/schema";

// Tables production has on purpose that the app does not model. Each entry needs a reason.
const UNMODELLED_TABLES_ALLOWED: Record<string, string> = {};

describe.skipIf(!process.env.DATABASE_URL)("P2 fix 25 — schema matches production", () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  afterAll(() => pool.end());

  const models = Object.values(schema)
    .filter((v): v is PgTable => is(v, PgTable))
    .map(t => getTableConfig(t))
    .filter(c => (c.schema ?? "public") === "public");

  async function dbColumns() {
    const { rows } = await pool.query<{ table_name: string; column_name: string; is_nullable: string; column_default: string | null }>(
      `SELECT table_name, column_name, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = 'public'`,
    );
    const byTable = new Map<string, Map<string, { nullable: boolean; hasDefault: boolean }>>();
    for (const r of rows) {
      if (!byTable.has(r.table_name)) byTable.set(r.table_name, new Map());
      byTable.get(r.table_name)!.set(r.column_name, { nullable: r.is_nullable === "YES", hasDefault: r.column_default !== null });
    }
    return byTable;
  }

  it("every modelled table and column exists in production", async () => {
    const db = await dbColumns();
    const missing: string[] = [];
    for (const t of models) {
      const cols = db.get(t.name);
      if (!cols) { missing.push(`table ${t.name}`); continue; }
      for (const c of t.columns) if (!cols.has(c.name)) missing.push(`column ${t.name}.${c.name}`);
    }
    expect(missing, "model expects these; production lacks them (a hand-run ALTER was skipped?)").toEqual([]);
  });

  it("NOT NULL agrees for every modelled column", async () => {
    const db = await dbColumns();
    const mismatched: string[] = [];
    for (const t of models) {
      const cols = db.get(t.name);
      if (!cols) continue;
      for (const c of t.columns) {
        const live = cols.get(c.name);
        if (live && live.nullable === c.notNull) {
          mismatched.push(`${t.name}.${c.name}: model ${c.notNull ? "NOT NULL" : "nullable"}, production ${live.nullable ? "nullable" : "NOT NULL"}`);
        }
      }
    }
    expect(mismatched).toEqual([]);
  });

  it("production has no NOT NULL column without a default that the app cannot write", async () => {
    const db = await dbColumns();
    const modelled = new Map(models.map(t => [t.name, new Set(t.columns.map(c => c.name))]));
    const blockers: string[] = [];
    for (const [table, cols] of db) {
      const known = modelled.get(table);
      if (!known) continue;
      for (const [name, c] of cols) if (!known.has(name) && !c.nullable && !c.hasDefault) blockers.push(`${table}.${name}`);
    }
    expect(blockers, "inserts from the app would fail on these").toEqual([]);
  });

  it("every production table is modelled (or allow-listed with a reason)", async () => {
    const db = await dbColumns();
    const modelled = new Set(models.map(t => t.name));
    const extra = [...db.keys()].filter(t => !modelled.has(t) && !(t in UNMODELLED_TABLES_ALLOWED)).sort();
    expect(extra).toEqual([]);
  });
});
