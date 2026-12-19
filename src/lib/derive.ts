import type { HistoryPoint, LatestRow } from "./queries";
import type { Status } from "./types";

export interface StatusChange {
  at: string;
  targetId: string;
  project: string;
  component: string;
  from: Status;
  to: Status;
}

/**
 * Status transitions in the last 24h, newest first. Changes to or from "unknown" are left out:
 * that means "not configured / not checkable", and flipping in and out of it is not an event.
 */
export function statusChanges(history: Record<string, HistoryPoint[]>, latest: LatestRow[], limit = 14): StatusChange[] {
  const meta = new Map(latest.map((r) => [r.target_id, r]));
  const out: StatusChange[] = [];
  for (const [targetId, points] of Object.entries(history)) {
    const row = meta.get(targetId);
    if (!row || row.kind === "ci" || targetId.endsWith(".runner")) continue;
    let prev: Status | null = null;
    for (const p of points) {
      if (p.status === "unknown") continue;
      if (prev && p.status !== prev) {
        out.push({ at: p.at, targetId, project: row.project, component: row.component, from: prev, to: p.status });
      }
      prev = p.status;
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/**
 * When the current status began, from the 24h history. Returns null when the whole window has
 * the same status (it began more than 24 h ago, or there's no history yet).
 */
export function currentSince(points: HistoryPoint[] | undefined, status: Status): string | null {
  if (!points?.length) return null;
  let i = points.length - 1;
  if (points[i].status !== status) return null;
  while (i > 0 && points[i - 1].status === status) i--;
  return i === 0 ? null : points[i].at;
}

/** Median of the latencies in the window, for a steadier figure than the last sample. */
export function medianLatency(points: HistoryPoint[] | undefined): number | null {
  const v = (points ?? []).map((p) => p.latencyMs).filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}
