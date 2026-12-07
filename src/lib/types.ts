export type Status = "up" | "degraded" | "down" | "unknown";

export type ComponentKind =
  | "frontend"
  | "api"
  | "database"
  | "storage"
  | "freshness"
  | "ci"
  | "tls";

/** One probe outcome — one row in check_results. */
export interface CheckResult {
  targetId: string; // stable id, e.g. "medinexus.api"
  project: ProjectId | "infra";
  component: string; // human label, e.g. "API (Render)"
  kind: ComponentKind;
  status: Status;
  latencyMs: number | null;
  httpStatus: number | null;
  message: string;
  details?: Record<string, unknown>;
}

export type ProjectId = "medinexus" | "logbase" | "duologue" | "portfolio";

export interface ProjectMeta {
  id: ProjectId;
  name: string;
  tagline: string;
  url: string;
  repo: string; // owner/name
  stack: string[];
}

/** Worst-of ordering used when rolling statuses up. */
export const STATUS_RANK: Record<Status, number> = {
  up: 0,
  unknown: 1,
  degraded: 2,
  down: 3,
};

export function worst(statuses: Status[]): Status {
  if (statuses.length === 0) return "unknown";
  return statuses.reduce((a, b) => (STATUS_RANK[b] > STATUS_RANK[a] ? b : a));
}

/** Project/overall status: worst of the checks that could run. "Not configured" never drags it down. */
export function rollup(statuses: Status[]): Status {
  const known = statuses.filter((s) => s !== "unknown");
  return known.length ? worst(known) : "unknown";
}
