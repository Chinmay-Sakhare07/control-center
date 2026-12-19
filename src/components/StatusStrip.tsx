"use client";

import { useState } from "react";
import type { HistoryPoint } from "@/lib/queries";
import { STATUS_RANK, type Status } from "@/lib/types";
import { Glyph, STATUS_META } from "./Status";

// 24h in 1-hour cells: with a check every 45 min, each hour holds one or two checks
// (30-minute cells would leave every other one empty).
const CELLS = 24;
const CELL_MS = 60 * 60 * 1000;

interface Cell {
  start: number;
  status: Status | null; // worst status seen in the hour; null = no check ran
  count: number;
  avgMs: number | null;
}

function toCells(points: HistoryPoint[], now: number): Cell[] {
  const start = now - CELLS * CELL_MS;
  const cells: Cell[] = Array.from({ length: CELLS }, (_, i) => ({ start: start + i * CELL_MS, status: null, count: 0, avgMs: null }));
  const sum = new Array(CELLS).fill(0);
  const n = new Array(CELLS).fill(0);
  for (const p of points) {
    const i = Math.floor((Date.parse(p.at) - start) / CELL_MS);
    if (i < 0 || i >= CELLS) continue;
    const c = cells[i];
    c.count++;
    if (!c.status || STATUS_RANK[p.status] > STATUS_RANK[c.status]) c.status = p.status;
    if (p.latencyMs !== null) {
      sum[i] += p.latencyMs;
      n[i]++;
    }
  }
  cells.forEach((c, i) => (c.avgMs = n[i] ? Math.round(sum[i] / n[i]) : null));
  return cells;
}

// Color only where attention is needed: a healthy hour is a quiet tick, not a green block.
const FILL: Record<Status, string> = {
  up: "var(--tick)",
  degraded: "var(--status-warning)",
  down: "var(--status-critical)",
  unknown: "transparent",
};

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function summary(cells: Cell[]): string {
  const by = { up: 0, degraded: 0, down: 0, unknown: 0, none: 0 };
  for (const c of cells) by[c.status ?? "none"]++;
  const parts = [
    by.down && `${by.down} h down`,
    by.degraded && `${by.degraded} h degraded`,
    by.up && `${by.up} h without issues`,
    by.unknown && `${by.unknown} h not checked`,
    by.none && `${by.none} h with no data`,
  ].filter(Boolean);
  return parts.join(", ");
}

/** Status over the last 24 hours, one cell per hour, worst status wins. */
export function StatusStrip({ points, now, label }: { points: HistoryPoint[]; now: number; label: string }) {
  const cells = toCells(points, now);
  const [hover, setHover] = useState<number | null>(null);
  const h = hover !== null ? cells[hover] : null;

  return (
    <div className="relative w-full">
      <div className="flex h-[18px] gap-[2px]" role="img" aria-label={`${label}, last 24 hours: ${summary(cells)}`} onMouseLeave={() => setHover(null)}>
        {cells.map((c, i) => (
          <div key={i} className="flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(i)}>
            <div
              className="w-full"
              style={
                c.status === null
                  ? { height: 1, background: "var(--rule)" }
                  : c.status === "unknown"
                    ? { height: "100%", boxShadow: "inset 0 0 0 1px var(--rule)" }
                    : { height: "100%", background: FILL[c.status], opacity: hover === null || hover === i ? 1 : 0.6 }
              }
            />
          </div>
        ))}
      </div>
      {h && (
        <div
          className="pointer-events-none absolute bottom-[26px] z-30 w-max -translate-x-1/2 bg-ink px-2.5 py-1.5 text-[12px] leading-snug text-paper"
          style={{ left: `${((hover! + 0.5) / CELLS) * 100}%` }}
        >
          <div className="num text-[11px] opacity-70">
            {hhmm(h.start)}–{hhmm(h.start + CELL_MS)}
          </div>
          {h.status ? (
            <div className="mt-0.5 flex items-center gap-1.5">
              <Glyph status={h.status} size={9} />
              <span>{STATUS_META[h.status].label}</span>
              <span className="num opacity-70">
                · {h.count} check{h.count === 1 ? "" : "s"}
                {h.avgMs !== null && ` · ${h.avgMs.toLocaleString()} ms`}
              </span>
            </div>
          ) : (
            <div className="mt-0.5 opacity-70">No checks this hour</div>
          )}
        </div>
      )}
    </div>
  );
}
