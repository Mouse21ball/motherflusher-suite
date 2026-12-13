#!/usr/bin/env node
// ─── Public-registry lockfile (P1 fix 15) ────────────────────────────────────
// Replit records package-lock.json "resolved" URLs on its private npm mirror
// (package-firewall.replit.local / .internal), which GitHub runners and
// Codemagic cannot reach. Rewrite those URLs to registry.npmjs.org in place so
// `npm ci` installs EXACTLY the locked tree everywhere; npm ci still verifies
// every tarball against the lockfile's integrity hashes.
// Used by .github/workflows/ci.yml and codemagic.yaml. Never commit the result.

const fs = require("node:fs");

const MIRROR_HOSTS = new Set(["package-firewall.replit.local", "package-firewall.replit.internal"]);

function rewriteLockfile(lock) {
  let replaced = 0;
  for (const entry of Object.values(lock.packages ?? {})) {
    if (!entry || !entry.resolved) continue;
    const url = new URL(entry.resolved);
    if (!MIRROR_HOSTS.has(url.hostname)) continue;
    if (!url.pathname.startsWith("/npm/")) throw new Error(`Unexpected registry path: ${url.pathname}`);
    entry.resolved = `https://registry.npmjs.org/${url.pathname.slice(5)}${url.search}`;
    replaced++;
  }
  return replaced;
}

module.exports = { rewriteLockfile };

if (require.main === module) {
  const file = process.argv[2] ?? "package-lock.json";
  const lock = JSON.parse(fs.readFileSync(file, "utf8"));
  const replaced = rewriteLockfile(lock);
  fs.writeFileSync(file, JSON.stringify(lock, null, 2) + "\n");
  console.log(`Using public npm tarballs for ${replaced} mirrored packages.`);
}
