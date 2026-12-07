import { randomUUID } from "node:crypto";
import { processAlerts } from "./alerts";
import { LIMITS } from "./config";
import { sql } from "./db";
import { checkDuologue } from "./checks/duologue";
import { checkCertificates, checkGitHubActions } from "./checks/infra";
import { checkLogBase } from "./checks/logbase";
import { checkMediNexus } from "./checks/medinexus";
import { checkPortfolio } from "./checks/portfolio";
import type { CheckResult } from "./types";

const suites: { name: string; run: () => Promise<CheckResult[]> }[] = [
  { name: "medinexus", run: checkMediNexus },
  { name: "logbase", run: checkLogBase },
  { name: "duologue", run: checkDuologue },
  { name: "portfolio", run: checkPortfolio },
  { name: "tls", run: async () => [await checkCertificates()] },
  { name: "github", run: checkGitHubActions },
];

/**
 * A backstop under the cron route's maxDuration (120s): a suite still running after this is
 * reported as down, so the run is always saved and alerts still fire during a hanging outage.
 */
const SUITE_DEADLINE_MS = 95_000;

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`did not finish within ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** Run every check in parallel. A crashing or hanging suite becomes a "down" row instead of failing the run. */
export async function runAllChecks(): Promise<CheckResult[]> {
  const settled = await Promise.allSettled(suites.map((s) => withDeadline(s.run(), SUITE_DEADLINE_MS)));
  // Every suite also reports its own ".runner" row, "up" when it finished, so a crash or
  // timeout clears (and sends "recovered") once the suite completes again.
  const runnerRow = (i: number, status: "up" | "down", message: string): CheckResult => ({
    targetId: `${suites[i].name}.runner`,
    project: "infra",
    component: `${suites[i].name} checks`,
    kind: "api",
    status,
    latencyMs: null,
    httpStatus: null,
    message,
  });
  return settled.flatMap((s, i): CheckResult[] =>
    s.status === "fulfilled"
      ? [...s.value, runnerRow(i, "up", "Finished")]
      : [runnerRow(i, "down", `Checks failed: ${(s.reason as Error)?.message ?? String(s.reason)}`)],
  );
}

/** Persist one run (single INSERT via jsonb_to_recordset) and prune old history. */
export async function saveResults(results: CheckResult[]): Promise<string> {
  const runId = randomUUID();
  const rows = results.map((r) => ({
    run_id: runId,
    target_id: r.targetId,
    project: r.project,
    component: r.component,
    kind: r.kind,
    status: r.status,
    latency_ms: r.latencyMs,
    http_status: r.httpStatus,
    message: r.message.slice(0, 500),
    details: r.details ?? null,
  }));
  const db = sql();
  await db`
    INSERT INTO check_results (run_id, target_id, project, component, kind, status, latency_ms, http_status, message, details)
    SELECT run_id, target_id, project, component, kind, status, latency_ms, http_status, message, details
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) AS x(
      run_id uuid, target_id text, project text, component text, kind text, status text,
      latency_ms int, http_status int, message text, details jsonb
    )`;
  await db`DELETE FROM check_results WHERE checked_at < now() - make_interval(days => ${LIMITS.retentionDays})`;
  return runId;
}

export async function runAndSave() {
  const started = Date.now();
  const results = await runAllChecks();
  const runId = await saveResults(results);
  const alerts = await processAlerts(results);
  const counts = results.reduce<Record<string, number>>((acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc), {});
  return { runId, ms: Date.now() - started, counts, results, alerts: alerts.map((a) => `${a.kind}:${a.result.targetId}`) };
}
