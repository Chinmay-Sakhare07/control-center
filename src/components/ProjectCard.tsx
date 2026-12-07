import type { HistoryPoint, LatestRow } from "@/lib/queries";
import type { ProjectMeta } from "@/lib/types";
import { rollup } from "@/lib/types";
import { Sparkline } from "./Sparkline";
import { StatusBadge, StatusIcon } from "./StatusBadge";
import { StatusStrip } from "./StatusStrip";

const KIND_ORDER = ["frontend", "api", "database", "storage", "freshness", "ci"];

export function ProjectCard({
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
  const ci = sorted.find((r) => r.kind === "ci");

  return (
    <section className="rounded-xl border border-line bg-surface-1">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold text-ink">{project.name}</h2>
            <StatusBadge status={overall} />
          </div>
          <p className="mt-0.5 text-sm text-ink-2">{project.tagline}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {project.stack.map((s) => (
              <span key={s} className="rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-2">
                {s}
              </span>
            ))}
          </div>
        </div>
        <div className="flex gap-3 text-sm">
          <a className="text-series-1 hover:underline" href={project.url} target="_blank" rel="noreferrer">
            Open site ↗
          </a>
          <a className="text-series-1 hover:underline" href={`https://github.com/${project.repo}`} target="_blank" rel="noreferrer">
            Repo ↗
          </a>
        </div>
      </header>

      {sorted.length === 0 ? (
        <p className="px-5 py-6 text-sm text-ink-2">No checks recorded yet — run the monitor once.</p>
      ) : (
        <ul className="divide-y divide-line">
          {sorted
            .filter((r) => r.kind !== "ci")
            .map((r) => {
              const pts = history[r.target_id] ?? [];
              const up = uptime[r.target_id];
              const hint = (r.details as { hint?: string } | null)?.hint;
              const showLatency = pts.some((p) => p.latencyMs !== null);
              return (
                <li key={r.target_id} className="grid grid-cols-1 gap-3 px-5 py-3.5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_132px_64px] md:items-center">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5">
                      <StatusIcon status={r.status} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink">{r.component}</div>
                      <div className="truncate text-xs text-ink-2" title={r.message}>
                        {r.message}
                      </div>
                      {hint && r.status !== "up" && <div className="mt-1 text-xs text-ink-2">→ {hint}</div>}
                    </div>
                  </div>
                  <StatusStrip points={pts} now={now} label={r.component} />
                  {showLatency ? <Sparkline points={pts} label={r.component} /> : <div className="hidden md:block" />}
                  <div className="text-right">
                    <div className="text-sm font-medium text-ink tabular">{up == null ? "—" : `${(up * 100).toFixed(up === 1 ? 0 : 1)}%`}</div>
                    <div className="text-[10px] text-ink-3">7d uptime</div>
                  </div>
                </li>
              );
            })}
        </ul>
      )}

      {ci && (
        <footer className="flex items-center gap-2 border-t border-line px-5 py-3 text-xs text-ink-2">
          <StatusIcon status={ci.status} size={14} />
          <span className="font-medium text-ink">GitHub Actions</span>
          <span className="truncate">{ci.message}</span>
        </footer>
      )}
    </section>
  );
}
