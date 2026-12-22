import tls from "node:tls";
import { LIMITS, PROJECTS, tlsHosts, trackedRepos } from "../config";
import { probe } from "../probe";
import type { CheckResult, ProjectId, Status } from "../types";
import { worst } from "../types";
import { base, result } from "./helpers";

// ─── TLS certificates ──────────────────────────────────────────────────────────

interface CertInfo {
  host: string;
  status: Status;
  validTo: string | null;
  daysLeft: number | null;
  issuer: string | null;
  error?: string;
}

function readCert(host: string): Promise<CertInfo> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 10_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert || !cert.valid_to) return resolve({ host, status: "unknown", validTo: null, daysLeft: null, issuer: null, error: "no certificate" });
      const validTo = new Date(cert.valid_to);
      const daysLeft = Math.floor((validTo.getTime() - Date.now()) / 86_400_000);
      const issuer = (cert.issuer?.O as string | undefined) ?? (cert.issuer?.CN as string | undefined) ?? null;
      const status: Status = !socket.authorized ? "down" : daysLeft < 0 ? "down" : daysLeft < LIMITS.certWarnDays ? "degraded" : "up";
      resolve({ host, status, validTo: validTo.toISOString(), daysLeft, issuer, error: socket.authorized ? undefined : String(socket.authorizationError) });
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve({ host, status: "down", validTo: null, daysLeft: null, issuer: null, error: "TLS handshake timed out" });
    });
    socket.on("error", (e) => resolve({ host, status: "down", validTo: null, daysLeft: null, issuer: null, error: e.message }));
  });
}

export async function checkCertificates(): Promise<CheckResult> {
  const b = base("infra", "tls", "TLS certificates", "tls");
  const certs = await Promise.all(tlsHosts().map(readCert));
  const status = worst(certs.map((c) => c.status));
  const soonest = certs.filter((c) => c.daysLeft !== null).sort((a, z) => a.daysLeft! - z.daysLeft!)[0];
  const bad = certs.filter((c) => c.status === "down");
  const message = bad.length
    ? `${bad.length} host(s) failing: ${bad.map((c) => c.host).join(", ")}`
    : soonest
      ? `${certs.length} hosts OK · soonest expiry in ${soonest.daysLeft} days (${soonest.host})`
      : "No certificates read";
  return result(b, status, message, null, { certs });
}

// ─── GitHub Actions ───────────────────────────────────────────────────────────

interface WorkflowRun {
  name: string;
  workflow_id: number;
  status: string; // queued | in_progress | completed
  conclusion: string | null; // success | failure | cancelled | skipped | ...
  event: string;
  html_url: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowSummary {
  name: string;
  status: string;
  conclusion: string | null;
  event: string;
  url: string;
  at: string;
}

function projectForRepo(repo: string): ProjectId | "infra" {
  return PROJECTS.find((p) => p.repo.toLowerCase() === repo.toLowerCase())?.id ?? "infra";
}

async function checkRepoActions(repo: string): Promise<CheckResult> {
  const project = projectForRepo(repo);
  const b = base(project, "ci", project === "infra" ? "Command Center workflows" : "GitHub Actions", "ci");
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  // List the workflows first: that says which are active, and which GitHub has switched off.
  // With a token (5,000 req/h), then fetch each active one's latest run, so a chatty keep-alive
  // can't push a weekly CI workflow off the page. Without one (60 req/h shared on Vercel), fall
  // back to a single call over the last 100 runs.
  const gh = (path: string) => probe(`https://api.github.com/repos/${repo}${path}`, { headers, timeoutMs: 15_000, maxBodyChars: 3_000_000 });
  const p = await gh("/actions/workflows?per_page=50");
  if (!p.ok) return result(b, "unknown", `GitHub API unreachable: ${p.error}`, p, { repo });
  if (p.status === 404) return result(b, "unknown", `Repo ${repo} not found (private? set GITHUB_TOKEN)`, p, { repo });
  if (p.status === 403 || p.status === 429) return result(b, "unknown", "GitHub rate limit hit — set GITHUB_TOKEN", p, { repo });
  if (p.status !== 200) return result(b, "unknown", `GitHub API HTTP ${p.status}`, p, { repo });

  const defs = (p.json as { workflows?: { id: number; name: string; state: string }[] })?.workflows ?? [];
  const active = defs.filter((w) => w.state === "active");
  // GitHub disables scheduled workflows in a repo with no commits for 60 days. A manual disable
  // is deliberate, so only this one is reported.
  const switchedOff = defs.filter((w) => w.state === "disabled_inactivity").map((w) => w.name);

  let runs: WorkflowRun[];
  if (process.env.GITHUB_TOKEN) {
    const latest = await Promise.all(
      active.map(async (w) => {
        const r = await gh(`/actions/workflows/${w.id}/runs?per_page=1&exclude_pull_requests=true`);
        return ((r.json as { workflow_runs?: WorkflowRun[] })?.workflow_runs ?? [])[0];
      }),
    );
    runs = latest.filter((r): r is WorkflowRun => Boolean(r));
  } else {
    const r = await gh("/actions/runs?per_page=100&exclude_pull_requests=true");
    const ids = new Set(active.map((w) => w.id));
    runs = ((r.json as { workflow_runs?: WorkflowRun[] })?.workflow_runs ?? []).filter((x) => ids.has(x.workflow_id));
  }
  runs.sort((a, z) => z.created_at.localeCompare(a.created_at));
  const latestByWorkflow = new Map<number, WorkflowRun>();
  for (const r of runs) if (!latestByWorkflow.has(r.workflow_id)) latestByWorkflow.set(r.workflow_id, r);

  const workflows: WorkflowSummary[] = [...latestByWorkflow.values()].map((r) => ({
    name: r.name,
    status: r.status,
    conclusion: r.conclusion,
    event: r.event,
    url: r.html_url,
    at: r.updated_at,
  }));

  const off = switchedOff.length ? `${switchedOff.join(", ")} switched off by GitHub after 60 days without commits` : null;
  if (workflows.length === 0) {
    const why = off ?? (defs.length === 0 ? "No workflows in this repo" : "No workflow runs yet");
    return result(b, off ? "degraded" : "unknown", why, p, { repo, workflows, switchedOff });
  }
  const failing = workflows.filter((w) => w.status === "completed" && (w.conclusion === "failure" || w.conclusion === "timed_out"));
  const status: Status = failing.length ? "down" : off ? "degraded" : "up";
  const message = [
    failing.length ? `Failing: ${failing.map((w) => w.name).join(", ")}` : `${workflows.length} workflow${workflows.length === 1 ? "" : "s"} passing`,
    off,
  ]
    .filter(Boolean)
    .join(" · ");
  return result(b, status, message, p, { repo, workflows, switchedOff });
}

export async function checkGitHubActions(): Promise<CheckResult[]> {
  return Promise.all(trackedRepos().map(checkRepoActions));
}
