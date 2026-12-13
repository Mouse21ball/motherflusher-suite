// ─── Route inventory (P2 fix 22) ──────────────────────────────────────────────
// Lists every `app.<method>("<path>", <middleware…>, handler)` registration in
// server/routes.ts, in registration order, with the middleware named before the
// handler. A call `registerXRoutes(app)` whose function lives in server/api/*.ts
// is expanded IN PLACE, so moving a block of routes into a module produces the
// identical list only if the move kept every route, its middleware and its
// position. tests/p2Fix22RouteSplit.test.ts compares this against the snapshot
// taken from the pre-split file.
//
//   npx tsx script/route-inventory.ts            → print the inventory
//   npx tsx script/route-inventory.ts --write    → rewrite the snapshot (only when
//                                                  a route is deliberately changed)

import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export interface RouteEntry { method: string; path: string; middleware: string[] }

const ROUTE_RE = /\bapp\.(get|post|put|patch|delete)\(\s*(["'`])([^"'`]+)\2\s*,/g;
const REGISTER_CALL_RE = /\b(register[A-Z]\w*Routes)\(\s*app\b/g;
const IDENT_RE = /^[A-Za-z_$][\w$]*(\(\s*\))?$/;

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));
}

/** Middleware identifiers between the path and the inline handler. */
function middlewareAfter(src: string, from: number): string[] {
  const rest = src.slice(from, from + 400);
  const handlerAt = rest.search(/(async\s*)?\(\s*(req|_req)\b|(async\s+)?function\b/);
  const segment = handlerAt >= 0 ? rest.slice(0, handlerAt) : rest.slice(0, rest.indexOf(")"));
  return segment.split(",").map(s => s.trim()).filter(s => s.length > 0 && IDENT_RE.test(s));
}

function moduleFunctions(apiDir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(apiDir)) return out;
  for (const f of readdirSync(apiDir)) {
    if (!f.endsWith(".ts")) continue;
    const src = stripComments(readFileSync(join(apiDir, f), "utf8"));
    const re = /export\s+function\s+(register[A-Z]\w*Routes)\s*\(/g;
    const starts: { name: string; at: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) starts.push({ name: m[1], at: m.index });
    starts.forEach((s, i) => out.set(s.name, src.slice(s.at, starts[i + 1]?.at ?? src.length)));
  }
  return out;
}

function scan(src: string, modules: Map<string, string>, depth: number): RouteEntry[] {
  type Hit = { at: number; entries: RouteEntry[] };
  const hits: Hit[] = [];
  let m: RegExpExecArray | null;
  ROUTE_RE.lastIndex = 0;
  while ((m = ROUTE_RE.exec(src))) {
    hits.push({ at: m.index, entries: [{ method: m[1].toUpperCase(), path: m[3], middleware: middlewareAfter(src, m.index + m[0].length) }] });
  }
  if (depth < 3) {
    const calls: { at: number; name: string }[] = [];
    REGISTER_CALL_RE.lastIndex = 0;
    while ((m = REGISTER_CALL_RE.exec(src))) calls.push({ at: m.index, name: m[1] });
    for (const c of calls) {
      const body = modules.get(c.name);
      if (!body) continue;
      // Skip the function's own declaration line when scanning its module.
      if (src.slice(Math.max(0, c.at - 20), c.at).includes("function")) continue;
      hits.push({ at: c.at, entries: scan(body, modules, depth + 1) });
    }
  }
  return hits.sort((a, b) => a.at - b.at).flatMap(h => h.entries);
}

export function routeInventory(root = resolve(__dirname, "..")): RouteEntry[] {
  const routes = stripComments(readFileSync(join(root, "server/routes.ts"), "utf8"));
  return scan(routes, moduleFunctions(join(root, "server/api")), 0);
}

export const SNAPSHOT_PATH = "tests/fixtures/route-inventory.snapshot.json";

if (process.argv[1] && /route-inventory\.ts$/.test(process.argv[1])) {
  const root = resolve(__dirname, "..");
  const inv = routeInventory(root);
  if (process.argv.includes("--write")) {
    writeFileSync(join(root, SNAPSHOT_PATH), JSON.stringify(inv, null, 1) + "\n");
    console.log(`[route-inventory] wrote ${inv.length} routes to ${SNAPSHOT_PATH}`);
  } else {
    for (const r of inv) console.log(`${r.method.padEnd(6)} ${r.path}  [${r.middleware.join(", ")}]`);
    console.log(`${inv.length} routes`);
  }
}
