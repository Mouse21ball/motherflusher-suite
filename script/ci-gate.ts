// ─── CI-gated deploys (P1 fix 14) ────────────────────────────────────────────
// Runs as the first step of the Replit deployment build (`npm run build:deploy`).
// The build — and therefore the publish — fails unless the exact commit being
// deployed:
//   1. has no uncommitted changes to tracked files, and
//   2. has a successful run of .github/workflows/ci.yml for a push to main.
// So production only ever runs code that passed typecheck, Vitest and the
// browser checks. Emergency override: set CI_GATE_BYPASS="<reason, 10+ chars>"
// for one publish; it is logged loudly.
//
// Requires Replit Secret GITHUB_TOKEN: a fine-grained token with read access to
// this repository's "Actions" and "Metadata".

import { execFileSync } from "node:child_process";

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const DEPLOY_BRANCH = "main";

export interface WorkflowRun {
  path?: string;
  head_sha?: string;
  head_branch?: string;
  event?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
}

export function evaluateCiGate(input: {
  sha: string;
  dirty: boolean;
  runs: WorkflowRun[];
  bypassReason?: string;
}): { ok: boolean; reason: string } {
  const bypass = input.bypassReason?.trim();
  if (bypass && bypass.length >= 10) return { ok: true, reason: `BYPASS: ${bypass}` };
  if (!/^[0-9a-f]{40}$/.test(input.sha)) return { ok: false, reason: `cannot resolve the commit being deployed (${input.sha})` };
  if (input.dirty) return { ok: false, reason: "tracked files have uncommitted changes — commit and push, wait for CI, then publish" };

  const runs = input.runs.filter(r => r.head_sha === input.sha && r.path === CI_WORKFLOW_PATH);
  const green = runs.find(r => r.status === "completed" && r.conclusion === "success"
    && r.event === "push" && r.head_branch === DEPLOY_BRANCH);
  if (green) return { ok: true, reason: `CI passed for ${input.sha.slice(0, 8)} on ${DEPLOY_BRANCH}` };
  if (runs.some(r => r.status !== "completed")) return { ok: false, reason: "CI is still running for this commit — wait for it to finish" };
  if (runs.some(r => r.conclusion && r.conclusion !== "success")) return { ok: false, reason: "CI failed for this commit — fix it before publishing" };
  return { ok: false, reason: `no CI run for ${input.sha.slice(0, 8)} on a push to ${DEPLOY_BRANCH} — push the commit and wait for CI` };
}

export function parseGithubSlug(remoteUrl: string): string | null {
  const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remoteUrl.trim());
  return m ? m[1] : null;
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

async function main(): Promise<void> {
  const bypassReason = process.env.CI_GATE_BYPASS;
  let sha = "unknown", dirty = true, slug: string | null = null;
  try {
    sha = git("rev-parse", "HEAD");
    dirty = git("status", "--porcelain", "--untracked-files=no").length > 0;
    slug = parseGithubSlug(git("remote", "get-url", "origin"));
  } catch {
    // Leave defaults: the gate fails closed unless bypassed.
  }

  let runs: WorkflowRun[] = [];
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (slug && /^[0-9a-f]{40}$/.test(sha)) {
    const resp = await fetch(`https://api.github.com/repos/${slug}/actions/runs?head_sha=${sha}&per_page=50`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (resp.ok) {
      runs = ((await resp.json()) as { workflow_runs?: WorkflowRun[] }).workflow_runs ?? [];
    } else {
      console.error(`[ci-gate] GitHub API ${resp.status} for ${slug} — is GITHUB_TOKEN set with Actions: read?`);
    }
  }

  const verdict = evaluateCiGate({ sha, dirty, runs, bypassReason });
  if (verdict.ok && verdict.reason.startsWith("BYPASS")) {
    console.warn("[ci-gate] ************************************************************");
    console.warn(`[ci-gate] CI GATE BYPASSED for ${sha}: ${verdict.reason}`);
    console.warn("[ci-gate] Remove CI_GATE_BYPASS after this publish.");
    console.warn("[ci-gate] ************************************************************");
    return;
  }
  if (!verdict.ok) {
    console.error(`[ci-gate] BLOCKED: ${verdict.reason}`);
    process.exit(1);
  }
  console.log(`[ci-gate] OK: ${verdict.reason}`);
}

if (process.argv[1]?.endsWith("ci-gate.ts")) {
  main().catch(err => { console.error("[ci-gate] failed:", err); process.exit(1); });
}
