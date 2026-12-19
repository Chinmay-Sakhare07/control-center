import { probe } from "./probe";

/**
 * GitHub Actions in the control-center repo: start a workflow, and read each workflow's latest run.
 * Starting one needs GITHUB_TOKEN with "Actions: read and write" on that repo. Reading works
 * without a token for a public repo, but shares GitHub's 60 requests/hour limit per IP.
 */

const API = "https://api.github.com";

function repo(): string | null {
  return process.env.CONTROL_CENTER_REPO || null;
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

export async function dispatchWorkflow(file: string, inputs?: Record<string, string>): Promise<DispatchResult> {
  const r = repo();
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
        ? "GITHUB_TOKEN lacks the Actions: read and write permission on this repo"
        : p.status === 404
          ? `Workflow ${file} not found in ${r}, or the token can't see the repo`
          : p.status === 422
            ? `GitHub refused the inputs: ${detail ?? "unprocessable"}`
            : `GitHub answered HTTP ${p.status}${detail ? `: ${detail}` : ""}`;
  return { ok: false, message: why, url: null };
}

export interface LatestRun {
  file: string;
  name: string | null;
  status: string | null; // queued | in_progress | completed
  conclusion: string | null; // success | failure | cancelled | skipped ...
  event: string | null; // schedule | workflow_dispatch
  url: string | null;
  at: string | null;
  error?: string;
}

/** The newest run of each workflow, read live (not from the last monitor run). Never throws. */
export async function latestRuns(files: readonly string[]): Promise<LatestRun[]> {
  const r = repo();
  return Promise.all(
    files.map(async (file): Promise<LatestRun> => {
      const empty = { file, name: null, status: null, conclusion: null, event: null, url: null, at: null };
      if (!r) return { ...empty, error: "CONTROL_CENTER_REPO is not set" };
      const p = await probe(`${API}/repos/${r}/actions/workflows/${file}/runs?per_page=1`, { headers: headers(), timeoutMs: 8_000 });
      if (!p.ok) return { ...empty, error: p.error ?? "unreachable" };
      if (p.status === 403 || p.status === 429) return { ...empty, error: "GitHub rate limit" };
      if (p.status === 404) return { ...empty, error: "not found" };
      if (p.status !== 200) return { ...empty, error: `HTTP ${p.status}` };
      const run = ((p.json ?? {}) as { workflow_runs?: { name: string; status: string; conclusion: string | null; event: string; html_url: string; created_at: string }[] }).workflow_runs?.[0];
      if (!run) return empty;
      return { file, name: run.name, status: run.status, conclusion: run.conclusion, event: run.event, url: run.html_url, at: run.created_at };
    }),
  );
}
