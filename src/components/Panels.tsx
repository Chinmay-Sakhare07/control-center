import type { WorkflowSummary } from "@/lib/checks/infra";
import type { StatusChange } from "@/lib/derive";
import { ago, clock, dayClock, TZ_LABEL } from "@/lib/format";
import type { DashboardData, LatestRow, SeedRun } from "@/lib/queries";
import type { Status } from "@/lib/types";
import { Glyph, StatusMark } from "./Status";

const PROJECT_NAMES: Record<string, string> = {
  medinexus: "MediNexus",
  logbase: "LogBase",
  duologue: "Duologue AI",
  portfolio: "Portfolio",
  infra: "Command Center",
};

/** A titled block under a strong rule. No box, no shadow: the rule is the container. */
export function Section({ title, note, children, className = "" }: { title: string; note?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`border-t border-rule-strong pt-3 ${className}`}>
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-semibold tracking-[-0.005em]">{title}</h2>
        {note && <div className="text-[12px] text-ink-3">{note}</div>}
      </header>
      {children}
    </section>
  );
}

// ─── Change log ───────────────────────────────────────────────────────────────

function verb(c: StatusChange): string {
  if (c.to === "up") return "Recovered";
  if (c.to === "down") return "Went down";
  return c.from === "down" ? "Partly recovered" : "Degraded";
}

