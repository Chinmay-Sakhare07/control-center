"use client";

import { useRef, useState } from "react";
import type { HistoryPoint } from "@/lib/queries";

const W = 132;
const H = 34;
const PAD = 3;

/** Latency over 24h: one series, 2px line, crosshair + tooltip on hover. */
export function Sparkline({ points, label }: { points: HistoryPoint[]; label: string }) {
  const data = points.filter((p) => p.latencyMs !== null) as (HistoryPoint & { latencyMs: number })[];
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  if (data.length < 2) {
    return <div className="flex h-[34px] w-[132px] items-center text-[11px] text-ink-3">not enough data</div>;
  }

  const t0 = Date.parse(data[0].at);
  const t1 = Date.parse(data[data.length - 1].at);
  const max = Math.max(...data.map((d) => d.latencyMs));
  const x = (t: number) => PAD + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD * 2);
  const y = (v: number) => H - PAD - (v / Math.max(1, max)) * (H - PAD * 2);
  const path = data.map((d, i) => `${i ? "L" : "M"}${x(Date.parse(d.at)).toFixed(1)},${y(d.latencyMs).toFixed(1)}`).join("");

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestD = Infinity;
    data.forEach((d, i) => {
      const dist = Math.abs(x(Date.parse(d.at)) - px);
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    });
    setHover(best);
  };

  const h = hover !== null ? data[hover] : null;
  const hx = h ? x(Date.parse(h.at)) : 0;

  return (
    <div className="relative">
      <svg
        ref={ref}
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${label} latency, last 24 hours, peak ${max} ms`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        className="block cursor-crosshair overflow-visible"
      >
        <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} stroke="var(--grid)" strokeWidth={1} />
        <path d={path} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {h && (
          <>
            <line x1={hx} x2={hx} y1={0} y2={H} stroke="var(--text-muted)" strokeWidth={1} strokeDasharray="2 2" />
            <circle cx={hx} cy={y(h.latencyMs)} r={4} fill="var(--series-1)" stroke="var(--surface-1)" strokeWidth={2} />
          </>
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute bottom-10 z-20 w-max -translate-x-1/2 rounded-md border border-line bg-surface-1 px-2 py-1 text-xs shadow-lg"
          style={{ left: (hx / W) * 100 + "%" }}
        >
          <span className="font-medium text-ink tabular">{h.latencyMs.toLocaleString()} ms</span>
          <span className="text-ink-2"> · {new Date(h.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
        </div>
      )}
    </div>
  );
}
