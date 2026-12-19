import { LIMITS, urls } from "../config";
import { hoursSince, probeWithRetry } from "../probe";
import type { CheckResult } from "../types";
import { base, checkWebsite, freshness, notConfigured, result } from "./helpers";

/** Per attempt, for calls made after the query API has proven it's awake. */
const DEPENDENT_TIMEOUT_MS = 12_000;

/**
 * LogBase: React on Vercel, two FastAPI apps on Fly.io (scale-to-zero),
 * raw logs in Astra DB (Cassandra), aggregates + keys in Neon Postgres.
 */
export async function checkLogBase(): Promise<CheckResult[]> {
  const web = base("logbase", "web", "Frontend (Vercel)", "frontend");
  const ingest = base("logbase", "ingest", "Ingestion API (Fly.io)", "api");
  const query = base("logbase", "query", "Query API (Fly.io)", "api");
  const neon = base("logbase", "neon", "Postgres aggregates (Neon)", "database");
  const astra = base("logbase", "astra", "Raw log store (Astra DB)", "database");
  const fresh = base("logbase", "freshness", "Log freshness", "freshness");

  const apiHealth = async (b: typeof ingest, url: string, service: string) => {
    const p = await probeWithRetry(`${url}/health`);
    if (!p.ok) return result(b, "down", `Unreachable: ${p.error}`, p);
    const body = (p.json ?? {}) as { status?: string; service?: string; mode?: string };
    if (p.status !== 200 || body.status !== "ok") return result(b, "down", `HTTP ${p.status}`, p);
    if (body.service && body.service !== service) return result(b, "degraded", `Unexpected service "${body.service}"`, p);
    const secs = (p.ms / 1000).toFixed(1);
    if (p.ms > LIMITS.coldStartMs) return result(b, "degraded", `Very slow: ${secs}s`, p, body);
    const ok = body.mode ? `OK · ${body.mode} mode` : "OK";
    if (p.ms > LIMITS.slowApiMs) return result(b, "up", `${ok} · Fly machine woke in ${secs}s`, p, { ...body, coldStart: true });
    return result(b, "up", ok, p, body);
  };

  const [webResult, ingestResult, queryResult] = await Promise.all([
    checkWebsite(web, urls.logbaseWeb),
    apiHealth(ingest, urls.logbaseIngest, "ingestion_api"),
    apiHealth(query, urls.logbaseQuery, "query_api"),
  ]);

  const key = process.env.LOGBASE_QUERY_KEY;
  if (!key) {
    return [
      webResult,
      ingestResult,
      queryResult,
      notConfigured(neon, "LOGBASE_QUERY_KEY"),
      notConfigured(astra, "LOGBASE_QUERY_KEY"),
      notConfigured(fresh, "LOGBASE_QUERY_KEY"),
    ];
  }
  // Everything below goes through the query API. If it's down, those probes would only
  // time out one after another and push the whole run past the cron route's time limit.
  if (queryResult.status === "down") {
    const why = "Query API is down, so this could not be checked";
    return [webResult, ingestResult, queryResult, result(neon, "unknown", why), result(astra, "unknown", why), result(fresh, "unknown", why)];
  }
  // The API has just answered /health, so it's awake: these calls get a short timeout.
  const opts = { headers: { "X-API-Key": key }, timeoutMs: DEPENDENT_TIMEOUT_MS };

  // /projects reads Neon (projects + service_registry), so it doubles as the Postgres check
  // and tells us when each project last received a log. /services runs alongside it.
  const [projects, services] = await Promise.all([
    probeWithRetry(`${urls.logbaseQuery}/projects`, opts),
    probeWithRetry(`${urls.logbaseQuery}/services`, opts),
  ]);
  let neonResult: CheckResult;
  let freshResult: CheckResult;
  if (projects.ok && projects.status === 200 && Array.isArray(projects.json)) {
    const rows = projects.json as { project: string; last_seen: string | null; total_events: number | string; service_count: number | string }[];
    neonResult = result(neon, "up", `${rows.length} projects · ${rows.reduce((n, r) => n + Number(r.service_count || 0), 0)} services`, projects);
    const latest = rows.map((r) => r.last_seen).filter(Boolean).sort().at(-1) ?? null;
    freshResult = freshness(fresh, latest, hoursSince(latest), "log received", {
      projects: rows.map((r) => ({ project: r.project, lastSeen: r.last_seen, totalEvents: Number(r.total_events) })),
    });
  } else {
    const why = projects.ok ? `HTTP ${projects.status}` : `Unreachable: ${projects.error}`;
    neonResult = result(neon, projects.status === 401 ? "unknown" : "down", projects.status === 401 ? "Query key rejected (401)" : why, projects);
    freshResult = result(fresh, "unknown", "Could not read project activity");
  }

  // A one-row search exercises Astra end to end.
  let astraResult: CheckResult;
  const firstService = Array.isArray(services.json) ? (services.json as { service_name?: string }[])[0]?.service_name : undefined;
  if (!firstService) {
    const why = !services.ok
      ? `Services lookup failed: ${services.error}`
      : services.status === 401
        ? "Query key rejected (401)"
        : services.status !== 200
          ? `Services lookup returned HTTP ${services.status}`
          : "No services registered yet";
    astraResult = result(astra, "unknown", why, services);
  } else {
    const search = await probeWithRetry(
      `${urls.logbaseQuery}/logs/search?service=${encodeURIComponent(firstService)}&limit=1`,
      opts,
    );
    astraResult =
      search.ok && search.status === 200
        ? result(astra, "up", `Search OK (service ${firstService})`, search)
        : result(astra, "down", search.ok ? `Search returned HTTP ${search.status}` : `Unreachable: ${search.error}`, search);
  }

  return [webResult, ingestResult, queryResult, neonResult, astraResult, freshResult];
}
