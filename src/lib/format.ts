/**
 * Display formatting. Times are shown in New York time and labelled "ET": the seed jobs run on
 * an ET schedule, and the server (Vercel) renders in UTC, so the zone is set explicitly.
 */
export const DISPLAY_TZ = "America/New_York";
export const TZ_LABEL = "ET";

const clockFmt = new Intl.DateTimeFormat("en-US", { timeZone: DISPLAY_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: DISPLAY_TZ, month: "short", day: "numeric" });

/** "14:05" */
export function clock(t: string | number): string {
  return clockFmt.format(new Date(t));
}

/** "Dec 19 · 14:05" */
export function dayClock(t: string | number): string {
  const d = new Date(t);
  return `${dayFmt.format(d)} · ${clockFmt.format(d)}`;
}

/** "45 min", "3 h 10 min", "2 d 4 h" */
export function duration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "<1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 && d < 7 ? `${d} d ${h % 24} h` : `${d} d`;
}

export function ago(t: string | number | null, now: number): string {
  if (t === null) return "never";
  return `${duration(now - new Date(t).getTime())} ago`;
}

/** 0.99712 → "99.71%"; exactly 1 → "100%". */
export function pct(ratio: number): string {
  if (ratio >= 1) return "100%";
  return `${(Math.floor(ratio * 10_000) / 100).toFixed(2)}%`;
}

export function ms(n: number): string {
  return n >= 10_000 ? `${(n / 1000).toFixed(1)}\u00a0s` : `${n.toLocaleString("en-US")}\u00a0ms`;
}
