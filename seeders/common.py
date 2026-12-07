"""Shared plumbing for the seeders: schedule gate, run bookkeeping, HTTP, reporting.

Every seeder:
  1. decides whether it should run (weekday, 10am / 4pm New York time, not already done this slot),
  2. opens a row in seed_runs (Command Center's Neon DB),
  3. records every object it creates in seed_records (traceable, progressable, purgeable),
  4. closes the run with a summary that the dashboard displays.

Environment:
  CC_DATABASE_URL   Command Center Postgres (same DB as the dashboard). Optional locally; required in CI.
  SEED_HOURS_ET     Comma-separated New York hours to run at (default "10,16").
  SCHEDULE_CRON     ${{ github.event.schedule }} — the cron line that fired, so a delayed run still
                    counts for the slot it was scheduled for.
  FORCE_SEED=1      Skip the time gate (workflow_dispatch sets this automatically).
  DRY_RUN=1         Read real data, but do not write anything to the target systems.
"""

from __future__ import annotations

import json
import logging
import os
import random
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import requests

NY = ZoneInfo("America/New_York")
UTC = timezone.utc

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
log = logging.getLogger("seeder")

DRY_RUN = os.getenv("DRY_RUN") == "1"


# ─── Schedule gate ────────────────────────────────────────────────────────────

def _intended_time(now_utc: datetime) -> datetime:
    """When this run was *meant* to start. GitHub cron can lag by many minutes, so for a
    scheduled run we use the hour from the cron line that fired instead of the wall clock."""
    cron = os.getenv("SCHEDULE_CRON", "").split()
    if len(cron) >= 2 and cron[0].isdigit() and cron[1].isdigit():
        intended = now_utc.replace(hour=int(cron[1]), minute=int(cron[0]), second=0, microsecond=0)
        if intended > now_utc:  # fired after midnight UTC for a late-evening slot
            intended -= timedelta(days=1)
        return intended
    return now_utc


def should_run() -> tuple[bool, str, str]:
    """Returns (run?, reason, trigger)."""
    if os.getenv("FORCE_SEED") == "1" or os.getenv("GITHUB_EVENT_NAME") == "workflow_dispatch":
        return True, "manual run", "manual"
    if not os.getenv("GITHUB_ACTIONS"):
        return True, "local run", "local"

    hours = {int(h) for h in os.getenv("SEED_HOURS_ET", "10,16").split(",") if h.strip()}
    ny = _intended_time(datetime.now(UTC)).astimezone(NY)
    if ny.weekday() >= 5:
        return False, f"weekend in New York ({ny:%a %H:%M} ET)", "schedule"
    if ny.hour not in hours:
        # Expected for half of the cron lines: each slot is scheduled at both its EDT and EST UTC hour.
        return False, f"{ny:%H:%M} ET is not a seed hour ({sorted(hours)})", "schedule"
    return True, f"scheduled slot {ny:%a %H:00} ET", "schedule"


# ─── Run bookkeeping (Command Center DB) ─────────────────────────────────────

