import { currentSince, medianLatency } from "@/lib/derive";
import { duration, ms, pct } from "@/lib/format";
import type { HistoryPoint, LatestRow } from "@/lib/queries";
import { rollup, type ProjectMeta } from "@/lib/types";
import { Sparkline } from "./Sparkline";
import { Glyph, StatusMark } from "./Status";
import { StatusStrip } from "./StatusStrip";

const KIND_ORDER = ["frontend", "api", "database", "storage", "freshness", "ci"];

// One grid shared by the header and every row, so the columns line up down the whole page.
const COLS = "lg:grid-cols-[124px_minmax(170px,0.9fr)_minmax(0,1.5fr)_minmax(168px,216px)_158px_68px]";

export function LedgerHeader() {
  return (
    <div className={`hidden gap-x-6 pb-2 lg:grid ${COLS}`}>
      <span className="label">Status</span>
      <span className="label">Component</span>
      <span className="label">Last result</span>
      <span className="label flex justify-between" title="One cell per hour; the worst status in that hour">
        <span>−24 h</span>
        <span>Now</span>
      </span>
      <span className="label">Response · median</span>
      <span className="label text-right">7 days</span>
    </div>
  );
}

export function ProjectGroup({
  project,
  rows,
  history,
  uptime,
  now,
}: {
  project: ProjectMeta;
  rows: LatestRow[];
  history: Record<string, HistoryPoint[]>;
  uptime: Record<string, number | null>;
  now: number;
}) {
  const sorted = [...rows].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const overall = rollup(sorted.filter((r) => r.kind !== "ci").map((r) => r.status));

  return (
    <section aria-labelledby={`p-${project.id}`} className="border-t border-rule-strong pt-3">
      <header className="mb-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <div className="flex min-w-0 items-baseline gap-3">
          <span className="translate-y-[1px] self-center">
            <Glyph status={overall} size={11} />
          </span>
          <h2 id={`p-${project.id}`} className="text-[17px] font-semibold tracking-[-0.01em]">
            {project.name}
          </h2>
          <p className="hidden truncate text-ink-2 sm:block">{project.tagline}</p>
        </div>
        <div className="flex items-baseline gap-5 text-[12px]">
          <span className="num hidden text-ink-3 md:inline">{project.stack.join(" · ")}</span>
          <a className="link text-ink-2 hover:text-ink" href={project.url} target="_blank" rel="noreferrer">
            Site ↗
          </a>
          <a className="link text-ink-2 hover:text-ink" href={`https://github.com/${project.repo}`} target="_blank" rel="noreferrer">
            Repo ↗
          </a>
        </div>
      </header>

      {sorted.length === 0 ? (
        <p className="py-4 text-ink-2">No checks recorded yet. Run the monitor once.</p>
      ) : (
        <ul>
          {sorted.map((r) => (
            <Row key={r.target_id} row={r} points={history[r.target_id] ?? []} uptime={uptime[r.target_id]} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ row: r, points, uptime, now }: { row: LatestRow; points: HistoryPoint[]; uptime: number | null | undefined; now: number }) {
  const hint = (r.details as { hint?: string } | null)?.hint;
  const unchecked = r.status === "unknown";
  const since = r.status !== "up" && !unchecked ? currentSince(points, r.status) : null;
  const median = medianLatency(points);
  // CI rows time the GitHub API and unchecked rows time an error response: neither is the service's speed.
  const hasLatency = r.kind !== "ci" && !unchecked && points.some((p) => p.latencyMs !== null);
  const label = r.kind === "ci" ? "GitHub Actions" : r.component;

  return (
    <li className={`grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 border-b border-rule py-2.5 last:border-b-0 lg:items-center ${COLS}`}>
      <StatusMark status={r.status} className={`order-1 text-[13px] ${unchecked ? "text-ink-3" : ""}`} />

      <div className={`order-3 col-span-2 font-medium lg:order-2 lg:col-span-1 ${unchecked ? "text-ink-2" : ""}`}>{label}</div>

      <div className={`order-4 col-span-2 min-w-0 lg:order-3 lg:col-span-1 ${unchecked ? "text-ink-3" : "text-ink-2"}`}>
        <div className="truncate" title={r.message}>
          {r.message}
        </div>
        {(since || (hint && !unchecked)) && (
          <div className="mt-0.5 text-[12px] text-ink-2">
            {since ? (
              <span className="num text-ink">for {duration(now - Date.parse(since))}</span>
            ) : r.status !== "up" ? (
              <span className="num text-ink">for 24 h or more</span>
            ) : null}
            {hint && r.status !== "up" && <span> · {hint}</span>}
          </div>
        )}
      </div>

      <div className="order-5 col-span-2 lg:order-4 lg:col-span-1">
        <StatusStrip points={points} now={now} label={label} />
      </div>

      <div className="order-6 hidden items-center gap-3 lg:flex">
        {hasLatency ? (
          <>
            <Sparkline points={points} label={label} />
            <span className="num text-[12px] whitespace-nowrap text-ink-2">{median === null ? "" : ms(median)}</span>
          </>
        ) : (
          <span className="text-[12px] text-ink-3">—</span>
        )}
      </div>

      <div className="num order-2 text-right text-[13px] lg:order-7">{uptime == null ? <span className="text-ink-3">—</span> : pct(uptime)}</div>
    </li>
  );
}
