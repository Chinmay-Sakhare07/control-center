import { Suspense } from "react";
import { InfraPanel, SeedRunsPanel, WorkflowsPanel } from "@/components/Panels";
import { ProjectCard } from "@/components/ProjectCard";
import { RunChecksButton } from "@/components/RunChecksButton";
import { StatusBadge } from "@/components/StatusBadge";
import { requireSession } from "@/lib/auth";
import { PROJECTS } from "@/lib/config";
import { dbConfigured } from "@/lib/db";
import { describeAge, hoursSince } from "@/lib/probe";
import { loadDashboard } from "@/lib/queries";
import { rollup, type Status } from "@/lib/types";

export default function Page() {
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
      <Suspense fallback={<Skeleton />}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

async function Dashboard() {
  await requireSession();
  if (!dbConfigured()) return <SetupNotice />;

  const data = await loadDashboard();
  const now = data.generatedAt;
  const services = data.latest.filter((r) => r.kind !== "ci" && r.project !== "infra");
  const overall: Status = rollup(services.map((r) => r.status));
  const configured = services.filter((r) => r.status !== "unknown");
  const notConfigured = services.length - configured.length;
  const down = services.filter((r) => r.status === "down");
  const degraded = services.filter((r) => r.status === "degraded");
  const upCount = services.filter((r) => r.status === "up").length;
  const uptimes = services.map((r) => data.uptime7d[r.target_id]).filter((v): v is number => v != null);
  const avgUptime = uptimes.length ? uptimes.reduce((a, b) => a + b, 0) / uptimes.length : null;
  const seeded7d = data.seedTotals.reduce((n, t) => n + t.last7d, 0);
  const lastAge = hoursSince(data.lastRunAt);
  // The monitor runs every 45 min; allow for GitHub's scheduled-run delays before calling it stuck.
  const monitorStale = lastAge === null || lastAge > 1.75;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold tracking-tight text-ink">Command Center</h1>
            <StatusBadge
              status={overall}
              label={overall === "up" ? "All systems operational" : overall === "down" ? `${down.length} down` : overall === "degraded" ? `${degraded.length} degraded` : "Waiting for data"}
            />
          </div>
          <p className="mt-1 text-sm text-ink-2">
            Last check {describeAge(lastAge)}
            {monitorStale && data.lastRunAt && " · the monitor workflow may be stuck"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RunChecksButton />
          <form action="/api/logout" method="post">
            <button className="rounded-lg px-3 py-1.5 text-sm text-ink-2 hover:text-ink">Sign out</button>
          </form>
        </div>
      </header>

      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Components up"
          value={`${upCount}/${configured.length}`}
          note={notConfigured ? `+${notConfigured} not configured or not checkable` : undefined}
        />
        <Stat label="Needs attention" value={String(down.length + degraded.length)} note={down.length ? `${down.length} down` : undefined} />
        <Stat label="Avg uptime · 7d" value={avgUptime == null ? "—" : `${(avgUptime * 100).toFixed(1)}%`} />
        <Stat label="Seeded records · 7d" value={seeded7d.toLocaleString()} />
      </div>

      {(down.length > 0 || degraded.length > 0) && (
        <section className="rounded-xl border border-line bg-surface-1 px-5 py-4">
          <h2 className="mb-2 text-sm font-semibold text-ink">Needs attention</h2>
          <ul className="space-y-1.5 text-sm">
            {[...down, ...degraded].map((r) => (
              <li key={r.target_id} className="flex flex-wrap items-center gap-2">
                <StatusBadge status={r.status} />
                <span className="font-medium text-ink">
                  {PROJECTS.find((p) => p.id === r.project)?.name} · {r.component}
                </span>
                <span className="text-ink-2">{r.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {PROJECTS.map((p) => (
          <ProjectCard
            key={p.id}
            project={p}
            rows={data.latest.filter((r) => r.project === p.id)}
            history={data.history}
            uptime={data.uptime7d}
            now={now}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <SeedRunsPanel data={data} />
        <div className="space-y-5">
          <WorkflowsPanel rows={data.latest} />
          <InfraPanel rows={data.latest} />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-1 px-4 py-3">
      <div className="text-xs text-ink-2">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-ink tabular">{value}</div>
      {note && <div className="text-xs text-ink-2">{note}</div>}
    </div>
  );
}

function SetupNotice() {
  return (
    <div className="mx-auto max-w-xl rounded-xl border border-line bg-surface-1 p-6 text-sm text-ink-2">
      <h1 className="mb-2 text-lg font-semibold text-ink">Almost there</h1>
      <p>
        Set <code className="text-ink">DATABASE_URL</code> to a Neon Postgres connection string, run{" "}
        <code className="text-ink">npm run db:migrate</code>, then trigger the monitor once. See the README.
      </p>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-6" aria-busy>
      <div className="h-8 w-64 animate-pulse rounded bg-surface-2" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-20 animate-pulse rounded-xl bg-surface-1" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-72 animate-pulse rounded-xl bg-surface-1" />
        ))}
      </div>
    </div>
  );
}
