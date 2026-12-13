// P1 fixes 14 + 15 — CI-gated deploys and reproducible native builds.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { createRequire } from "module";
import { evaluateCiGate, parseGithubSlug, CI_WORKFLOW_PATH } from "../script/ci-gate";

const require_ = createRequire(import.meta.url);
const { rewriteLockfile } = require_("../script/public-lockfile.cjs");
const { checkCapacitorVersions } = require_("../script/check-capacitor-versions.cjs");
const root = resolve(__dirname, "..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const SHA = "7318888f".padEnd(40, "0");
const run = (over: object) => ({ path: CI_WORKFLOW_PATH, head_sha: SHA, head_branch: "main", event: "push", status: "completed", conclusion: "success", ...over });

describe("P1 fix 14 — CI gate", () => {
  it("passes only a clean commit with a green push run of ci.yml on main", () => {
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [run({})] }).ok).toBe(true);
  });
  it("blocks dirty trees, missing/failed/running CI, PR-only runs, other workflows", () => {
    expect(evaluateCiGate({ sha: SHA, dirty: true, runs: [run({})] }).ok).toBe(false);
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [] }).ok).toBe(false);
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [run({ conclusion: "failure" })] }).reason).toMatch(/failed/);
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [run({ status: "in_progress", conclusion: null })] }).reason).toMatch(/running/);
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [run({ event: "pull_request" })] }).ok).toBe(false);
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [run({ path: ".github/workflows/ios-upload.yml" })] }).ok).toBe(false);
    expect(evaluateCiGate({ sha: SHA, dirty: false, runs: [run({ head_sha: "f".repeat(40) })] }).ok).toBe(false);
    expect(evaluateCiGate({ sha: "unknown", dirty: false, runs: [] }).ok).toBe(false);
  });
  it("bypass needs a real reason", () => {
    expect(evaluateCiGate({ sha: SHA, dirty: true, runs: [], bypassReason: "x" }).ok).toBe(false);
    expect(evaluateCiGate({ sha: SHA, dirty: true, runs: [], bypassReason: "hotfix: payments down" }).ok).toBe(true);
  });
  it("parses GitHub remotes", () => {
    expect(parseGithubSlug("https://github.com/dgm/chain-gang-poker.git")).toBe("dgm/chain-gang-poker");
    expect(parseGithubSlug("git@github.com:dgm/chain-gang-poker.git")).toBe("dgm/chain-gang-poker");
    expect(parseGithubSlug("https://gitlab.com/x/y")).toBeNull();
  });
  it("the deployment build runs the gate; the workflow it checks exists", () => {
    expect(read(".replit")).toContain('build = ["npm", "run", "build:deploy"]');
    expect(JSON.parse(read("package.json")).scripts["build:deploy"]).toBe("tsx script/ci-gate.ts && tsx script/build.ts && node script/check-dist-no-dev-chunks.cjs");
    expect(read(CI_WORKFLOW_PATH)).toMatch(/run: npm run check[\s\S]*run: npm test/);
  });
});

describe("P1 fix 15 — reproducible native builds", () => {
  it("rewrites only Replit mirror URLs to the public registry", () => {
    const lock = { packages: {
      "": {},
      "node_modules/a": { resolved: "https://package-firewall.replit.local/npm/a/-/a-1.0.0.tgz" },
      "node_modules/b": { resolved: "https://registry.npmjs.org/b/-/b-2.0.0.tgz" },
    } };
    expect(rewriteLockfile(lock)).toBe(1);
    expect((lock.packages as any)["node_modules/a"].resolved).toBe("https://registry.npmjs.org/a/-/a-1.0.0.tgz");
  });
  it("Capacitor majors must match", () => {
    expect(checkCapacitorVersions({ "@capacitor/cli": "8.3.1", "@capacitor/core": "8.3.1", "@capacitor/ios": "8.3.1" }).ok).toBe(true);
    expect(checkCapacitorVersions({ "@capacitor/cli": "7.6.2", "@capacitor/core": "8.3.1" }).ok).toBe(false);
  });
  it("package.json pins @capacitor/cli exactly, on the same major as core", () => {
    const deps = { ...JSON.parse(read("package.json")).dependencies, ...JSON.parse(read("package.json")).devDependencies };
    expect(deps["@capacitor/cli"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Number(deps["@capacitor/cli"].split(".")[0])).toBe(Number(String(deps["@capacitor/core"]).replace(/^\D*/, "").split(".")[0]));
  });
  it("Codemagic installs the committed lockfile with npm ci and checks Capacitor", () => {
    const cm = read("codemagic.yaml");
    expect(cm).not.toContain("rm -f package-lock.json");
    expect(cm).not.toMatch(/npm install --registry/);
    expect(cm.match(/node script\/public-lockfile\.cjs\s+npm ci/g)?.length).toBe(2);
    expect(cm.match(/check-capacitor-versions\.cjs/g)?.length).toBe(2);
  });
});
