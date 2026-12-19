import { sql } from "./db";
import type { ComponentKind, Status } from "./types";

export interface LatestRow {
  target_id: string;
  project: string;
  component: string;
  kind: ComponentKind;
  status: Status;
  latency_ms: number | null;
  http_status: number | null;
  message: string;
  details: Record<string, unknown> | null;
  checked_at: string;
}

export interface HistoryPoint {
  status: Status;
  latencyMs: number | null;
  at: string;
}

export interface SeedRun {
  id: number;
  project: string;
  trigger: string;
  status: string;
  summary: Record<string, unknown>;
  error: string | null;
  run_url: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface DashboardData {
  latest: LatestRow[];
  history: Record<string, HistoryPoint[]>; // last 24h, oldest first
  uptime7d: Record<string, number | null>; // 0..1, share of checks not "down"
  seedRuns: SeedRun[];
  seedTotals: { project: string; kind: string; total: number; last7d: number }[];
  lastRunAt: string | null;
  generatedAt: number; // server time the data was read, for time-axis rendering
}

export async function loadDashboard(): Promise<DashboardData> {
  const db = sql();
  const [latest, history, uptime, seedRuns, seedTotals] = await Promise.all([
    db`SELECT DISTINCT ON (target_id)
         target_id, project, component, kind, status, latency_ms, http_status, message, details, checked_at
       FROM check_results
       WHERE checked_at > now() - interval '2 days'
       ORDER BY target_id, checked_at DESC`,
    db`SELECT target_id, status, latency_ms, checked_at
       FROM check_results
       WHERE checked_at > now() - interval '24 hours'
       ORDER BY checked_at`,
    db`SELECT target_id,
              -- "unknown" (not configured / not checkable) is left out of both sides, so this stays within 0..1.
              (count(*) FILTER (WHERE status IN ('up','degraded')))::float / NULLIF(count(*) FILTER (WHERE status <> 'unknown'), 0) AS ratio
       FROM check_results
       WHERE checked_at > now() - interval '7 days'
       GROUP BY target_id`,
    db`SELECT id, project, trigger, status, summary, error, run_url, started_at, finished_at
       FROM seed_runs ORDER BY started_at DESC LIMIT 25`,
    db`SELECT project, kind, count(*)::int AS total,
              (count(*) FILTER (WHERE created_at > now() - interval '7 days'))::int AS last7d
       FROM seed_records GROUP BY project, kind ORDER BY project, kind`,
  ]);

  const hist: Record<string, HistoryPoint[]> = {};
  for (const r of history as unknown as { target_id: string; status: Status; latency_ms: number | null; checked_at: string }[]) {
    (hist[r.target_id] ??= []).push({ status: r.status, latencyMs: r.latency_ms, at: new Date(r.checked_at).toISOString() });
  }

  const up: Record<string, number | null> = {};
  for (const r of uptime as unknown as { target_id: string; ratio: number | null }[]) up[r.target_id] = r.ratio;

  const latestRows = (latest as unknown as LatestRow[]).map((r) => ({ ...r, checked_at: new Date(r.checked_at).toISOString() }));
  // When every suite last ran: the *oldest* of the per-suite ".runner" rows. Checking one project
  // by hand from the console then can't make a stalled monitor look fresh.
  const runnerTimes = latestRows.filter((r) => r.target_id.endsWith(".runner")).map((r) => r.checked_at).sort();
  const lastRunAt = runnerTimes[0] ?? latestRows.map((r) => r.checked_at).sort().at(-1) ?? null;

  return {
    latest: latestRows,
    history: hist,
    uptime7d: up,
    seedRuns: (seedRuns as unknown as SeedRun[]).map((r) => ({
      ...r,
      started_at: new Date(r.started_at).toISOString(),
      finished_at: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    })),
    seedTotals: seedTotals as unknown as DashboardData["seedTotals"],
    lastRunAt,
    generatedAt: Date.now(),
  };
}
