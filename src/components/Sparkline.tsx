"use client";

import { useRef, useState } from "react";
import type { HistoryPoint } from "@/lib/queries";

const W = 104;
const H = 22;
const PAD = 3;

const hhmm = (t: string) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Latency over 24h: one series in ink (status colors are reserved), crosshair + tooltip on hover. */
export function Sparkline({ points, label }: { points: HistoryPoint[]; label: string }) {
  const data = points.filter((p) => p.latencyMs !== null) as (HistoryPoint & { latencyMs: number })[];
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  if (data.length < 2) return <div className="h-[22px] w-[104px]" aria-hidden />;

  const t0 = Date.parse(data[0].at);
  const t1 = Date.parse(data[data.length - 1].at);
  const max = Math.max(...data.map((d) => d.latencyMs));
  const x = (t: number) => PAD + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD * 2);
  const y = (v: number) => H - PAD - (v / Math.max(1, max)) * (H - PAD * 2);
  const path = data.map((d, i) => `${i ? "L" : "M"}${x(Date.parse(d.at)).toFixed(1)},${y(d.latencyMs).toFixed(1)}`).join("");
  const last = data[data.length - 1];

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < data.length; i++) {
      if (Math.abs(x(Date.parse(data[i].at)) - px) < Math.abs(x(Date.parse(data[best].at)) - px)) best = i;
    }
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
        aria-label={`${label} response time over 24 hours: peak ${max.toLocaleString()} ms, latest ${last.latencyMs.toLocaleString()} ms`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        className="block cursor-crosshair overflow-visible"
      >
        <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--rule)" strokeWidth={1} />
        <path d={path} fill="none" stroke="var(--ink-2)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        {h ? (
          <>
            <line x1={hx} x2={hx} y1={-2} y2={H} stroke="var(--ink)" strokeWidth={1} />
            <circle cx={hx} cy={y(h.latencyMs)} r={4} fill="var(--ink)" stroke="var(--paper)" strokeWidth={2} />
          </>
        ) : (
          <circle cx={x(Date.parse(last.at))} cy={y(last.latencyMs)} r={2.25} fill="var(--ink)" />
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute bottom-[30px] z-30 w-max -translate-x-1/2 bg-ink px-2.5 py-1.5 text-[12px] leading-snug text-paper"
          style={{ left: `${(hx / W) * 100}%` }}
        >
          <span className="num">{h.latencyMs.toLocaleString()} ms</span>
          <span className="num opacity-70"> · {hhmm(h.at)}</span>
        </div>
      )}
    </div>
  );
}
