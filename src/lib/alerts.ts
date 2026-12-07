import { PROJECTS } from "./config";
import { sql } from "./db";
import type { CheckResult, Status } from "./types";

/**
 * Discord alerts on status *changes*. The monitor runs every 45 min and every probe already
 * retries once (and a cold start counts as up), so one failing check is a real signal:
 *   down      → on the first failing check; reminder every 6h while it stays down
 *   degraded  → after 2 consecutive checks (~45-90 min), once
 *   recovered → when something we alerted about is back up, with how long it was out
 * "unknown" (not configured) never alerts. Without DISCORD_WEBHOOK_URL this is a no-op.
 */

const DOWN_AFTER = 1;
const DEGRADED_AFTER = 2;
const REMIND_HOURS = 6;

const COLORS = { down: 0xdc3c3d, degraded: 0xfbb315, up: 0x0aac23 } as const;

interface StateRow {
  target_id: string;
  status: Status;
  consecutive: number;
  since: string | Date;
  notified_status: Status | null;
  notified_at: string | Date | null;
}

export interface AlertEvent {
  kind: "down" | "degraded" | "recovered" | "reminder";
  result: CheckResult;
  sinceMs: number; // when the current status began
}

const projectName = (id: string) => PROJECTS.find((p) => p.id === id)?.name ?? "Infrastructure";

function minutesLabel(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
}

/** Pure decision logic (unit-testable): previous state + new result → next state + optional event. */
export function decide(prev: StateRow | undefined, r: CheckResult, now: number): { next: StateRow; event: AlertEvent | null } {
  const sameStatus = prev?.status === r.status;
  const consecutive = sameStatus ? prev!.consecutive + 1 : 1;
  // `since` marks when the current trouble began: down ↔ degraded keeps the original start, so a
  // later "recovered" or "still down" reports the whole outage rather than just its last phase.
  const isBad = (s: Status | undefined) => s === "down" || s === "degraded";
  const sameTrouble = prev !== undefined && isBad(prev.status) && isBad(r.status);
  const since = sameStatus || sameTrouble ? new Date(prev!.since).getTime() : now;
  let notified_status = prev?.notified_status ?? null;
  let notified_at = prev?.notified_at ? new Date(prev.notified_at).getTime() : null;
  let event: AlertEvent | null = null;

  if (r.status === "down" && consecutive >= DOWN_AFTER) {
    if (notified_status !== "down") event = { kind: "down", result: r, sinceMs: since };
    else if (notified_at && now - notified_at > REMIND_HOURS * 3_600_000) event = { kind: "reminder", result: r, sinceMs: since };
  } else if (r.status === "degraded" && consecutive >= DEGRADED_AFTER && notified_status !== "degraded" && notified_status !== "down") {
    event = { kind: "degraded", result: r, sinceMs: since };
  } else if (r.status === "up" && (notified_status === "down" || notified_status === "degraded")) {
    // Measure the outage from when the bad status began, not from the last reminder.
    event = { kind: "recovered", result: r, sinceMs: prev?.since ? new Date(prev.since).getTime() : since };
    notified_status = null;
    notified_at = null;
  }
  if (event && event.kind !== "recovered") {
    notified_status = r.status;
    notified_at = now;
  }

  return {
    next: {
      target_id: r.targetId,
      status: r.status,
      consecutive,
      since: new Date(since).toISOString(),
      notified_status,
      notified_at: notified_at ? new Date(notified_at).toISOString() : null,
    },
    event,
  };
}

function embed(e: AlertEvent, now: number) {
  const r = e.result;
  const who = `${projectName(r.project)} · ${r.component}`;
  const hint = (r.details as { hint?: string } | undefined)?.hint;
  const base = process.env.CC_PUBLIC_URL;
  const titles = {
    down: `🔴 ${who} is down`,
    reminder: `🔴 ${who} still down (${minutesLabel(now - e.sinceMs)})`,
    degraded: `🟡 ${who} is degraded`,
    recovered: `🟢 ${who} recovered`,
  };
  const desc = e.kind === "recovered" ? `Back up after about ${minutesLabel(now - e.sinceMs)}.` : r.message;
  return {
    title: titles[e.kind],
    description: hint && e.kind !== "recovered" ? `${desc}\n→ ${hint}` : desc,
    color: e.kind === "recovered" ? COLORS.up : e.kind === "degraded" ? COLORS.degraded : COLORS.down,
    url: base || undefined,
    timestamp: new Date(now).toISOString(),
    footer: { text: "Command Center" },
  };
}

export async function sendDiscord(payload: { content?: string; embeds?: unknown[] }): Promise<void> {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "Command Center", allowed_mentions: { parse: [] }, ...payload }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) console.error(`Discord webhook failed: HTTP ${res.status} ${await res.text()}`);
}

/** Update alert_state from this run and send any resulting Discord messages. Never throws. */
export async function processAlerts(results: CheckResult[]): Promise<AlertEvent[]> {
  try {
    const db = sql();
    const now = Date.now();
    const prev = new Map(((await db`SELECT * FROM alert_state`) as unknown as StateRow[]).map((r) => [r.target_id, r]));
    const nextRows: StateRow[] = [];
    const events: AlertEvent[] = [];
    for (const r of results) {
      if (r.status === "unknown") continue;
      const { next, event } = decide(prev.get(r.targetId), r, now);
      nextRows.push(next);
      if (event) events.push(event);
    }
    if (nextRows.length) {
      await db`
        INSERT INTO alert_state (target_id, status, consecutive, since, notified_status, notified_at)
        SELECT target_id, status, consecutive, since, notified_status, notified_at
        FROM jsonb_to_recordset(${JSON.stringify(nextRows)}::text::jsonb) AS x(
          target_id text, status text, consecutive int, since timestamptz, notified_status text, notified_at timestamptz)
        ON CONFLICT (target_id) DO UPDATE SET
          status = EXCLUDED.status, consecutive = EXCLUDED.consecutive, since = EXCLUDED.since,
          notified_status = EXCLUDED.notified_status, notified_at = EXCLUDED.notified_at`;
    }
    // Discord allows 10 embeds per message.
    for (let i = 0; i < events.length; i += 10) {
      await sendDiscord({ embeds: events.slice(i, i + 10).map((e) => embed(e, now)) });
    }
    return events;
  } catch (e) {
    console.error("processAlerts failed:", e);
    return [];
  }
}
