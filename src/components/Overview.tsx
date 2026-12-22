import type { ReactNode } from "react";
import type { WorkflowSummary } from "@/lib/checks/infra";
import { PROJECTS } from "@/lib/config";
import { currentSince, medianLatency, type StatusChange } from "@/lib/derive";
import { ago, clock, dayClock, duration, ms, pct, TZ_LABEL } from "@/lib/format";
import type { DashboardData, HistoryPoint, LatestRow, SeedRun } from "@/lib/queries";
import { rollup, STATUS_RANK, type ProjectMeta, type Status } from "@/lib/types";
import { Glyph, STATUS_META, StatusMark } from "./Status";
import { StatusStrip } from "./StatusStrip";

/*
 * The ledger, summary first. What's wrong is up top; each project is one line until you open it;
 * certificates, workflows and demo data are one line each until you open them.
 */

const KIND_ORDER = ["frontend", "api", "database", "storage", "freshness", "ci"];
const PROJECT_NAMES: Record<string, string> = Object.fromEntries([...PROJECTS.map((p) => [p.id, p.name]), ["infra", "Command Center"]]);

const isIssue = (s: Status) => s === "down" || s === "degraded";
const byWorst = (a: LatestRow, b: LatestRow) => STATUS_RANK[b.status] - STATUS_RANK[a.status];
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const hint = (r: LatestRow) => (r.details as { hint?: string } | null)?.hint;

function Chevron() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="chev shrink-0 text-ink-3 transition-transform">
      <path d="M3 1.5 6.5 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function Heading({ id, title, note }: { id: string; title: string; note?: ReactNode }) {
  return (
    <header className="flex items-baseline justify-between gap-4 border-b border-rule-strong pb-2">
      <h2 id={id} className="text-[13px] font-semibold tracking-[-0.005em]">
        {title}
      </h2>
      {note && <span className="text-[12px] text-ink-3">{note}</span>}
    </header>
  );
}

/** How long a component has been in its current state, from the 24 h history. */
function since(r: LatestRow, points: HistoryPoint[] | undefined, now: number): string {
  const s = currentSince(points, r.status);
  return s ? duration(now - Date.parse(s)) : "24 h or more";
}

// ─── Needs attention ──────────────────────────────────────────────────────────

