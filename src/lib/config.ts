import type { ProjectMeta } from "./types";

/**
 * Everything the command center watches. URLs can be overridden with env vars
 * so a move (e.g. Render -> Fly) is a config change, not a code change.
 */
const env = (key: string, fallback: string) => process.env[key] || fallback;

export const urls = {
  portfolioWeb: env("PORTFOLIO_URL", "https://chinmaysakhare.netlify.app"),

  medinexusWeb: env("MEDINEXUS_WEB_URL", "https://medinexushealth.netlify.app"),
  medinexusApi: env("MEDINEXUS_API_URL", "https://medinexus-api-zw2m.onrender.com"),

  logbaseWeb: env("LOGBASE_WEB_URL", "https://loganalyticssystem.vercel.app"),
  logbaseIngest: env("LOGBASE_INGEST_URL", "https://log-analytics-ingestion.fly.dev"),
  logbaseQuery: env("LOGBASE_QUERY_URL", "https://log-analytics-query.fly.dev"),

  duologueWeb: env("DUOLOGUE_WEB_URL", "https://duologue-ai.streamlit.app"),
};

export const PROJECTS: ProjectMeta[] = [
  {
    id: "medinexus",
    name: "MediNexus",
    tagline: "Hospital management — scheduling, visits, billing",
    url: urls.medinexusWeb,
    repo: "Chinmay-Sakhare07/MediNexus",
    stack: ["Netlify", "Render (.NET 9)", "TiDB Cloud (MySQL)"],
  },
  {
    id: "logbase",
    name: "LogBase",
    tagline: "Log ingestion & analytics platform",
    url: urls.logbaseWeb,
    repo: "Chinmay-Sakhare07/Log_Analytics_System",
    stack: ["Vercel", "Fly.io (FastAPI)", "Astra DB", "Neon Postgres"],
  },
  {
    id: "duologue",
    name: "Duologue AI",
    tagline: "Turns any source into a two-host podcast",
    url: urls.duologueWeb,
    repo: "Chinmay-Sakhare07/duologue-ai",
    stack: ["Streamlit Cloud", "Groq", "Supabase"],
  },
  {
    id: "portfolio",
    name: "Portfolio",
    tagline: "Personal site",
    url: urls.portfolioWeb,
    repo: "Chinmay-Sakhare07/Chinmay_portfolio",
    stack: ["Netlify", "Umami"],
  },
];

/** Repos whose GitHub Actions runs are tracked (keep-alives, CI, seeders). */
export function trackedRepos(): string[] {
  const repos = PROJECTS.map((p) => p.repo);
  const self = process.env.CONTROL_CENTER_REPO; // e.g. "Chinmay-Sakhare07/control-center"
  if (self) repos.push(self);
  return repos;
}

/** Hostnames whose TLS certificates are checked for expiry. */
export function tlsHosts(): string[] {
  const hosts = new Set<string>();
  for (const u of Object.values(urls)) hosts.add(new URL(u).hostname);
  return [...hosts];
}

/** Thresholds — tuned for free tiers that cold-start. */
export const LIMITS = {
  timeoutMs: 45_000, // Render/Fly cold starts can take 30-50s
  slowWebMs: 4_000,
  slowApiMs: 8_000,
  // Checks run every 45 min, so free-tier APIs (Render, Fly) are often asleep. Waking within
  // this long is a normal cold start and counts as up; only slower than this is "degraded".
  coldStartMs: 30_000,
  // Seeders run twice per weekday, so allow a long weekend before calling data stale.
  staleAfterHours: Number(process.env.STALE_AFTER_HOURS || 80),
  certWarnDays: 14,
  retentionDays: 30,
};
