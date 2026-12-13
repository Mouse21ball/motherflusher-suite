#!/usr/bin/env node
// P2 fix 23: fail the deploy build if a DEV-only page was bundled into production.
// Vite names lazy chunks after their module, e.g. dist/public/assets/ProtoUno-abc123.js.
const fs = require("node:fs");
const path = require("node:path");

const DEV_ONLY_CHUNKS = ["ProtoUno"];

function findDevChunks(assetsDir, names = DEV_ONLY_CHUNKS) {
  if (!fs.existsSync(assetsDir)) throw new Error(`no build output at ${assetsDir}`);
  return fs.readdirSync(assetsDir).filter(f => names.some(n => f.startsWith(`${n}-`) || f === `${n}.js`));
}

if (require.main === module) {
  const dir = path.resolve(process.argv[2] ?? "dist/public/assets");
  const found = findDevChunks(dir);
  if (found.length) {
    console.error(`[dev-chunks] DEV-only pages in the production build: ${found.join(", ")}`);
    process.exit(1);
  }
  console.log("[dev-chunks] OK: no DEV-only chunks in production build");
}

module.exports = { findDevChunks, DEV_ONLY_CHUNKS };
