import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { OpsGroup, type OpView } from "@/components/console/OpsGroup";
import { Tag } from "@/components/console/Tag";
import { requireSession } from "@/lib/auth";
import { LIMITS, PROJECTS } from "@/lib/config";
import { dbConfigured } from "@/lib/db";
import { ago, clock, TZ_LABEL } from "@/lib/format";
import { canDispatch, latestRuns, type LatestRun } from "@/lib/github";
import { OPERATIONS, WORKFLOWS, workflowKey, type WorkflowRef } from "@/lib/operations";
import { loadDashboard, type LatestRow } from "@/lib/queries";
import { rollup } from "@/lib/types";

// "check" commands run a suite inside the server action; cold starts can take most of a minute.
export const maxDuration = 120;

export default function ConsolePage() {
  return (
    <div className="console min-h-dvh">
      <div className="mx-auto w-full max-w-[1120px] px-5 pb-16 sm:px-8">
        <Suspense fallback={<Boot />}>
          <Console />
        </Suspense>
      </div>
    </div>
  );
}

const GROUPS = [
  ...PROJECTS.map((p) => ({ id: p.id as string, name: p.name, stack: p.stack.join(" · "), url: p.url as string | null })),
  { id: "infra", name: "Infrastructure", stack: "TLS · GitHub Actions · this app", url: null },
];

// Components read top-down the way a request travels: page, API, data, then CI.
const KIND_ORDER = ["frontend", "api", "database", "storage", "freshness", "tls", "ci"];

async function Console() {
  await requireSession();
  if (!dbConfigured()) {
    return <p className="py-16">DATABASE_URL is not set. Run npm run db:migrate after setting it.</p>;
  }

  const [data, runs] = await Promise.all([loadDashboard(), latestRuns(WORKFLOWS)]);
  const now = data.generatedAt;
  const dispatch = canDispatch();
  const services = data.latest.filter((r) => r.kind !== "ci" && r.project !== "infra");
  const ok = services.filter((r) => r.status === "up").length;
  const fail = services.filter((r) => r.status === "down").length;
  const warn = services.filter((r) => r.status === "degraded").length;
  const projectsUp = PROJECTS.filter((p) => rollup(services.filter((r) => r.project === p.id).map((r) => r.status)) === "up").length;
  const runByKey = new Map(runs.map((r) => [r.key, r]));

  return (
    <>
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-crt-rule py-4">
        <div className="crt-glow text-[14px]">
          <span className="text-crt-hi">command-center</span>
          <span className="text-crt-dim">:</span>~/console<span className="text-crt-dim">$ </span>
          <span className="text-crt-hi">status --all</span>
          <span className="cursor" aria-hidden />
        </div>
        <nav className="flex gap-5 text-[12px]">
          <a href="#controls" className="crt-link">controls</a>
          <a href="#manual" className="crt-link">how it works</a>
          <Link href="/" className="crt-link">ledger</Link>
          <form action="/api/logout" method="post">
            <button className="crt-link">sign out</button>
          </form>
        </nav>
      </header>

      <p className="py-5 text-[12px] text-crt-dim">
        <span className="text-crt">{clock(now)} {TZ_LABEL}</span> · {projectsUp}/{PROJECTS.length} projects fully up · {ok} ok
        {warn > 0 && <span className="text-crt-amber"> · {warn} warn</span>}
        {fail > 0 && <span className="text-crt-red"> · {fail} fail</span>} · last full check{" "}
        {data.lastRunAt ? `${clock(data.lastRunAt)} (${ago(data.lastRunAt, now)})` : "never"} · workflow buttons{" "}
        {dispatch ? <span className="text-crt">enabled</span> : <span className="text-crt-amber">off, GITHUB_TOKEN not set</span>} · alerts{" "}
        {process.env.DISCORD_WEBHOOK_URL ? <span className="text-crt">to Discord</span> : <span className="text-crt-amber">off, DISCORD_WEBHOOK_URL not set</span>}
      </p>

      <section id="controls" aria-label="Controls" className="scroll-mt-4 space-y-10">
        {GROUPS.map((g) => {
          const rows = data.latest
            .filter((r) => (g.id === "infra" ? r.project === "infra" && (!r.target_id.endsWith(".runner") || r.status !== "up") : r.project === g.id))
            .sort((a, z) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(z.kind));
          const ops: OpView[] = OPERATIONS.filter((o) => o.group === g.id).map((o) => ({
            id: o.id,
            label: o.label,
            does: o.does,
            writes: o.kind === "workflow" ? o.writes : undefined,
            blocked: o.kind === "workflow" && !dispatch ? "needs GITHUB_TOKEN" : undefined,
          }));
          const refs = WORKFLOWS.filter((w) => OPERATIONS.some((o) => o.group === g.id && o.kind === "workflow" && workflowKey({ repo: o.repo, file: o.workflow }) === workflowKey(w)));
          return (
            <div key={g.id}>
              <h2 className="flex items-baseline gap-3">
                <span className="text-crt-dim">──</span>
                <span className="crt-glow text-[15px] font-medium text-crt-hi">{g.name}</span>
                <span aria-hidden className="h-px flex-1 translate-y-[-4px] bg-crt-rule" />
                <span className="hidden text-[11px] text-crt-dim sm:inline">{g.stack}</span>
              </h2>

              <ul className="mt-3" aria-label={`${g.name} components`}>
                {rows.length === 0 && <li className="text-crt-dim">No results yet. Run a check.</li>}
                {rows.map((r) => (
                  <ComponentLine key={r.target_id} row={r} now={now} />
                ))}
              </ul>

              {refs.length > 0 && (
                <ul className="mt-2 text-[12px]" aria-label={`${g.name} workflow runs`}>
                  {refs.map((w) => (
                    <RunLine key={workflowKey(w)} run={runByKey.get(workflowKey(w))} wf={w} now={now} />
                  ))}
                </ul>
              )}

              <div className="mt-4">
                <OpsGroup ops={ops} cwd={`~/${g.id}`} />
              </div>
            </div>
          );
        })}
      </section>

      <Manual dispatch={dispatch} />
    </>
  );
}

