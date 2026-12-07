import { urls } from "../config";
import { hoursSince, newJar, probe, probeWithRetry } from "../probe";
import type { CheckResult } from "../types";
import { base, freshness, notConfigured, result } from "./helpers";

/**
 * Duologue AI: Streamlit Community Cloud + Supabase (Postgres `episodes` + public `episodes` bucket).
 *
 * Streamlit Cloud bounces cookie-less clients through an auth redirect, and an HTTP 200 does not
 * mean the Python process is awake. We follow the redirect with cookies, then read the
 * (undocumented) /api/v2/app/status endpoint and report its raw status code. The scheduled
 * browser wake job (.github/workflows/wake-streamlit.yml) is what actually keeps it awake.
 */
export async function checkDuologue(): Promise<CheckResult[]> {
  const web = base("duologue", "web", "App (Streamlit Cloud)", "frontend");
  const db = base("duologue", "db", "Postgres (Supabase)", "database");
  const storage = base("duologue", "storage", "Audio bucket (Supabase)", "storage");
  const fresh = base("duologue", "freshness", "Latest episode", "freshness");

  // The Streamlit app and Supabase are independent, so check them side by side.
  const [webResult, supabase] = await Promise.all([checkStreamlit(web), checkSupabase(db, storage, fresh)]);
  return [webResult, ...supabase];
}

async function checkSupabase(db: Base, storage: Base, fresh: Base): Promise<CheckResult[]> {
  const sbUrl = process.env.DUOLOGUE_SUPABASE_URL;
  const sbKey = process.env.DUOLOGUE_SUPABASE_KEY;
  if (!sbUrl || !sbKey) {
    return [notConfigured(db, "DUOLOGUE_SUPABASE_URL / _KEY"), notConfigured(storage, "DUOLOGUE_SUPABASE_URL / _KEY"), notConfigured(fresh, "DUOLOGUE_SUPABASE_URL / _KEY")];
  }

  const rest = await probeWithRetry(
    `${sbUrl}/rest/v1/episodes?select=id,title,created_at,audio_path&order=created_at.desc&limit=1`,
    { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` } },
  );

  if (!rest.ok || rest.status !== 200 || !Array.isArray(rest.json)) {
    const why = !rest.ok ? `Unreachable: ${rest.error}` : `HTTP ${rest.status}`;
    // Supabase free projects pause after ~7 days without activity; the REST gateway then errors.
    return [
      result(db, "down", why, rest, { hint: "If the Supabase project is paused, restore it from the Supabase dashboard." }),
      result(storage, "unknown", "Database is down, so storage was not checked"),
      result(fresh, "unknown", "Database is down"),
    ];
  }

  const latest = (rest.json as { id: string; title: string; created_at: string; audio_path: string }[])[0];
  const dbResult = result(db, "up", "Episodes table readable", rest);
  const freshResult = freshness(fresh, latest?.created_at ?? null, hoursSince(latest?.created_at), "episode", latest ? { title: latest.title } : undefined);

  let storageResult: CheckResult;
  if (!latest?.audio_path) {
    storageResult = result(storage, "unknown", "No episode audio to check yet");
  } else {
    const audio = await probe(`${sbUrl}/storage/v1/object/public/episodes/${encodeURIComponent(latest.audio_path)}`, {
      method: "HEAD",
      timeoutMs: 15_000, // the database just answered, so Supabase is awake
    });
    storageResult =
      audio.ok && audio.status === 200
        ? result(storage, "up", `Latest MP3 served (${audio.headers?.get("content-length") ?? "?"} bytes)`, audio)
        : result(storage, "down", audio.ok ? `Latest MP3 returned HTTP ${audio.status}` : `Unreachable: ${audio.error}`, audio);
  }

  return [dbResult, storageResult, freshResult];
}

type Base = ReturnType<typeof base>;

async function checkStreamlit(b: Base): Promise<CheckResult> {
  const jar = newJar();
  const page = await probe(urls.duologueWeb + "/", { cookieRedirects: true, jar });
  if (!page.ok) return result(b, "down", `Unreachable: ${page.error}`, page);
  if (page.status !== 200) return result(b, "down", `HTTP ${page.status}`, page);

  const status = await probe(`${urls.duologueWeb}/api/v2/app/status`, { cookieRedirects: true, jar, timeoutMs: 15_000 });
  const body = (status.json ?? null) as { status?: number; platformStatus?: number; isCpuThrottled?: boolean; streamlitVersion?: string } | null;
  if (!body || typeof body.status !== "number") {
    return result(b, "up", "Page loads (status API unavailable)", page);
  }
  const details = {
    streamlitStatus: body.status,
    platformStatus: body.platformStatus,
    cpuThrottled: body.isCpuThrottled,
    streamlitVersion: body.streamlitVersion,
  };
  if (body.isCpuThrottled) return result(b, "degraded", "CPU throttled by Streamlit Cloud", page, details);
  return result(b, "up", `Page loads · Streamlit status code ${body.status}`, page, details);
}
