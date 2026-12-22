import Link from "next/link";
import { Suspense } from "react";
import { Activity, Attention, Projects, System } from "@/components/Overview";
import { RunChecksButton } from "@/components/RunChecksButton";
import { requireSession } from "@/lib/auth";
import { PROJECTS } from "@/lib/config";
import { dbConfigured } from "@/lib/db";
import { statusChanges } from "@/lib/derive";
import { ago, clock, pct, TZ_LABEL } from "@/lib/format";
import { loadDashboard, type LatestRow } from "@/lib/queries";
import { rollup, STATUS_RANK, type Status } from "@/lib/types";

// "Run checks" runs every suite inside a server action; cold starts can take most of a minute.
export const maxDuration = 120;

export default function Page() {
  return (
    <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
      <Suspense fallback={<Skeleton />}>
        <Dashboard />
      </Suspense>
    </div>
  );
}

async function Dashboard() {
  await requireSession();
  if (!dbConfigured()) return <SetupNotice />;

  const data = await loadDashboard();
  const now = data.generatedAt;
  const services = data.latest.filter((r) => r.kind !== "ci" && r.project !== "infra");
  const overall: Status = rollup(services.map((r) => r.status));
  const checked = services.filter((r) => r.status !== "unknown");
  const issues = services.filter((r) => r.status === "down" || r.status === "degraded");
  // Automation problems (failing workflows, certificates) are listed too, after the services.
  const opsIssues = data.latest.filter((r) => (r.kind === "ci" || r.target_id === "infra.tls") && (r.status === "down" || r.status === "degraded"));
  const attention = [...issues, ...opsIssues].sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status]);
  const uptimes = services.map((r) => data.uptime7d[r.target_id]).filter((v): v is number => v != null);
  const avgUptime = uptimes.length ? uptimes.reduce((a, b) => a + b, 0) / uptimes.length : null;
  const lastAt = data.lastRunAt ? Date.parse(data.lastRunAt) : null;
  // The monitor runs every 45 min; allow for GitHub's scheduled-run delays before calling it stuck.
  const monitorStale = lastAt !== null && now - lastAt > 1.75 * 3_600_000;

  return (
    <>
      <Masthead lastAt={lastAt} now={now} stale={monitorStale} />

      <section className="py-10 lg:py-14">
        <h1 className="max-w-[22ch] text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] text-balance sm:text-[46px]">
          {headline(overall, issues, data.latest.length === 0)}
        </h1>
        {checked.length > 0 && (
          <p className="num mt-4 text-[13px] text-ink-2">
            {checked.filter((r) => r.status === "up").length} of {checked.length} components up
            {avgUptime != null && <> · {pct(avgUptime)} uptime over 7 days</>}
            {lastAt !== null && (
              <>
                {" "}
                · checked {ago(lastAt, now)}
              </>
            )}
          </p>
        )}
      </section>

      <div className="grid gap-x-14 gap-y-12 pb-16 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <Attention issues={attention} history={data.history} now={now} />
          <Projects data={data} now={now} />
        </div>
        <aside className="min-w-0 space-y-12">
          <Activity changes={statusChanges(data.history, data.latest, 20)} runs={data.seedRuns} now={now} />
          <System data={data} now={now} stale={monitorStale} alerts={Boolean(process.env.DISCORD_WEBHOOK_URL)} />
        </aside>
      </div>

      <footer className="num flex flex-wrap justify-between gap-2 border-t border-rule py-5 text-[11px] text-ink-3">
        <span>Checks every 45 min · history kept 30 days · times in {TZ_LABEL}</span>
        <span>Rendered {clock(now)} {TZ_LABEL}</span>
      </footer>
    </>
  );
}

const projectName = (r: LatestRow) => PROJECTS.find((p) => p.id === r.project)?.name ?? "";

/** Names the problem when there is one, rather than counting it. */
function headline(overall: Status, issues: LatestRow[], empty: boolean): string {
  if (empty) return "Waiting for the first check.";
  if (issues.length === 1) {
    const r = issues[0];
    return `${projectName(r)} ${r.component} is ${r.status === "down" ? "down" : "degraded"}.`;
  }
  if (issues.length > 1) {
    const projects = [...new Set(issues.map(projectName))];
    const list = projects.length === 1 ? projects[0] : `${projects.slice(0, -1).join(", ")} and ${projects.at(-1)}`;
    return `${issues.length} problems in ${list}.`;
  }
  return overall === "up" ? "All systems operational." : "Nothing could be checked yet.";
}

function Masthead({ lastAt, now, stale }: { lastAt: number | null; now: number; stale: boolean }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-rule-strong py-4">
      <div className="flex items-center gap-3">
        <Mark />
        <span className="text-[15px] font-semibold tracking-[-0.01em]">Command Center</span>
        <span className="label hidden sm:inline">Private</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className={`num w-full text-[12px] sm:w-auto ${stale ? "text-ink" : "text-ink-2"}`}>
          {lastAt === null ? (
            "No checks yet"
          ) : (
            <>
              Last check {clock(lastAt)} {TZ_LABEL} · {ago(lastAt, now)}
              {stale && <span className="font-sans font-medium"> · monitor may be stuck</span>}
            </>
          )}
        </span>
        <Link href="/console" className="link h-8 content-center text-[13px] text-ink-2 hover:text-ink">
          Console
        </Link>
        <RunChecksButton />
        <form action="/api/logout" method="post">
          <button className="link h-8 text-[13px] text-ink-2 hover:text-ink">Sign out</button>
        </form>
      </div>
    </header>
  );
}

/** A reticle: a ruled square with a solid centre. Drawn, not an icon font. */
function Mark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <rect x="0.75" y="0.75" width="14.5" height="14.5" fill="none" stroke="var(--ink)" strokeWidth="1.5" />
      <rect x="5.5" y="5.5" width="5" height="5" fill="var(--ink)" />
    </svg>
  );
}

function SetupNotice() {
  return (
    <div className="max-w-xl py-24">
      <div className="label">Setup</div>
      <h1 className="mt-2 text-[28px] font-semibold tracking-[-0.02em]">Almost there.</h1>
      <p className="mt-3 text-ink-2">
        Set <code className="num text-ink">DATABASE_URL</code> to a Neon Postgres connection string, run{" "}
        <code className="num text-ink">npm run db:migrate</code>, then trigger the monitor once. The README has the steps.
      </p>
    </div>
  );
}

function Skeleton() {
  return (
    <div aria-busy aria-label="Loading" className="animate-pulse">
      <div className="flex h-[65px] items-center border-b border-rule-strong">
        <div className="h-4 w-40 bg-wash" />
      </div>
      <div className="py-12">
        <div className="h-11 w-[min(560px,80%)] bg-wash" />
      </div>
      <div className="border-t border-rule-strong">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="border-b border-rule py-5">
            <div className="h-4 w-full max-w-[640px] bg-wash" />
          </div>
        ))}
      </div>
    </div>
  );
}
