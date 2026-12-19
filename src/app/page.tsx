import Link from "next/link";
import { Suspense } from "react";
import { ActionsList, Certificates, ChangeLog, SeedLedger } from "@/components/Panels";
import { RunChecksButton } from "@/components/RunChecksButton";
import { LedgerHeader, ProjectGroup } from "@/components/ServiceLedger";
import { requireSession } from "@/lib/auth";
import { PROJECTS } from "@/lib/config";
import { dbConfigured } from "@/lib/db";
import { statusChanges } from "@/lib/derive";
import { ago, clock, pct, TZ_LABEL } from "@/lib/format";
import { loadDashboard, type LatestRow } from "@/lib/queries";
import { rollup, type Status } from "@/lib/types";

// "Run checks" runs every suite inside a server action; cold starts can take most of a minute.
export const maxDuration = 120;

export default function Page() {
  return (
    <div className="mx-auto w-full max-w-[1360px] px-5 sm:px-8">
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
  const down = services.filter((r) => r.status === "down");
  const degraded = services.filter((r) => r.status === "degraded");
  const uptimes = services.map((r) => data.uptime7d[r.target_id]).filter((v): v is number => v != null);
  const avgUptime = uptimes.length ? uptimes.reduce((a, b) => a + b, 0) / uptimes.length : null;
  const seeded7d = data.seedTotals.reduce((n, t) => n + t.last7d, 0);
  const lastAt = data.lastRunAt ? Date.parse(data.lastRunAt) : null;
  // The monitor runs every 45 min; allow for GitHub's scheduled-run delays before calling it stuck.
  const monitorStale = lastAt !== null && now - lastAt > 1.75 * 3_600_000;
  const changes = statusChanges(data.history, data.latest);

  return (
    <>
      <Masthead lastAt={lastAt} now={now} stale={monitorStale} />

      <section className="grid gap-x-12 gap-y-8 py-9 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:py-12">
        <div className="min-w-0">
          <h1 className="text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] text-balance sm:text-[46px]">
            {headline(overall, down.length, degraded.length, data.latest.length === 0)}
          </h1>
          {(down.length > 0 || degraded.length > 0) && (
            <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-ink-2">
              {[...down, ...degraded].map((r) => (
                <li key={r.target_id}>
                  {projectName(r)} <span className="text-ink">{r.component}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <dl className="grid grid-cols-2 border-t border-rule sm:grid-cols-4 lg:border-t-0">
          <Figure label="Components up" value={`${checked.filter((r) => r.status === "up").length}/${checked.length}`} note={services.length > checked.length ? `${services.length - checked.length} not checked` : "all checked"} index={0} />
          <Figure label="Uptime · 7 d" value={avgUptime == null ? "—" : pct(avgUptime)} note="mean of components" index={1} />
          <Figure label="Needs attention" value={String(down.length + degraded.length)} note={down.length ? `${down.length} down` : degraded.length ? `${degraded.length} degraded` : "nothing open"} index={2} />
          <Figure label="Seeded · 7 d" value={seeded7d.toLocaleString("en-US")} note="demo records" index={3} />
        </dl>
      </section>

      <section aria-label="Services" className="pb-14">
        <LedgerHeader />
        <div className="space-y-9">
          {PROJECTS.map((p) => (
            <ProjectGroup key={p.id} project={p} rows={data.latest.filter((r) => r.project === p.id)} history={data.history} uptime={data.uptime7d} now={now} />
          ))}
        </div>
      </section>

      <div className="grid gap-x-12 gap-y-12 pb-16 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <SeedLedger data={data} now={now} />
        </div>
        <div className="min-w-0 space-y-12 lg:col-span-5">
          <ChangeLog changes={changes} />
          <Certificates rows={data.latest} />
          <ActionsList rows={data.latest} now={now} />
        </div>
      </div>

      <footer className="num flex flex-wrap justify-between gap-2 border-t border-rule py-5 text-[11px] text-ink-3">
        <span>Checks every 45 min · history kept 30 days · times in {TZ_LABEL}</span>
        <span>Rendered {clock(now)} {TZ_LABEL}</span>
      </footer>
    </>
  );
}

function headline(overall: Status, down: number, degraded: number, empty: boolean): string {
  if (empty) return "Waiting for the first check.";
  if (down) return `${down} ${down === 1 ? "component is" : "components are"} down${degraded ? `, ${degraded} degraded` : ""}.`;
  if (degraded) return `${degraded} ${degraded === 1 ? "component is" : "components are"} degraded.`;
  if (overall === "up") return "All systems operational.";
  return "Nothing could be checked yet.";
}

const projectName = (r: LatestRow) => PROJECTS.find((p) => p.id === r.project)?.name ?? "";

// Dividers per position: 2 per row on phones, 4 in a row from sm up.
const FIGURE_EDGE = ["", "border-l border-rule pl-6", "sm:border-l sm:border-rule sm:pl-6", "border-l border-rule pl-6"];

function Figure({ label, value, note, index }: { label: string; value: string; note: string; index: number }) {
  return (
    <div className={`py-3 pr-6 sm:py-0 ${FIGURE_EDGE[index]}`}>
      <dt className="label">{label}</dt>
      <dd className="num mt-2 text-[30px] leading-none font-medium tracking-[-0.03em]">{value}</dd>
      <dd className="mt-2 text-[12px] whitespace-nowrap text-ink-3">{note}</dd>
    </div>
  );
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
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="mb-9 border-t border-rule-strong pt-4">
          <div className="mb-4 h-4 w-32 bg-wash" />
          {Array.from({ length: 3 }, (_, j) => (
            <div key={j} className="border-b border-rule py-3">
              <div className="h-3 w-full bg-wash" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