function ComponentLine({ row, now }: { row: LatestRow; now: number }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-0.5 sm:grid-cols-[auto_230px_minmax(0,1fr)_96px]">
      <Tag tag={row.status} />
      <span className="truncate text-crt-hi">{row.component}</span>
      <span className="col-start-2 truncate text-crt-dim sm:col-start-auto" title={row.message}>
        {row.latency_ms != null && <span className="text-crt">{row.latency_ms} ms · </span>}
        {row.message}
      </span>
      <span className="hidden text-right text-[12px] text-crt-dim sm:block">{ago(row.checked_at, now)}</span>
    </li>
  );
}

function RunLine({ run, wf, now }: { run: LatestRun | undefined; wf: WorkflowRef; now: number }) {
  // GitHub switches off scheduled workflows in a repo with no commits for 60 days.
  const off = run?.state && run.state !== "active" ? run.state.replace("_", " by ").replace("inactivity", "GitHub: 60 days without commits") : null;
  const tag =
    off
      ? "degraded"
      : !run || run.error || !run.status
      ? "unknown"
      : run.status !== "completed"
        ? "info"
        : run.conclusion === "success"
          ? "up"
          : run.conclusion === "failure" || run.conclusion === "timed_out"
            ? "down"
            : "unknown";
  const what = !run
    ? "not read"
    : run.error
      ? `could not read: ${run.error}`
      : !run.status
        ? "never run"
        : run.status !== "completed"
          ? `${run.status.replace("_", " ")} now`
          : `${run.conclusion ?? "done"} · ${run.event === "schedule" ? "scheduled" : run.event === "workflow_dispatch" ? "manual" : run.event} · ${ago(run.at, now)}`;
  return (
    <li className="flex flex-wrap gap-x-3 py-0.5">
      <Tag tag={tag} />
      <span className="text-crt-dim">last run of</span>
      <span>{wf.repo ? `${wf.repo.split("/")[1]}/` : ""}{wf.file}</span>
      <span className="text-crt-dim">{what}</span>
      {off && <span className="text-crt-amber">{off}</span>}
      {run?.url && (
        <a href={run.url} target="_blank" rel="noreferrer" className="crt-link text-crt-dim">
          log ↗
        </a>
      )}
    </li>
  );
}

