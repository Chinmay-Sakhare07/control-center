import { describeAge, hoursSince } from "@/lib/probe";
import type { WorkflowSummary } from "@/lib/checks/infra";
import type { DashboardData, LatestRow, SeedRun } from "@/lib/queries";
import type { Status } from "@/lib/types";
import { StatusBadge, StatusIcon } from "./StatusBadge";

export function Panel({ title, subtitle, children, action }: { title: string; subtitle?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface-1">
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {subtitle && <p className="text-xs text-ink-2">{subtitle}</p>}
        </div>
        {action}
      </header>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

const PROJECT_NAMES: Record<string, string> = {
  medinexus: "MediNexus",
  logbase: "LogBase",
  duologue: "Duologue AI",
  portfolio: "Portfolio",
};

const SEED_STATUS: Record<string, Status> = {
  success: "up",
  partial: "degraded",
  failed: "down",
  running: "unknown",
  skipped: "unknown",
};

function summarize(run: SeedRun): string {
  const s = run.summary ?? {};
  const parts = Object.entries(s)
    .filter(([, v]) => typeof v === "number" && v > 0)
    .map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`);
  return parts.join(" · ") || (run.status === "skipped" ? String((s as { reason?: string }).reason ?? "outside window") : "—");
}

export function SeedRunsPanel({ data }: { data: DashboardData }) {
  const byProject = new Map<string, { total: number; last7d: number }>();
  for (const t of data.seedTotals) {
    const cur = byProject.get(t.project) ?? { total: 0, last7d: 0 };
    byProject.set(t.project, { total: cur.total + t.total, last7d: cur.last7d + t.last7d });
  }
  return (
    <Panel title="Seed activity" subtitle="Synthetic activity · weekdays 10am & 4pm ET">
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {["medinexus", "logbase", "duologue"].map((p) => {
          const t = byProject.get(p);
          const lastRun = data.seedRuns.find((r) => r.project === p && r.status !== "skipped");
          return (
            <div key={p} className="rounded-lg border border-line bg-surface-2 px-3 py-2.5">
              <div className="text-xs text-ink-2">{PROJECT_NAMES[p]}</div>
              <div className="mt-0.5 text-lg font-semibold text-ink tabular">{t?.last7d ?? 0}</div>
              <div className="text-[11px] text-ink-3">records this week · last run {lastRun ? describeAge(hoursSince(lastRun.started_at)) : "never"}</div>
            </div>
          );
        })}
      </div>
      {data.seedRuns.length === 0 ? (
        <p className="text-sm text-ink-2">No seed runs yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-3">
              <tr>
                <th className="pb-2 font-normal">When</th>
                <th className="pb-2 font-normal">Project</th>
                <th className="pb-2 font-normal">Result</th>
                <th className="pb-2 font-normal">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.seedRuns.slice(0, 12).map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="py-2 pr-3 whitespace-nowrap text-ink-2">{describeAge(hoursSince(r.started_at))}</td>
                  <td className="py-2 pr-3 text-ink">{PROJECT_NAMES[r.project] ?? r.project}</td>
                  <td className="py-2 pr-3">
                    {r.run_url ? (
                      <a href={r.run_url} target="_blank" rel="noreferrer">
                        <StatusBadge status={SEED_STATUS[r.status] ?? "unknown"} label={r.status} />
                      </a>
                    ) : (
                      <StatusBadge status={SEED_STATUS[r.status] ?? "unknown"} label={r.status} />
                    )}
                  </td>
                  <td className="py-2 text-ink-2">
                    {summarize(r)}
                    {r.error && <div className="mt-0.5 text-xs text-ink-2">⚠ {r.error.slice(0, 160)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export function WorkflowsPanel({ rows }: { rows: LatestRow[] }) {
  const ci = rows.filter((r) => r.kind === "ci");
  return (
    <Panel title="GitHub Actions" subtitle="Latest run of every workflow, per repo">
      {ci.length === 0 && <p className="text-sm text-ink-2">No data yet.</p>}
      <div className="space-y-4">
        {ci.map((r) => {
          const d = (r.details ?? {}) as { repo?: string; workflows?: WorkflowSummary[] };
          return (
            <div key={r.target_id}>
              <div className="mb-1.5 flex items-center gap-2 text-xs">
                <StatusIcon status={r.status} size={14} />
                <span className="font-medium text-ink">{d.repo ?? r.component}</span>
                {!d.workflows?.length && <span className="text-ink-2">{r.message}</span>}
              </div>
              <ul className="space-y-1 pl-6">
                {(d.workflows ?? []).map((w) => {
                  const st: Status =
                    w.status !== "completed" ? "unknown" : w.conclusion === "success" ? "up" : w.conclusion === "failure" || w.conclusion === "timed_out" ? "down" : "degraded";
                  return (
                    <li key={w.name} className="flex items-center justify-between gap-3 text-xs">
                      <a href={w.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 text-ink hover:underline">
                        <StatusIcon status={st} size={12} />
                        <span className="truncate">{w.name}</span>
                      </a>
                      <span className="shrink-0 text-ink-2">
                        {w.status === "completed" ? w.conclusion : w.status} · {describeAge(hoursSince(w.at))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

interface CertInfo {
  host: string;
  status: Status;
  daysLeft: number | null;
  issuer: string | null;
  error?: string;
}

export function InfraPanel({ rows }: { rows: LatestRow[] }) {
  const tls = rows.find((r) => r.target_id === "infra.tls");
  const certs = ((tls?.details as { certs?: CertInfo[] } | null)?.certs ?? []).sort((a, b) => (a.daysLeft ?? -1) - (b.daysLeft ?? -1));
  const runnerErrors = rows.filter((r) => r.target_id.endsWith(".runner") && r.status !== "up");
  return (
    <Panel title="TLS certificates" subtitle={tls?.message}>
      {runnerErrors.map((r) => (
        <p key={r.target_id} className="mb-2 text-xs text-ink">
          ✕ {r.component}: {r.message}
        </p>
      ))}
      {certs.length === 0 ? (
        <p className="text-sm text-ink-2">No data yet.</p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="text-ink-3">
            <tr>
              <th className="pb-2 font-normal">Host</th>
              <th className="pb-2 font-normal">Issuer</th>
              <th className="pb-2 text-right font-normal">Expires in</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {certs.map((c) => (
              <tr key={c.host}>
                <td className="py-1.5 pr-2">
                  <span className="flex items-center gap-2 text-ink">
                    <StatusIcon status={c.status} size={12} />
                    {c.host}
                  </span>
                </td>
                <td className="py-1.5 pr-2 text-ink-2">{c.error ?? c.issuer ?? "—"}</td>
                <td className="py-1.5 text-right text-ink tabular">{c.daysLeft === null ? "—" : `${c.daysLeft} d`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
