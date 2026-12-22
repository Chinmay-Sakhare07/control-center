import { JetBrains_Mono } from "next/font/google";
import { Suspense, type ReactNode } from "react";
import { Tag } from "@/components/console/Tag";
import { Terminal, type TermGroup, type TermOp } from "@/components/console/Terminal";
import { requireSession } from "@/lib/auth";
import { LIMITS, PROJECTS } from "@/lib/config";
import { dbConfigured } from "@/lib/db";
import { canDispatch, latestRuns } from "@/lib/github";
import { CHECK_ALL, commandOf, OPERATIONS, WORKFLOWS } from "@/lib/operations";
import { loadDashboard } from "@/lib/queries";

// "check" commands run a suite inside the server action; cold starts can take most of a minute.
export const maxDuration = 120;

// A terminal face for the terminal: crisper than Plex at small sizes, ligatures off.
const term = JetBrains_Mono({ variable: "--font-term", subsets: ["latin"], weight: ["400", "700"] });

export default function ConsolePage() {
  return (
    <div className={`console ${term.variable}`}>
      <Suspense fallback={<Boot />}>
        <Console />
      </Suspense>
    </div>
  );
}

const GROUPS: TermGroup[] = [
  ...PROJECTS.map((p) => ({ id: p.id as string, name: p.name, stack: p.stack.join(" · "), url: p.url as string | null })),
  { id: "infra", name: "Infrastructure", stack: "TLS · GitHub Actions · this app", url: null },
];

async function Console() {
  await requireSession();
  if (!dbConfigured()) {
    return <p className="p-5">DATABASE_URL is not set. Run npm run db:migrate after setting it.</p>;
  }

  const [data, runs] = await Promise.all([loadDashboard(), latestRuns(WORKFLOWS)]);
  const dispatch = canDispatch();
  const ops: TermOp[] = [
    ...OPERATIONS.map((o) => ({
      id: o.id,
      cmd: commandOf(o),
      group: o.group,
      does: o.does,
      writes: o.kind === "workflow" ? o.writes : undefined,
      blocked: o.kind === "workflow" && !dispatch ? "workflow commands are off: GITHUB_TOKEN is not set" : undefined,
    })),
    { id: CHECK_ALL, cmd: "check all", group: "infra", does: "Run every suite now, as the monitor does" },
  ];

  return (
    <Terminal
      rows={data.latest}
      runs={runs}
      groups={GROUPS}
      ops={ops}
      dispatch={dispatch}
      alerts={Boolean(process.env.DISCORD_WEBHOOK_URL)}
      lastRunAt={data.lastRunAt}
      now={data.generatedAt}
      manual={<Manual dispatch={dispatch} />}
    />
  );
}

/** How the whole system works, written as a man page. */
function Manual({ dispatch }: { dispatch: boolean }) {
  return (
    <section aria-labelledby="manual-title" className="max-w-[100ch]">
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
          <Def term="check">runs a suite here and now (a project, tls, ci, or all), saves the result and applies the alert rules, exactly as the monitor does</Def>
          <Def term="seed">starts the project&apos;s seed workflow on GitHub. Asks Proceed? [y/N] first, because it writes to the live app</Def>
          <Def term="--dry-run">same workflow, reads and reports but writes nothing</Def>
          <Def term="wake">opens Duologue in a headless browser so Streamlit Cloud wakes it</Def>
          <Def term="monitor">runs the scheduled monitor now, which also proves the GitHub → Vercel path works</Def>
          <Def term="status, runs">print the latest results and the latest run of every workflow, as of when the page loaded or the last check</Def>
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
    <div className="mt-5">
      <h3 className="font-bold text-crt-hi">{title}</h3>
      <div className="mt-1 pl-0 sm:pl-[4ch]">{children}</div>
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
    <div aria-busy aria-label="Loading" className="h-dvh px-3 pt-3 text-crt-dim sm:px-5">
      <div>command-center: reading results…</div>
      <div>
        <span className="term-cursor"> </span>
      </div>
    </div>
  );
}
