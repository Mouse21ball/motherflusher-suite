// P2 fix 23 — dead code stays dead.
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

const ROOT = resolve(__dirname, "..");
const require_ = createRequire(import.meta.url);
const { findDevChunks } = require_("../script/check-dist-no-dev-chunks.cjs") as { findDevChunks: (dir: string) => string[] };

function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe("P2 fix 23 — dead code", () => {
  it("the old shared hand evaluator is gone and nothing imports it", () => {
    expect(existsSync(join(ROOT, "shared/evaluator.ts"))).toBe(false);
    const importers = ["client/src", "server", "shared"]
      .flatMap(d => sourceFiles(join(ROOT, d)))
      .filter(f => /from\s+["'](@shared|\.\.?\/[^"']*shared)\/evaluator["']/.test(readFileSync(f, "utf8")));
    expect(importers).toEqual([]);
  });

  it("the prototype page's chunk is only importable in DEV", () => {
    const app = readFileSync(join(ROOT, "client/src/App.tsx"), "utf8");
    expect(app).toContain('import.meta.env.DEV ? lazyWithRetry(() => import("@/pages/ProtoUno")) : null');
    expect(app).not.toMatch(/^const ProtoUno = lazyWithRetry/m);
  });

  it("the deploy build rejects a bundled DEV-only chunk", () => {
    const dir = mkdtempSync(join(tmpdir(), "assets-"));
    writeFileSync(join(dir, "index-a1.js"), "");
    expect(findDevChunks(dir)).toEqual([]);
    writeFileSync(join(dir, "ProtoUno-b2.js"), "");
    expect(findDevChunks(dir)).toEqual(["ProtoUno-b2.js"]);
  });
});
