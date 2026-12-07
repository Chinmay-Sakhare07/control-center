import { LIMITS } from "../config";
import { probeWithRetry, type ProbeResult } from "../probe";
import type { CheckResult, ComponentKind, ProjectId, Status } from "../types";

type Base = Pick<CheckResult, "targetId" | "project" | "component" | "kind">;

export function base(project: ProjectId | "infra", key: string, component: string, kind: ComponentKind): Base {
  return { targetId: `${project}.${key}`, project, component, kind };
}

export function result(
  b: Base,
  status: Status,
  message: string,
  p?: Pick<ProbeResult, "ms" | "status"> | null,
  details?: Record<string, unknown>,
): CheckResult {
  return {
    ...b,
    status,
    message,
    latencyMs: p ? p.ms : null,
    httpStatus: p ? p.status : null,
    details,
  };
}

/** A plain "does the page load" check for a static frontend. */
export async function checkWebsite(b: Base, url: string): Promise<CheckResult> {
  const p = await probeWithRetry(url);
  if (!p.ok) return result(b, "down", `Unreachable: ${p.error}`, p);
  if (p.status! >= 400) return result(b, "down", `HTTP ${p.status}`, p);
  if (!/<html|<!doctype/i.test(p.text)) return result(b, "degraded", "Responded, but not with an HTML page", p);
  if (p.ms > LIMITS.slowWebMs) return result(b, "degraded", `Slow: ${(p.ms / 1000).toFixed(1)}s`, p);
  return result(b, "up", `HTTP ${p.status}`, p, { attempts: p.attempts });
}

/** "Not configured" is a distinct state from "down": the dashboard shows what to set. */
export function notConfigured(b: Base, envVar: string): CheckResult {
  return result(b, "unknown", `Set ${envVar} to enable this check`);
}

/** Freshness: how long since the project last produced activity. */
export function freshness(b: Base, lastAt: string | null, hoursAgo: number | null, what: string, extra?: Record<string, unknown>): CheckResult {
  if (hoursAgo === null) return result(b, "degraded", `No ${what} found`, null, { lastAt, ...extra });
  const label = hoursAgo < 1 ? `${Math.max(1, Math.round(hoursAgo * 60))} min` : hoursAgo < 48 ? `${Math.round(hoursAgo)} h` : `${Math.round(hoursAgo / 24)} days`;
  const status: Status = hoursAgo > LIMITS.staleAfterHours ? "degraded" : "up";
  return result(b, status, `Last ${what} ${label} ago`, null, { lastAt, hoursAgo: Math.round(hoursAgo * 10) / 10, ...extra });
}