export function Attention({ issues, history, now }: { issues: LatestRow[]; history: DashboardData["history"]; now: number }) {
  if (issues.length === 0) return null;
  return (
    <section aria-labelledby="attention-h" className="mb-12">
      <Heading id="attention-h" title="Needs attention" note={`${issues.length} open`} />
      <ul>
        {issues.map((r) => (
          <li key={r.target_id} className="grid grid-cols-[14px_minmax(0,1fr)] gap-x-3 border-b border-rule py-3.5">
            <span className="pt-[5px]">
              <Glyph status={r.status} size={11} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="text-[15px] font-medium">
                  {PROJECT_NAMES[r.project]} <span className="text-ink-2">·</span> {r.kind === "ci" ? "GitHub Actions" : r.component}
                </span>
                <span className="num text-[12px] text-ink-2">
                  {STATUS_META[r.status].label} for {since(r, history[r.target_id], now)}
                </span>
              </div>
              <p className="mt-0.5 text-ink-2">{r.message}</p>
              {hint(r) && <p className="mt-1 text-[13px] text-ink">{hint(r)}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─── Projects ─────────────────────────────────────────────────────────────────

export function Projects({ data, now }: { data: DashboardData; now: number }) {
  return (
    <section aria-labelledby="projects-h">
      <Heading
        id="projects-h"
        title="Projects"
        note={
          <span className="hidden sm:inline">
            Last 24 h, one cell per hour <span className="mx-1.5">·</span> uptime 7 d
          </span>
        }
      />
      {PROJECTS.map((p) => (
        <ProjectRow key={p.id} project={p} rows={data.latest.filter((r) => r.project === p.id)} data={data} now={now} />
      ))}
    </section>
  );
}

function ProjectRow({ project, rows, data, now }: { project: ProjectMeta; rows: LatestRow[]; data: DashboardData; now: number }) {
  const sorted = [...rows].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const services = sorted.filter((r) => r.kind !== "ci");
  const status = rollup(services.map((r) => r.status));
  const issues = services.filter((r) => isIssue(r.status)).sort(byWorst);
  const checked = services.filter((r) => r.status !== "unknown");
  // One strip for the whole project: worst status of any component in each hour.
  const points = services.flatMap((r) => (data.history[r.target_id] ?? []).map((p) => ({ ...p, latencyMs: null })));
  const uptime = mean(services.map((r) => data.uptime7d[r.target_id]).filter((v): v is number => v != null));

  const summary =
    services.length === 0
      ? "No checks yet"
      : issues.length
        ? `${issues[0].component} ${STATUS_META[issues[0].status].label.toLowerCase()}${issues.length > 1 ? `, +${issues.length - 1} more` : ""}`
        : checked.length === services.length
          ? services.length === 1
            ? "Up"
            : `All ${services.length} components up`
          : `${checked.length} of ${services.length} checked, all up`;

  return (
    <details className="group border-b border-rule" open={issues.length > 0}>
      <summary className="grid cursor-pointer list-none grid-cols-[14px_minmax(0,1fr)_auto_12px] items-center gap-x-4 gap-y-2 py-4 hover:bg-wash/40 lg:grid-cols-[14px_minmax(0,1.1fr)_minmax(0,1fr)_minmax(150px,220px)_64px_12px]">
        <Glyph status={status} size={11} />
        <div className="min-w-0">
          <div className="text-[16px] leading-tight font-semibold tracking-[-0.01em]">{project.name}</div>
          <div className="truncate text-[12px] text-ink-3">{project.tagline}</div>
        </div>
        <div className={`col-span-4 col-start-2 row-start-2 truncate lg:col-span-1 lg:col-start-auto lg:row-start-auto ${issues.length ? "text-ink" : "text-ink-2"}`}>{summary}</div>
        <div className="col-span-4 col-start-2 row-start-3 lg:col-span-1 lg:col-start-auto lg:row-start-auto">
          <StatusStrip points={points} now={now} label={project.name} />
        </div>
        <div className="num col-start-3 row-start-1 text-right text-[13px] lg:col-start-auto lg:row-start-auto">{uptime == null ? <span className="text-ink-3">—</span> : pct(uptime)}</div>
        <span className="col-start-4 row-start-1 lg:col-start-auto lg:row-start-auto">
          <Chevron />
        </span>
      </summary>

      <div className="pb-5 pl-[calc(14px+1rem)]">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 text-[12px]">
          <span className="num text-ink-3">{project.stack.join(" · ")}</span>
          <span className="flex gap-4">
            <a className="link text-ink-2 hover:text-ink" href={project.url} target="_blank" rel="noreferrer">
              Site ↗
            </a>
            <a className="link text-ink-2 hover:text-ink" href={`https://github.com/${project.repo}`} target="_blank" rel="noreferrer">
              Repo ↗
            </a>
          </span>
        </div>
        <ul>
          {sorted.map((r) => (
            <ComponentRow key={r.target_id} row={r} points={data.history[r.target_id]} uptime={data.uptime7d[r.target_id]} now={now} />
          ))}
        </ul>
      </div>
    </details>
  );
}

function ComponentRow({ row: r, points, uptime, now }: { row: LatestRow; points: HistoryPoint[] | undefined; uptime: number | null | undefined; now: number }) {
  const unchecked = r.status === "unknown";
  const median = r.kind !== "ci" && !unchecked ? medianLatency(points) : null;
  return (
    // Phones: name and state on one line, the result and uptime under it. From md: one row of columns.
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-0.5 border-t border-rule py-2 text-[13px] md:grid-cols-[112px_minmax(140px,200px)_minmax(0,1fr)_72px_56px]">
      <StatusMark status={r.status} size={9} className={`order-2 justify-self-end md:order-1 md:justify-self-start ${unchecked ? "text-ink-3" : ""}`} />
      <span className={`order-1 font-medium md:order-2 ${unchecked ? "text-ink-2" : ""}`}>{r.kind === "ci" ? "GitHub Actions" : r.component}</span>
      <span className={`order-3 min-w-0 ${unchecked ? "text-ink-3" : "text-ink-2"}`}>
        <span className="block truncate" title={r.message}>
          {r.message}
        </span>
        {isIssue(r.status) && <span className="num block text-[12px] text-ink">for {since(r, points, now)}</span>}
      </span>
      <span className="num order-4 hidden text-right text-[12px] text-ink-2 md:block">{median === null ? "" : ms(median)}</span>
      <span className="num order-4 text-right text-[12px] md:order-5">{uptime == null ? <span className="text-ink-3">—</span> : pct(uptime)}</span>
    </li>
  );
}

// ─── Activity: status changes and seed runs, one feed ────────────────────────

interface FeedItem {
  at: string;
  key: string;
  glyph: ReactNode;
  title: string;
  detail: string;
  url?: string | null;
}

const SEED_STATUS: Record<string, Status> = { success: "up", partial: "degraded", failed: "down", running: "unknown" };

function seedSummary(run: SeedRun): string {
  const parts = Object.entries(run.summary ?? {})
    .filter(([, v]) => typeof v === "number" && v > 0)
    // "patients_registered": 1 → "1 patient registered"
    .map(([k, v]) => `${(v as number).toLocaleString("en-US")} ${(v === 1 ? k.replace(/^(\w+?)s_/, "$1_") : k).replace(/_/g, " ")}`);
  const what = parts.length ? parts.join(", ") : run.status === "failed" ? (run.error ?? "failed").slice(0, 120) : "nothing created";
  return what;
}

const isDry = (run: SeedRun) => run.trigger.endsWith("-dry");

function changeVerb(c: StatusChange): string {
  if (c.to === "up") return "Recovered";
  if (c.to === "down") return "Went down";
  return c.from === "down" ? "Partly recovered" : "Degraded";
}

export function Activity({ changes, runs, now }: { changes: StatusChange[]; runs: SeedRun[]; now: number }) {
  const events: FeedItem[] = [
    ...changes.map((c) => ({
      at: c.at,
      key: `c-${c.targetId}-${c.at}`,
      glyph: (
        <span className="flex items-center gap-[3px]" aria-label={`from ${STATUS_META[c.from].label} to ${STATUS_META[c.to].label}`}>
          <Glyph status={c.from} size={7} />
          <Glyph status={c.to} size={7} />
        </span>
      ),
      title: `${changeVerb(c)}: ${PROJECT_NAMES[c.project]} ${c.component}`,
      detail: "",
    })),
    ...runs
      .filter((r) => r.status !== "skipped")
      .map((r) => ({
        at: r.started_at,
        key: `s-${r.id}`,
        glyph: <Glyph status={SEED_STATUS[r.status] ?? "unknown"} size={8} />,
        title: `${PROJECT_NAMES[r.project] ?? r.project} seed${isDry(r) ? ", dry run" : r.status === "failed" ? " failed" : ""}`,
        detail: seedSummary(r),
        url: r.run_url,
      })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);

  const today = dayClock(now).split(" · ")[0];

  return (
    <section aria-labelledby="activity-h">
      <Heading id="activity-h" title="Activity" note={TZ_LABEL} />
      {events.length === 0 ? (
        <p className="py-3 text-ink-2">Nothing in the last 24 hours.</p>
      ) : (
        <ol>
          {events.map((e) => {
            const [day, time] = dayClock(e.at).split(" · ");
            return (
              <li key={e.key} className="grid grid-cols-[42px_22px_minmax(0,1fr)] items-baseline gap-x-2 border-b border-rule py-2.5 text-[13px]">
                <time className="num text-[12px] text-ink-2" dateTime={e.at} title={dayClock(e.at)}>
                  {day === today ? time : day}
                </time>
                <span className="translate-y-[1px]">{e.glyph}</span>
                <div className="min-w-0">
                  <div className="font-medium">{e.title}</div>
                  {e.detail && <div className="truncate text-[12px] text-ink-2" title={e.detail}>{e.detail}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

// ─── System: the machinery, one line each ─────────────────────────────────────

function SystemLine({ status, label, value, children }: { status: Status; label: string; value: string; children?: ReactNode }) {
  const head = (
    <>
      <Glyph status={status} size={8} />
      <span className="text-ink-2">{label}</span>
      <span className="min-w-0 truncate text-right">{value}</span>
    </>
  );
  if (!children) {
    return <li className="grid grid-cols-[10px_auto_minmax(0,1fr)_10px] items-center gap-x-2.5 border-b border-rule py-2.5 text-[13px]">{head}<span /></li>;
  }
  return (
    <li className="border-b border-rule">
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[10px_auto_minmax(0,1fr)_10px] items-center gap-x-2.5 py-2.5 text-[13px] hover:bg-wash/40">
          {head}
          <Chevron />
        </summary>
        <div className="pb-3 pl-[18px] text-[12px]">{children}</div>
      </details>
    </li>
  );
}

interface CertInfo {
  host: string;
  status: Status;
  daysLeft: number | null;
}

function workflowStatus(w: WorkflowSummary): Status {
  if (w.status !== "completed") return "unknown";
  if (w.conclusion === "success") return "up";
  if (w.conclusion === "failure" || w.conclusion === "timed_out") return "down";
  return "degraded";
}

export function System({ data, now, stale, alerts }: { data: DashboardData; now: number; stale: boolean; alerts: boolean }) {
  const tls = data.latest.find((r) => r.target_id === "infra.tls");
  const certs = ((tls?.details as { certs?: CertInfo[] } | null)?.certs ?? []).slice().sort((a, b) => (a.daysLeft ?? -1) - (b.daysLeft ?? -1));
  const soonest = certs.find((c) => c.daysLeft !== null);

  const ci = data.latest.filter((r) => r.kind === "ci");
  const workflows = ci.flatMap((r) => ((r.details ?? {}) as { workflows?: WorkflowSummary[] }).workflows ?? []);
  const failing = workflows.filter((w) => workflowStatus(w) === "down");
  const ciStatus = rollup(ci.map((r) => r.status));

  const runners = data.latest.filter((r) => r.target_id.endsWith(".runner") && r.status !== "up");
  const seeded7d = data.seedTotals.reduce((n, t) => n + t.last7d, 0);
  const lastSeed = data.seedRuns.find((r) => r.status !== "skipped");

  return (
    <section aria-labelledby="system-h">
      <Heading id="system-h" title="System" />
      <ul>
        <SystemLine
          status={!data.lastRunAt ? "unknown" : stale || runners.length ? "degraded" : "up"}
          label="Monitor"
          value={data.lastRunAt ? `every 45 min · last ${clock(data.lastRunAt)}${stale ? ", late" : ""}` : "never ran"}
        >
          {runners.length > 0 &&
            runners.map((r) => (
              <p key={r.target_id} className="py-0.5 text-ink-2">
                {r.component}: {r.message}
              </p>
            ))}
          {runners.length === 0 && (
            <p className="text-ink-2">
              GitHub Actions calls this site every 45 minutes; every suite last finished {ago(data.lastRunAt, now)}.{stale && " That's later than expected: check the Monitor workflow."}
            </p>
          )}
        </SystemLine>

        <SystemLine status={alerts ? "up" : "unknown"} label="Alerts" value={alerts ? "to Discord" : "off: no webhook"} />

        <SystemLine
          status={tls?.status ?? "unknown"}
          label="Certificates"
          value={certs.length ? `${certs.filter((c) => c.status === "up").length} of ${certs.length} valid${soonest ? ` · next ${soonest.daysLeft} d` : ""}` : "no data"}
        >
          <ul>
            {certs.map((c) => (
              <li key={c.host} className="flex items-center justify-between gap-3 py-0.5">
                <span className="flex min-w-0 items-center gap-2">
                  <Glyph status={c.status} size={7} />
                  <span className="num truncate">{c.host}</span>
                </span>
                <span className="num text-ink-2">{c.daysLeft === null ? "—" : `${c.daysLeft} d`}</span>
              </li>
            ))}
          </ul>
        </SystemLine>

        <SystemLine
          status={ciStatus}
          label="Workflows"
          value={workflows.length ? (failing.length ? `${failing.length} failing` : `${workflows.length} passing`) : "no data"}
        >
          {ci.map((r) => {
            const d = (r.details ?? {}) as { repo?: string; workflows?: WorkflowSummary[]; switchedOff?: string[] };
            return (
              <div key={r.target_id} className="mb-2 last:mb-0">
                <div className="num text-ink-3">{(d.repo ?? r.component).split("/").pop()}</div>
                {(d.workflows ?? []).map((w) => (
                  <a key={w.name} href={w.url} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 py-0.5 hover:underline">
                    <span className="flex min-w-0 items-center gap-2">
                      <Glyph status={workflowStatus(w)} size={7} />
                      <span className="truncate">{w.name}</span>
                    </span>
                    <span className="num shrink-0 text-ink-2">{ago(w.at, now)}</span>
                  </a>
                ))}
                {(d.switchedOff ?? []).map((name) => (
                  <div key={name} className="flex items-center gap-2 py-0.5">
                    <Glyph status="degraded" size={7} />
                    <span className="truncate">{name}: switched off by GitHub</span>
                  </div>
                ))}
                {!d.workflows?.length && !d.switchedOff?.length && <div className="text-ink-2">{r.message}</div>}
              </div>
            );
          })}
        </SystemLine>

        <SystemLine
          status={!lastSeed ? "unknown" : (SEED_STATUS[lastSeed.status] ?? "unknown")}
          label="Demo data"
          value={`${seeded7d.toLocaleString("en-US")} record${seeded7d === 1 ? "" : "s"} this week`}
        >
          <p className="mb-1 text-ink-2">Weekdays 10:00 and 16:00 {TZ_LABEL}.</p>
          {data.seedRuns
            .filter((r) => r.status !== "skipped")
            .slice(0, 6)
            .map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 py-0.5">
                <span className="flex min-w-0 items-center gap-2">
                  <Glyph status={SEED_STATUS[r.status] ?? "unknown"} size={7} />
                  <span className="truncate">
                    {PROJECT_NAMES[r.project] ?? r.project}
                    {isDry(r) ? " (dry run)" : ""}: {seedSummary(r)}
                  </span>
                </span>
                {r.run_url ? (
                  <a className="num link shrink-0 text-ink-2" href={r.run_url} target="_blank" rel="noreferrer">
                    {ago(r.started_at, now)}
                  </a>
                ) : (
                  <span className="num shrink-0 text-ink-2">{ago(r.started_at, now)}</span>
                )}
              </div>
            ))}
        </SystemLine>
      </ul>
    </section>
  );
}
