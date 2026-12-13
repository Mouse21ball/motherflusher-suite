#!/usr/bin/env node
// ─── Capacitor version lockstep (P1 fix 15) ──────────────────────────────────
// `npx cap sync` must run with a CLI of the same major version as the runtime
// packages, or native projects are generated for the wrong platform version.
// Fails the build (CI and Codemagic) when the INSTALLED majors differ.

const path = require("node:path");

const PACKAGES = ["@capacitor/cli", "@capacitor/core", "@capacitor/android", "@capacitor/ios"];

function majorOf(version) {
  const m = /^(\d+)\./.exec(String(version ?? ""));
  return m ? Number(m[1]) : null;
}

function checkCapacitorVersions(versions) {
  const majors = Object.entries(versions)
    .filter(([, v]) => v)
    .map(([name, v]) => [name, majorOf(v)]);
  const distinct = new Set(majors.map(([, m]) => m));
  return distinct.size <= 1
    ? { ok: true, message: `Capacitor packages aligned on major ${[...distinct][0]}` }
    : { ok: false, message: `Capacitor major versions differ: ${majors.map(([n, m]) => `${n}@${m}`).join(", ")}` };
}

module.exports = { checkCapacitorVersions, majorOf };

if (require.main === module) {
  const versions = {};
  for (const name of PACKAGES) {
    try { versions[name] = require(path.join(process.cwd(), "node_modules", name, "package.json")).version; }
    catch { versions[name] = null; }
  }
  const result = checkCapacitorVersions(versions);
  console.log(result.message);
  if (!result.ok) process.exit(1);
}