class Recorder:
    """Writes seed_runs / seed_records. Degrades to a no-op (with a warning) without CC_DATABASE_URL."""

    def __init__(self, project: str):
        self.project = project
        self.run_id: int | None = None
        self.conn = None
        url = os.getenv("CC_DATABASE_URL")
        if url:
            import psycopg  # imported lazily so DB-less local runs don't need it

            self.conn = psycopg.connect(url, autocommit=True)
        else:
            log.warning("CC_DATABASE_URL not set — runs and created records will NOT be tracked")

    def _q(self, sql: str, params: tuple = ()) -> list[tuple]:
        if not self.conn:
            return []
        with self.conn.cursor() as cur:
            cur.execute(sql, params)
            return cur.fetchall() if cur.description else []

    def already_ran_this_slot(self, hours: float = 3) -> bool:
        rows = self._q(
            "SELECT 1 FROM seed_runs WHERE project = %s AND trigger = 'schedule' AND status IN ('success','partial') "
            "AND started_at > now() - make_interval(mins => %s) LIMIT 1",
            (self.project, int(hours * 60)),
        )
        return bool(rows)

    def last_success_at(self) -> datetime | None:
        """End of the last run that actually wrote data. Dry runs (trigger '*-dry') wrote
        nothing, so counting them would leave a gap in the next back-fill."""
        rows = self._q(
            "SELECT max(finished_at) FROM seed_runs WHERE project = %s AND status IN ('success','partial') "
            "AND trigger NOT LIKE '%%-dry'",
            (self.project,),
        )
        return rows[0][0] if rows and rows[0][0] else None

    def start(self, trigger: str) -> None:
        run_url = None
        if os.getenv("GITHUB_RUN_ID"):
            run_url = f"{os.getenv('GITHUB_SERVER_URL', 'https://github.com')}/{os.getenv('GITHUB_REPOSITORY')}/actions/runs/{os.getenv('GITHUB_RUN_ID')}"
        rows = self._q(
            "INSERT INTO seed_runs (project, trigger, run_url) VALUES (%s, %s, %s) RETURNING id",
            (self.project, trigger + ("-dry" if DRY_RUN else ""), run_url),
        )
        self.run_id = rows[0][0] if rows else None

    def finish(self, status: str, summary: dict[str, Any], error: str | None = None) -> None:
        self._q(
            "UPDATE seed_runs SET status = %s, summary = %s::jsonb, error = %s, finished_at = now() WHERE id = %s",
            (status, json.dumps(summary, default=str), error, self.run_id),
        )

    def skipped(self, reason: str, trigger: str) -> None:
        # Only log skips that a person would care about (not the expected EST/EDT twin).
        if trigger == "schedule" and "not a seed hour" in reason:
            return
        self._q(
            "INSERT INTO seed_runs (project, trigger, status, summary, finished_at) VALUES (%s, %s, 'skipped', %s::jsonb, now())",
            (self.project, trigger, json.dumps({"reason": reason})),
        )

    def record(self, kind: str, ref: Any, state: str, meta: dict[str, Any] | None = None) -> None:
        if DRY_RUN:
            return
        self._q(
            "INSERT INTO seed_records (project, kind, ref, state, meta, run_id) VALUES (%s, %s, %s, %s, %s::jsonb, %s) "
            "ON CONFLICT (project, kind, ref) DO UPDATE SET state = EXCLUDED.state, meta = seed_records.meta || EXCLUDED.meta, updated_at = now()",
            (self.project, kind, str(ref), state, json.dumps(meta or {}, default=str), self.run_id),
        )

    def update(self, kind: str, ref: Any, state: str, meta: dict[str, Any] | None = None) -> None:
        if DRY_RUN:
            return
        self._q(
            "UPDATE seed_records SET state = %s, meta = meta || %s::jsonb, updated_at = now() WHERE project = %s AND kind = %s AND ref = %s",
            (state, json.dumps(meta or {}, default=str), self.project, kind, str(ref)),
        )

    def find(self, kind: str, states: list[str], limit: int = 200) -> list[dict[str, Any]]:
        rows = self._q(
            "SELECT ref, state, meta, created_at FROM seed_records WHERE project = %s AND kind = %s AND state = ANY(%s) "
            "ORDER BY created_at LIMIT %s",
            (self.project, kind, states, limit),
        )
        return [{"ref": r[0], "state": r[1], "meta": r[2] or {}, "created_at": r[3]} for r in rows]


# ─── HTTP ─────────────────────────────────────────────────────────────────────

class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(f"HTTP {status}: {message}")
        self.status = status
        self.message = message


def http_session(user_agent: str = "command-center-seeder/1.0") -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = user_agent
    return s


