"use client";

import { useState } from "react";
import type { HistoryPoint } from "@/lib/queries";
import { STATUS_RANK, type Status } from "@/lib/types";
import { STATUS_META } from "./StatusBadge";

// 24h in 1-hour buckets: with a check every 45 min, each hour holds one or two checks
// (30-minute buckets would leave every other cell empty).
const BUCKETS = 24;
const BUCKET_MS = 60 * 60 * 1000;

interface Bucket {
  start: number;
  status: Status | null;
  count: number;
  avgMs: number | null;
}

function bucketize(points: HistoryPoint[], now: number): Bucket[] {
  const start = now - BUCKETS * BUCKET_MS;
  const buckets: Bucket[] = Array.from({ length: BUCKETS }, (_, i) => ({ start: start + i * BUCKET_MS, status: null, count: 0, avgMs: null }));
  const sums = new Array(BUCKETS).fill(0);
  const ns = new Array(BUCKETS).fill(0);
  for (const p of points) {
    const i = Math.floor((Date.parse(p.at) - start) / BUCKET_MS);
    if (i < 0 || i >= BUCKETS) continue;
    const b = buckets[i];
    b.count++;
    if (!b.status || STATUS_RANK[p.status] > STATUS_RANK[b.status]) b.status = p.status;
    if (p.latencyMs !== null) {
      sums[i] += p.latencyMs;
      ns[i]++;
    }
  }
  buckets.forEach((b, i) => (b.avgMs = ns[i] ? Math.round(sums[i] / ns[i]) : null));
  return buckets;
}

const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** 24h status timeline: each cell is the worst status seen in its 30-minute window. */
export function StatusStrip({ points, now, label }: { points: HistoryPoint[]; now: number; label: string }) {
  const buckets = bucketize(points, now);
  const [hover, setHover] = useState<number | null>(null);
  const h = hover !== null ? buckets[hover] : null;

  return (
    <div className="relative">
      <div className="flex h-5 items-stretch gap-[2px]" role="img" aria-label={`${label}: status over the last 24 hours`} onMouseLeave={() => setHover(null)}>
        {buckets.map((b, i) => (
          <div
            key={i}
            className="flex-1 py-0"
            onMouseEnter={() => setHover(i)}
            // Hit target is the full cell height; the visible bar is the same so it stays thin but easy to hover.
          >
            <div
              className="h-full rounded-[2px] transition-opacity"
              style={{
                background: b.status ? STATUS_META[b.status].color : "var(--strip-empty)",
                opacity: hover === null || hover === i ? 1 : 0.55,
              }}
            />
          </div>
        ))}
      </div>
      {h && (
        <div
          className="pointer-events-none absolute bottom-7 z-20 w-max -translate-x-1/2 rounded-md border border-line bg-surface-1 px-2.5 py-1.5 text-xs shadow-lg"
          style={{ left: `${((hover! + 0.5) / BUCKETS) * 100}%` }}
        >
          <div className="text-ink-2">
            {fmtTime(h.start)} – {fmtTime(h.start + BUCKET_MS)}
          </div>
          {h.status ? (
            <div className="mt-0.5 font-medium text-ink">
              {STATUS_META[h.status].label} · {h.count} check{h.count === 1 ? "" : "s"}
              {h.avgMs !== null && <span className="text-ink-2"> · avg {h.avgMs} ms</span>}
            </div>
          ) : (
            <div className="mt-0.5 text-ink-2">No checks</div>
          )}
        </div>
      )}
      <div className="mt-1 flex justify-between text-[10px] text-ink-3">
        <span>24h ago</span>
        <span>now</span>
      </div>
    </div>
  );
}