/** How the whole system works, written as a man page. */
function Manual({ dispatch }: { dispatch: boolean }) {
  return (
    <section id="manual" aria-labelledby="manual-title" className="mt-16 scroll-mt-4 border-t border-crt-rule pt-8">
      <div className="flex justify-between text-crt-dim">
        <span>COMMAND-CENTER(1)</span>
        <span className="hidden sm:inline">Operations Manual</span>
        <span>COMMAND-CENTER(1)</span>
      </div>

      <h2 id="manual-title" className="sr-only">
        How it works
      </h2>

      <ManSection title="NAME">
        command-center: watches MediNexus, LogBase, Duologue AI and the Portfolio, tells you on Discord when something
        breaks or recovers, and keeps their demo data fresh so the projects look alive.
      </ManSection>

      <ManSection title="OVERVIEW">
        <p>Three jobs, all on free tiers, none needing your laptop:</p>
        <pre className="mt-3 overflow-x-auto text-[12px] leading-[1.45] text-crt" aria-label="Diagram: GitHub Actions calls this app every 45 minutes; it probes every project in parallel, stores results in Neon, alerts Discord on changes and serves this dashboard. Separately, GitHub Actions runs the seeders on weekdays and wakes Streamlit every 8 hours.">
{`  ┌──────────────────┐  every 45 min   ┌───────────────────────────┐
  │ GitHub Actions   │ ──────────────> │ POST /api/cron/check      │
  │ monitor.yml      │  Bearer secret  │ this app, on Vercel       │
  └──────────────────┘                 └─────────────┬─────────────┘
                                                     │ 6 suites in parallel, 95 s deadline each
       ┌─────────────┬─────────────┬─────────────────┼─────────────┬─────────────┐
       v             v             v                 v             v             v
   MediNexus     LogBase       Duologue AI       Portfolio     TLS certs     GitHub CI
   Netlify       Vercel        Streamlit         Netlify       7 hosts       5 repos
   Render API    Fly API ×2    Supabase DB
   TiDB Cloud    Neon, Astra   Supabase bucket
                                                     │
                                                     v
                                     ┌───────────────────────────────┐
                                     │ Neon Postgres                 │      status changed?
                                     │ check_results   alert_state   │ ───────────────────> Discord
                                     │ seed_runs       seed_records  │
                                     └───────────────┬───────────────┘
                                                     v
                                          ledger  +  this console

  ┌──────────────────┐  weekdays 10:00 + 16:00 ET   ┌──────────────────────────────────┐
  │ GitHub Actions   │ ───────────────────────────> │ your live apps, through their    │
  │ seed-*.yml       │  python seeders/*.py         │ real APIs: patients, logs, MP3s  │
  └──────────────────┘                              └──────────────────────────────────┘

  ┌──────────────────┐  every 8 h                   ┌──────────────────────────────────┐
  │ wake-streamlit   │ ───────────────────────────> │ headless Chromium opens Duologue │
  └──────────────────┘                              └──────────────────────────────────┘`}
        </pre>
      </ManSection>

      <ManSection title="A CHECK, STEP BY STEP">
        <ol className="list-none space-y-1">
          <Step n={1}>GitHub Actions (monitor.yml) calls /api/cron/check with CRON_SECRET. The endpoint refuses anything else.</Step>
          <Step n={2}>The runner starts six suites at once. Each makes real requests to your services, retries a failure once, and returns one row per component.</Step>
          <Step n={3}>All rows are saved to Neon in a single insert. Rows older than {LIMITS.retentionDays} days are deleted.</Step>
          <Step n={4}>Every row passes through the alert state machine. Only changes reach Discord.</Step>
          <Step n={5}>The ledger and this console read the newest row per component and the last 24 hours of history.</Step>
        </ol>
      </ManSection>

      <ManSection title="WHAT EACH SUITE PROBES">
        <dl className="space-y-2">
          {OPERATIONS.filter((o) => o.kind === "check").map((o) => (
            <div key={o.id} className="grid gap-x-4 sm:grid-cols-[120px_minmax(0,1fr)]">
              <dt className="text-crt-hi">{o.suite}</dt>
              <dd className="text-crt-dim">{o.does}.</dd>
            </div>
          ))}
        </dl>
      </ManSection>

      <ManSection title="STATES">
        <dl className="space-y-1">
          <State tag="up">Answered correctly. A free-tier API that wakes within {LIMITS.coldStartMs / 1000} s still counts as up, because Render and Fly sleep between checks.</State>
          <State tag="degraded">Answered, but slowly (a page over {LIMITS.slowWebMs / 1000} s, an API over {LIMITS.coldStartMs / 1000} s), with the wrong content, with data older than {LIMITS.staleAfterHours} h, or a certificate under {LIMITS.certWarnDays} days from expiry.</State>
          <State tag="down">No answer, an HTTP error, or the service reports its own dependency as failed (e.g. MediNexus reporting db: unreachable).</State>
          <State tag="unknown">Not checked: a key is missing, or something it depends on is down. Never alerts, never counts against uptime.</State>
        </dl>
      </ManSection>

      <ManSection title="ALERTS">
        <dl className="space-y-1">
          <Def term="down">on the first failing check; a reminder every 6 h while it stays down</Def>
          <Def term="degraded">after 2 checks in a row (45 to 90 min), once</Def>
          <Def term="recovered">when something you were alerted about is up again, with how long it was out</Def>
        </dl>
        <p className="mt-2 text-crt-dim">Needs DISCORD_WEBHOOK_URL. Checks run from this console go through the same rules.</p>
      </ManSection>

      <ManSection title="DEMO DATA">
        <dl className="space-y-1">
          <Def term="medinexus">signs in as the demo staff and works the clinic through the real API: registers patients, books open slots, moves earlier visits through check-in → vitals → consultation → bill, and collects payments. Patients are fictional Greater Boston residents with names in the mix of the US census, 555-01xx phone numbers and example.com emails</Def>
          <Def term="logbase">nothing of its own: MediNexus ships real logs to it on every request, and seed runs LogBase&apos;s own Generate and Ship Logs workflow (simulated auth, payment and gateway logs), which also runs daily at 09:00 UTC from the LogBase repo</Def>
          <Def term="duologue">runs the app&apos;s real pipeline headless: Groq writes a script, TTS voices it, the MP3 goes to Supabase</Def>
        </dl>
        <p className="mt-2 text-crt-dim">
          Every record created is listed in seed_records, so seeders/purge.py can remove exactly those and nothing else. GitHub cron only speaks UTC, so each run
          is scheduled at both its EDT and EST hour and the seeder runs only the one that matches New York time.
        </p>
      </ManSection>

      <ManSection title="CONSOLE COMMANDS">
        <dl className="space-y-1">
          <Def term="check">runs that project&apos;s suite here and now, saves the result and applies the alert rules, exactly as the monitor does</Def>
          <Def term="seed">starts the seed workflow on GitHub. Asks for a second press, because it writes to the live app</Def>
          <Def term="--dry-run">same workflow, reads and reports but writes nothing</Def>
          <Def term="wake">opens Duologue in a headless browser so Streamlit Cloud wakes it</Def>
          <Def term="monitor">runs the scheduled monitor now, which also proves the GitHub → Vercel path works</Def>
        </dl>
        {!dispatch && (
          <p className="mt-2 text-crt-amber">
            Workflow commands are off: set GITHUB_TOKEN to a fine-grained token with Actions: read and write on the control-center and Log_Analytics_System repos.
          </p>
        )}
      </ManSection>

      <ManSection title="WHERE THINGS LIVE">
        <dl className="space-y-1">
          <Def term="Vercel">this app and its environment variables: database URL, password, API keys</Def>
          <Def term="Neon">every check result, seed run and alert state</Def>
          <Def term="GitHub">the schedules (Actions) and the secrets they use</Def>
          <Def term="Discord">alerts</Def>
        </dl>
      </ManSection>
    </section>
  );
}

function ManSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-8">
      <h3 className="crt-glow font-medium text-crt-hi">{title}</h3>
      <div className="mt-2 pl-0 sm:pl-8 [&>:not(pre)]:max-w-[92ch]">{children}</div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[3ch_minmax(0,1fr)] gap-x-2">
      <span className="text-crt-dim">{n}.</span>
      <span>{children}</span>
    </li>
  );
}

function Def({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 sm:grid-cols-[120px_minmax(0,1fr)]">
      <dt className="text-crt-hi">{term}</dt>
      <dd className="text-crt-dim">{children}</dd>
    </div>
  );
}

function State({ tag, children }: { tag: "up" | "degraded" | "down" | "unknown"; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 sm:grid-cols-[120px_minmax(0,1fr)]">
      <dt>
        <Tag tag={tag} />
      </dt>
      <dd className="text-crt-dim">{children}</dd>
    </div>
  );
}

function Boot() {
  return (
    <div aria-busy aria-label="Loading" className="py-6 text-crt-dim">
      <div>command-center: reading results…</div>
      <div>
        <span className="cursor" aria-hidden />
      </div>
    </div>
  );
}
