import { LIMITS } from "./config";

export interface ProbeResult {
  ok: boolean; // got an HTTP response (any status)
  status: number | null;
  ms: number;
  text: string;
  json: unknown;
  error: string | null;
  headers: Headers | null;
}

interface ProbeOptions {
  method?: string;
  headers?: Record<string, string>;
  /** Request body (not sent with cookieRedirects, which only fetches pages). */
  body?: string;
  timeoutMs?: number;
  /** Follow redirects manually, carrying cookies (Streamlit Cloud needs this). */
  cookieRedirects?: boolean;
  /** Cookie jar (host -> name -> value) shared between related probes, e.g. page then status API. */
  jar?: CookieJar;
  maxBodyChars?: number;
}

/** One HTTP request with a hard timeout. Never throws. */
export async function probe(url: string, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? LIMITS.timeoutMs;
  const headers: Record<string, string> = {
    "user-agent": "command-center-monitor/1.0",
    ...opts.headers,
  };

  try {
    let res: Response;
    if (opts.cookieRedirects) {
      res = await fetchWithCookies(url, opts.method ?? "GET", headers, timeoutMs, opts.jar ?? newJar());
    } else {
      res = await fetch(url, {
        method: opts.method ?? "GET",
        headers,
        body: opts.body,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
        redirect: "follow",
      });
    }
    const raw = opts.method === "HEAD" ? "" : await res.text();
    const text = raw.slice(0, opts.maxBodyChars ?? 20_000);
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: true, status: res.status, ms: Date.now() - started, text, json, error: null, headers: res.headers };
  } catch (e) {
    const err = e as Error;
    const msg = err.name === "TimeoutError" ? `timed out after ${Math.round(timeoutMs / 1000)}s` : describeFetchError(err);
    return { ok: false, status: null, ms: Date.now() - started, text: "", json: null, error: msg, headers: null };
  }
}

/** Node's fetch reports every network failure as "fetch failed"; the useful part is in `cause`. */
function describeFetchError(err: Error): string {
  const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
  const code = cause?.code;
  const known: Record<string, string> = {
    ENOTFOUND: "host not found (DNS) — the service may have been deleted or renamed",
    ECONNREFUSED: "connection refused",
    ECONNRESET: "connection reset",
    ETIMEDOUT: "connection timed out",
    CERT_HAS_EXPIRED: "TLS certificate expired",
  };
  if (code && known[code]) return known[code];
  if (code || cause?.message) return `${err.message} (${code ?? cause?.message})`;
  return err.message;
}

/** Retry once on network failure/timeout — free tiers often fail the very first request while waking. */
export async function probeWithRetry(url: string, opts: ProbeOptions = {}): Promise<ProbeResult & { attempts: number }> {
  const first = await probe(url, opts);
  if (first.ok && first.status !== null && first.status < 500) return { ...first, attempts: 1 };
  const second = await probe(url, opts);
  // Report the total time a visitor would have waited.
  return { ...second, ms: first.ms + second.ms, attempts: 2 };
}

export type CookieJar = Map<string, Map<string, string>>;
export const newJar = (): CookieJar => new Map();

async function fetchWithCookies(
  url: string,
  method: string,
  headers: Record<string, string>,
  timeoutMs: number,
  jar: CookieJar,
) {
  const deadline = AbortSignal.timeout(timeoutMs);
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const host = new URL(current).hostname;
    const cookies = jar.get(host) ?? new Map<string, string>();
    jar.set(host, cookies);
    const cookieHeader = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(current, {
      method,
      headers: cookieHeader ? { ...headers, cookie: cookieHeader } : headers,
      redirect: "manual",
      signal: deadline,
      cache: "no-store",
    });
    for (const sc of res.headers.getSetCookie?.() ?? []) {
      const [pair] = sc.split(";");
      const idx = pair.indexOf("=");
      if (idx > 0) {
        cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
      }
    }
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}

export function hoursSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / 3_600_000;
}

export function describeAge(hours: number | null): string {
  if (hours === null) return "never";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min ago`;
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
