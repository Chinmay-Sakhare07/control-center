import type { Status } from "@/lib/types";

/**
 * One glyph per state, distinct in shape as well as color (so it survives color blindness,
 * print and forced-colors): ● up, ▲ degraded, ■ down, ○ not checked. Always shown with a word.
 */
export const STATUS_META: Record<Status, { label: string; color: string }> = {
  up: { label: "Operational", color: "var(--status-good)" },
  degraded: { label: "Degraded", color: "var(--status-warning)" },
  down: { label: "Down", color: "var(--status-critical)" },
  unknown: { label: "Not checked", color: "var(--status-neutral)" },
};

export function Glyph({ status, size = 10 }: { status: Status; size?: number }) {
  const c = STATUS_META[status].color;
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden className="shrink-0" style={{ overflow: "visible" }}>
      {status === "up" && <circle cx="5" cy="5" r="4.4" fill={c} />}
      {status === "degraded" && (
        // Warning yellow is light on paper; a thin ink edge keeps the shape legible.
        <path d="M5 .4 9.7 9.3H.3Z" fill={c} stroke="var(--ink)" strokeOpacity=".35" strokeWidth=".7" strokeLinejoin="round" />
      )}
      {status === "down" && <rect x=".6" y=".6" width="8.8" height="8.8" fill={c} />}
      {status === "unknown" && <circle cx="5" cy="5" r="3.8" fill="none" stroke={c} strokeWidth="1.4" />}
    </svg>
  );
}

/** Glyph + word. The word is ink, never the status color. */
export function StatusMark({ status, label, size = 10, className = "" }: { status: Status; label?: string; size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[7px] whitespace-nowrap ${className}`}>
      <Glyph status={status} size={size} />
      <span>{label ?? STATUS_META[status].label}</span>
    </span>
  );
}
