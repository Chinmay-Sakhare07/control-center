import type { WorkflowRef } from "./operations";
import { probe } from "./probe";

/**
 * GitHub Actions: start a workflow, and read each workflow's latest run. Workflows live in the
 * control-center repo unless a ref names another repo. Starting one needs GITHUB_TOKEN with
 * "Actions: read and write" on that repo. Reading works without a token for a public repo, but
 * shares GitHub's 60 requests/hour limit per IP.
 */

const API = "https://api.github.com";

function repo(target?: string): string | null {
  return target || process.env.CONTROL_CENTER_REPO || null;
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (process.env.GITHUB_TOKEN) h.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

export const canDispatch = () => Boolean(process.env.GITHUB_TOKEN && repo());

export interface DispatchResult {
  ok: boolean;
  message: string;
  url: string | null; // the run, or the workflow's run list when GitHub doesn't return the run
}

export async function dispatchWorkflow(file: string, inputs?: Record<string, string>, target?: string): Promise<DispatchResult> {
  const r = repo(target);
  if (!r) return { ok: false, message: "CONTROL_CENTER_REPO is not set", url: null };
  if (!process.env.GITHUB_TOKEN) return { ok: false, message: "GITHUB_TOKEN is not set, so workflows can't be started from here", url: null };

  const listUrl = `https://github.com/${r}/actions/workflows/${file}`;
  const p = await probe(`${API}/repos/${r}/actions/workflows/${file}/dispatches`, {
    method: "POST",
    headers: { ...headers(), "content-type": "application/json" },
    // return_run_details makes GitHub answer 200 with the new run's id and URL instead of a bare 204.
    body: JSON.stringify({ ref: "main", inputs: inputs ?? {}, return_run_details: true }),
    timeoutMs: 15_000,
  });

  if (!p.ok) return { ok: false, message: `GitHub unreachable: ${p.error}`, url: null };
  if (p.status === 200) {
    const body = (p.json ?? {}) as { workflow_run_id?: number; html_url?: string };
    return { ok: true, message: body.workflow_run_id ? `Started run ${body.workflow_run_id}` : "Started", url: body.html_url ?? listUrl };
  }
  if (p.status === 204) return { ok: true, message: "Started", url: listUrl };
  const detail = ((p.json ?? {}) as { message?: string }).message;
  const why =
    p.status === 401
      ? "GITHUB_TOKEN was rejected (expired or revoked?)"
      : p.status === 403
        ? `GITHUB_TOKEN lacks Actions: read and write on ${r}: add that repo to the token`
        : p.status === 404
          ? `Workflow ${file} not found in ${r}, or GITHUB_TOKEN doesn't include that repo`
          : p.status === 422
            ? `GitHub refused the inputs: ${detail ?? "unprocessable"}`
            : `GitHub answered HTTP ${p.status}${detail ? `: ${detail}` : ""}`;
  return { ok: false, message: why, url: null };
}

export interface LatestRun {
  key: string; // workflowKey of the ref
  repo: string | null;
  file: string;
  /** active, or why it won't run: disabled_inactivity (60 days without commits), disabled_manually ... */
  state: string | null;
  name: string | null;
  status: string | null; // queued | in_progress | completed
  conclusion: string | null; // success | failure | cancelled | skipped ...
  event: string | null; // schedule | workflow_dispatch
  url: string | null;
  at: string | null;
  error?: string;
}

/** The newest run and the state of each workflow, read live (not from the last monitor run). Never throws. */
export async function latestRuns(refs: readonly WorkflowRef[]): Promise<LatestRun[]> {
  return Promise.all(
    refs.map(async (ref): Promise<LatestRun> => {
      const r = repo(ref.repo);
      const empty = { key: `${ref.repo ?? ""}:${ref.file}`, repo: r, file: ref.file, state: null, name: null, status: null, conclusion: null, event: null, url: null, at: null };
      if (!r) return { ...empty, error: "CONTROL_CENTER_REPO is not set" };
      const base = `${API}/repos/${r}/actions/workflows/${ref.file}`;
      const [wf, p] = await Promise.all([
        probe(base, { headers: headers(), timeoutMs: 8_000 }),
        probe(`${base}/runs?per_page=1`, { headers: headers(), timeoutMs: 8_000 }),
      ]);
      if (!p.ok) return { ...empty, error: p.error ?? "unreachable" };
      if (p.status === 403 || p.status === 429) return { ...empty, error: "GitHub rate limit" };
      if (p.status === 404) return { ...empty, error: "not found" };
      if (p.status !== 200) return { ...empty, error: `HTTP ${p.status}` };
      const state = wf.ok && wf.status === 200 ? (((wf.json ?? {}) as { state?: string }).state ?? null) : null;
      const run = ((p.json ?? {}) as { workflow_runs?: { name: string; status: string; conclusion: string | null; event: string; html_url: string; created_at: string }[] }).workflow_runs?.[0];
      if (!run) return { ...empty, state };
      return { ...empty, state, name: run.name, status: run.status, conclusion: run.conclusion, event: run.event, url: run.html_url, at: run.created_at };
    }),
  );
}