def wait_until_healthy(session: requests.Session, url: str, ok, attempts: int = 4, timeout: int = 90) -> requests.Response:
    """Free tiers sleep; poll until `ok(response)` is true or give up."""
    last: Exception | None = None
    for i in range(attempts):
        try:
            r = session.get(url, timeout=timeout)
            if ok(r):
                return r
            last = ApiError(r.status_code, r.text[:200])
        except requests.RequestException as e:
            last = e
        log.info("waiting for %s (attempt %d/%d): %s", url, i + 1, attempts, last)
        time.sleep(15)
    raise RuntimeError(f"{url} never became healthy: {last}")


# ─── Reporting ────────────────────────────────────────────────────────────────

@dataclass
class Tally:
    counts: dict[str, int] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)

    def add(self, key: str, n: int = 1) -> None:
        self.counts[key] = self.counts.get(key, 0) + n

    def error(self, msg: str) -> None:
        log.error(msg)
        self.errors.append(msg)


def write_step_summary(title: str, tally: Tally, status: str) -> None:
    path = os.getenv("GITHUB_STEP_SUMMARY")
    lines = [f"## {title} — {status}{' (dry run)' if DRY_RUN else ''}", ""]
    lines += [f"- **{k.replace('_', ' ')}**: {v}" for k, v in tally.counts.items()] or ["- nothing created"]
    if tally.errors:
        lines += ["", "### Errors", *[f"- {e}" for e in tally.errors[:20]]]
    text = "\n".join(lines) + "\n"
    print(text)
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write(text)


def notify_discord(title: str, tally: Tally, status: str) -> None:
    """Post failed/partial seed runs to Discord (DISCORD_WEBHOOK_URL). Successes stay quiet."""
    url = os.getenv("DISCORD_WEBHOOK_URL")
    if not url or status not in ("failed", "partial") or DRY_RUN:
        return
    run_url = None
    if os.getenv("GITHUB_RUN_ID"):
        run_url = f"{os.getenv('GITHUB_SERVER_URL', 'https://github.com')}/{os.getenv('GITHUB_REPOSITORY')}/actions/runs/{os.getenv('GITHUB_RUN_ID')}"
    created = ", ".join(f"{v} {k.replace('_', ' ')}" for k, v in tally.counts.items()) or "nothing created"
    errors = "\n".join(f"• {e[:180]}" for e in tally.errors[:5])
    embed = {
        "title": f"{'🔴' if status == 'failed' else '🟡'} {title} {status}",
        "description": f"{created}\n{errors}"[:3900],
        "color": 0xDC3C3D if status == "failed" else 0xFBB315,
        "url": run_url,
        "footer": {"text": "Command Center · seeder"},
    }
    try:
        requests.post(url, json={"username": "Command Center", "allowed_mentions": {"parse": []}, "embeds": [embed]}, timeout=10)
    except requests.RequestException as e:
        log.warning("Discord notify failed: %s", e)


def run_seeder(project: str, title: str, body) -> None:
    """Common entry point: gate → start → body(recorder, tally) → finish → exit code."""
    run, reason, trigger = should_run()
    rec = Recorder(project)
    if not run:
        log.info("skipping: %s", reason)
        rec.skipped(reason, trigger)
        return
    if trigger == "schedule" and rec.already_ran_this_slot():
        log.info("skipping: already seeded in this slot")
        return

    log.info("starting %s (%s)%s", title, reason, " — DRY RUN" if DRY_RUN else "")
    rec.start(trigger)
    tally = Tally()
    try:
        body(rec, tally)
        status = "success" if not tally.errors else ("partial" if tally.counts else "failed")
        rec.finish(status, tally.counts, "; ".join(tally.errors[:5]) or None)
    except Exception as e:  # noqa: BLE001 — record anything, then fail the job
        log.exception("seeder crashed")
        tally.error(f"{type(e).__name__}: {e}")
        status = "failed"
        rec.finish(status, tally.counts, str(e)[:1000])
    write_step_summary(title, tally, status)
    notify_discord(title, tally, status)
    if status == "failed":
        sys.exit(1)


def chance(p: float) -> bool:
    return random.random() < p
