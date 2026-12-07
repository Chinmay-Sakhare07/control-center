import type { Status } from "@/lib/types";

export const STATUS_META: Record<Status, { label: string; color: string; icon: string }> = {
  up: { label: "Operational", color: "var(--status-good)", icon: "✓" },
  degraded: { label: "Degraded", color: "var(--status-warning)", icon: "!" },
  down: { label: "Down", color: "var(--status-critical)", icon: "✕" },
  unknown: { label: "Unknown", color: "var(--status-neutral)", icon: "?" },
};

/** Status never relies on color alone: icon + label always travel together. */
export function StatusIcon({ status, size = 18 }: { status: Status; size?: number }) {
  const m = STATUS_META[status];
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-black"
      style={{ width: size, height: size, background: m.color, fontSize: size * 0.6, lineHeight: 1 }}
    >
      {m.icon}
    </span>
  );
}

export function StatusBadge({ status, label }: { status: Status; label?: string }) {
  const m = STATUS_META[status];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 py-0.5 pl-1 pr-2.5 text-xs font-medium text-ink">
      <StatusIcon status={status} size={16} />
      {label ?? m.label}
    </span>
  );
}
