import { LIMITS, urls } from "../config";
import { probeWithRetry } from "../probe";
import type { CheckResult } from "../types";
import { base, checkWebsite, result } from "./helpers";

/**
 * MediNexus: React on Netlify, .NET API on Render, MySQL-compatible TiDB Cloud (Starter).
 * GET /health runs `SELECT 1`, so one request covers both the API and the DB:
 *   200 {status:"ok", db:"up"}  |  503 {status:"degraded", db:"unreachable"|"not configured"}
 */
export async function checkMediNexus(): Promise<CheckResult[]> {
  const web = base("medinexus", "web", "Frontend (Netlify)", "frontend");
  const api = base("medinexus", "api", "API (Render)", "api");
  const db = base("medinexus", "db", "MySQL (TiDB Cloud)", "database");

  const [webResult, health] = await Promise.all([
    checkWebsite(web, urls.medinexusWeb),
    probeWithRetry(`${urls.medinexusApi}/health`),
  ]);

  if (!health.ok) {
    return [
      webResult,
      result(api, "down", `Unreachable: ${health.error}`, health),
      result(db, "unknown", "API is down, so the database could not be checked"),
    ];
  }

  const body = (health.json ?? {}) as { status?: string; db?: string };
  const apiAnswered = typeof body.status === "string";
  const secs = (health.ms / 1000).toFixed(1);
  const answer = health.status === 200 ? "Healthy" : `Responding (HTTP ${health.status} because the database check failed)`;

  const apiResult = !apiAnswered
    ? result(api, "down", `HTTP ${health.status} with no health payload`, health)
    : health.ms > LIMITS.coldStartMs
      ? result(api, "degraded", `Responding, but very slow (${secs}s)`, health, { attempts: health.attempts })
      : health.ms > LIMITS.slowApiMs
        ? result(
            api,
            "up",
            // A 503 is slow because /health waits on the unreachable database, not because the API slept.
            health.status === 200 ? `${answer} · woke from a cold start in ${secs}s` : `${answer} · took ${secs}s`,
            health,
            { attempts: health.attempts, coldStart: health.status === 200 },
          )
        : result(api, "up", answer, health, { attempts: health.attempts });

  const dbResult =
    body.db === "up"
      ? result(db, "up", "SELECT 1 succeeded", null)
      : body.db
        ? result(db, "down", `Health check reports db: ${body.db}`, null, {
            hint:
              body.db === "unreachable"
                ? "Check the cluster in the TiDB Cloud console (status, monthly spending limit), then Render's ConnectionStrings__HospitalDb."
                : undefined,
          })
        : result(db, "unknown", "Health payload had no db field");

  return [webResult, apiResult, dbResult];
}