export function ChangeLog({ changes }: { changes: StatusChange[] }) {
  return (
    <Section title="Changes" note={`Last 24 h · ${TZ_LABEL}`}>
      {changes.length === 0 ? (
        <p className="text-ink-2">No status changes in the last 24 hours.</p>
      ) : (
        <ol className="space-y-0">
          {changes.map((c) => (
            <li key={`${c.targetId}-${c.at}`} className="grid grid-cols-[44px_34px_1fr] items-baseline gap-x-3 border-b border-rule py-2 last:border-b-0">
              <time className="num text-[12px] text-ink-2" dateTime={c.at}>
                {clock(c.at)}
              </time>
              <span className="flex translate-y-[1px] items-center gap-1" aria-label={`from ${c.from} to ${c.to}`}>
                <Glyph status={c.from} size={8} />
                <span className="text-[10px] text-ink-3">›</span>
                <Glyph status={c.to} size={8} />
              </span>
              <span className="min-w-0">
                <span className="font-medium">{verb(c)}</span>
                <span className="text-ink-2">
                  {" "}
                  · {PROJECT_NAMES[c.project] ?? c.project} {c.component}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

// ─── Seed runs ────────────────────────────────────────────────────────────────

const SEED_STATUS: Record<string, Status> = { success: "up", partial: "degraded", failed: "down", running: "unknown", skipped: "unknown" };
const SEED_WORD: Record<string, string> = { success: "Success", partial: "Partial", failed: "Failed", running: "Running", skipped: "Skipped" };

function created(run: SeedRun): string {
  const s = run.summary ?? {};
  const parts = Object.entries(s)
    .filter(([, v]) => typeof v === "number" && v > 0)
    .map(([k, v]) => `${(v as number).toLocaleString("en-US")} ${k.replace(/_/g, " ")}`);
  if (parts.length) return parts.join(", ");
  return run.status === "skipped" ? String((s as { reason?: string }).reason ?? "outside the seed window") : "nothing created";
}

export function SeedLedger({ data, now }: { data: DashboardData; now: number }) {
  const byProject = new Map<string, { total: number; last7d: number }>();
  for (const t of data.seedTotals) {
    const cur = byProject.get(t.project) ?? { total: 0, last7d: 0 };
    byProject.set(t.project, { total: cur.total + t.total, last7d: cur.last7d + t.last7d });
  }

  return (
    <Section title="Seed activity" note={`Weekdays 10:00 & 16:00 ${TZ_LABEL}`}>
      <dl className="mb-5 grid grid-cols-3 border-y border-rule">
        {["medinexus", "logbase", "duologue"].map((p, i) => {
          const t = byProject.get(p);
          const last = data.seedRuns.find((r) => r.project === p && r.status !== "skipped");
          return (
            <div key={p} className={`px-4 py-3 ${i ? "border-l border-rule" : "pl-0"}`}>
              <dt className="label">{PROJECT_NAMES[p]}</dt>
              <dd className="num mt-1 text-[24px] leading-none font-medium">{(t?.last7d ?? 0).toLocaleString("en-US")}</dd>
              <dd className="mt-1.5 text-[12px] text-ink-2">
                records this week
                <br />
                {last ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Glyph status={SEED_STATUS[last.status] ?? "unknown"} size={8} />
                    last run {ago(last.started_at, now)}
                  </span>
                ) : (
                  "no runs yet"
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      {data.seedRuns.length === 0 ? (
        <p className="text-ink-2">No seed runs yet. Start each seed workflow once from the Actions tab.</p>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[560px] text-left">
            <thead>
              <tr className="border-b border-rule">
                <th className="label pb-2 font-medium">Started · {TZ_LABEL}</th>
                <th className="label pb-2 font-medium">Project</th>
                <th className="label pb-2 font-medium">Result</th>
                <th className="label pb-2 font-medium">Created</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {data.seedRuns.slice(0, 12).map((r) => (
                <tr key={r.id} className="border-b border-rule align-top last:border-b-0">
                  <td className="num py-2 pr-4 text-[12px] whitespace-nowrap text-ink-2">{dayClock(r.started_at)}</td>
                  <td className="py-2 pr-4 whitespace-nowrap">{PROJECT_NAMES[r.project] ?? r.project}</td>
                  <td className="py-2 pr-4">
                    <StatusMark status={SEED_STATUS[r.status] ?? "unknown"} label={SEED_WORD[r.status] ?? r.status} size={9} className="text-[13px]" />
                  </td>
                  <td className="py-2 pr-4 text-ink-2">
                    {created(r)}
                    {r.trigger.endsWith("-dry") && <span className="label ml-2">dry run</span>}
                    {r.error && <div className="mt-0.5 text-[12px] text-ink">{r.error.slice(0, 180)}</div>}
                  </td>
                  <td className="py-2 text-right text-[12px] whitespace-nowrap">
                    {r.run_url && (
                      <a className="link text-ink-2 hover:text-ink" href={r.run_url} target="_blank" rel="noreferrer">
                        Log ↗
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ─── GitHub Actions ───────────────────────────────────────────────────────────

function workflowStatus(w: WorkflowSummary): Status {
  if (w.status !== "completed") return "unknown";
  if (w.conclusion === "success") return "up";
  if (w.conclusion === "failure" || w.conclusion === "timed_out") return "down";
  return "degraded";
}

export function ActionsList({ rows, now }: { rows: LatestRow[]; now: number }) {
  const ci = rows.filter((r) => r.kind === "ci");
  return (
    <Section title="GitHub Actions" note="Latest run per workflow">
      {ci.length === 0 && <p className="text-ink-2">No data yet.</p>}
      <div className="space-y-4">
        {ci.map((r) => {
          const d = (r.details ?? {}) as { repo?: string; workflows?: WorkflowSummary[] };
          return (
            <div key={r.target_id}>
              <div className="num mb-1 text-[12px] text-ink-2">{d.repo ?? r.component}</div>
              {!d.workflows?.length ? (
                <p className="text-[13px] text-ink-3">{r.message}</p>
              ) : (
                <ul>
                  {d.workflows.map((w) => (
                    <li key={w.name} className="flex items-baseline justify-between gap-3 border-b border-rule py-1.5 text-[13px] last:border-b-0">
                      <a href={w.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 hover:underline">
                        <Glyph status={workflowStatus(w)} size={9} />
                        <span className="truncate">{w.name}</span>
                      </a>
                      <span className="num shrink-0 text-[12px] text-ink-2">
                        {w.status === "completed" ? w.conclusion : w.status} · {ago(w.at, now)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

// ─── TLS certificates ─────────────────────────────────────────────────────────

interface CertInfo {
  host: string;
  status: Status;
  daysLeft: number | null;
  issuer: string | null;
  error?: string;
}

const CERT_SCALE_DAYS = 90; // Let's Encrypt's lifetime; longer certs just read as a full bar

export function Certificates({ rows }: { rows: LatestRow[] }) {
  const tls = rows.find((r) => r.target_id === "infra.tls");
  const certs = ((tls?.details as { certs?: CertInfo[] } | null)?.certs ?? []).sort((a, b) => (a.daysLeft ?? -1) - (b.daysLeft ?? -1));
  const runnerErrors = rows.filter((r) => r.target_id.endsWith(".runner") && r.status !== "up");

  return (
    <Section title="TLS certificates" note="Warns under 14 days">
      {runnerErrors.map((r) => (
        <p key={r.target_id} className="mb-3 flex items-baseline gap-2 text-[13px]">
          <Glyph status="down" size={9} />
          <span>
            <span className="font-medium">{r.component}:</span> <span className="text-ink-2">{r.message}</span>
          </span>
        </p>
      ))}
      {certs.length === 0 ? (
        <p className="text-ink-2">No data yet.</p>
      ) : (
        <ul>
          {certs.map((c) => {
            const fill = c.status === "down" ? "var(--status-critical)" : c.status === "degraded" ? "var(--status-warning)" : "var(--ink-3)";
            const share = c.daysLeft === null ? 0 : Math.max(0, Math.min(1, c.daysLeft / CERT_SCALE_DAYS));
            return (
              <li key={c.host} className="grid grid-cols-[1fr_56px_52px] items-center gap-x-3 border-b border-rule py-1.5 last:border-b-0">
                <span className="flex min-w-0 items-center gap-2" title={c.error ?? c.issuer ?? undefined}>
                  <Glyph status={c.status} size={9} />
                  <span className="num truncate text-[12px]">{c.host}</span>
                </span>
                <span className="h-[4px] bg-wash" aria-hidden>
                  <span className="block h-full" style={{ width: `${share * 100}%`, background: fill }} />
                </span>
                <span className="num text-right text-[12px]">{c.daysLeft === null ? "—" : `${c.daysLeft} d`}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
