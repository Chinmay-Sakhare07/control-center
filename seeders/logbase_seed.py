"""LogBase seeder — realistic traffic from a fictional storefront's microservices.

Instead of dumping a burst "now", each run back-fills the window since the previous run with a
diurnal traffic curve (busier during US business hours), so LogBase's charts show continuous
traffic. About one run in five also contains an incident (e.g. a payment-provider outage or a
slow database) so the error analytics have something to find.

Environment:
  LOGBASE_INGEST_URL   default https://log-analytics-ingestion.fly.dev
  LOGBASE_INGEST_KEY   per-project ingest key (required) — mint one with:
                         python cli/logs_cli.py admin projects create storefront
                         python cli/logs_cli.py admin keys mint -p storefront -l command-center-seeder
  LOGBASE_RATE_PER_HOUR  average events/hour at peak (default 160)
"""

from __future__ import annotations

import math
import os
import random
import uuid
from datetime import datetime, timedelta, timezone

from common import DRY_RUN, NY, Recorder, Tally, chance, http_session, log, run_seeder, wait_until_healthy

INGEST = os.getenv("LOGBASE_INGEST_URL", "https://log-analytics-ingestion.fly.dev").rstrip("/")
RATE = float(os.getenv("LOGBASE_RATE_PER_HOUR", "160"))
UTC = timezone.utc
BATCH = 250

ENDPOINTS = ["/api/v1/products", "/api/v1/products/{pid}", "/api/v1/cart", "/api/v1/checkout", "/api/v1/orders/{oid}", "/api/v1/search", "/api/v1/profile"]
REGIONS = ["us-east-1", "us-west-2", "eu-west-1"]

# service -> (traffic share, hosts, {severity: [templates]})
SERVICES: dict[str, tuple[float, int, dict[str, list[str]]]] = {
    "api-gateway": (0.30, 3, {
        "INFO": ["{method} {path} {code} {ms}ms", "{method} {path} {code} {ms}ms", "{method} {path} 200 {ms}ms"],
        "WARN": ["{method} {path} 429 rate_limit_exceeded client_ip={ip}", "Upstream {up} slow: {ms}ms (p95 budget 800ms)"],
        "ERROR": ["{method} {path} 502 upstream {up} reset connection", "{method} {path} 504 upstream timeout after 10000ms"],
        "DEBUG": ["Route matched {path} -> {up}", "CORS preflight for origin=https://shop.example.com"],
    }),
    "auth-service": (0.14, 2, {
        "INFO": ["Login successful user_id={uid} mfa={mfa}", "Token refreshed user_id={uid}", "Session created user_id={uid} ttl=3600s"],
        "WARN": ["Failed login user_id={uid} attempt={n}/5", "Suspicious login location user_id={uid} country={cc}"],
        "ERROR": ["Token signature validation failed kid={kid}", "LDAP bind timeout after 3000ms"],
        "DEBUG": ["JWKS cache hit kid={kid}"],
    }),
    "catalog-service": (0.18, 2, {
        "INFO": ["Product page served sku={sku} cache={cache}", "Search q=\"{q}\" results={n} {ms}ms", "Price updated sku={sku} new_price={price}"],
        "WARN": ["Search slow q=\"{q}\" {ms}ms", "Image CDN miss sku={sku}"],
        "ERROR": ["Elasticsearch query failed: circuit open", "Product sku={sku} missing price record"],
        "DEBUG": ["Cache warm for category={cat}"],
    }),
    "order-service": (0.13, 2, {
        "INFO": ["Order created order_id={oid} items={n} total=${amount}", "Order {oid} status -> {ostatus}", "Cart checked out cart_id={cart}"],
        "WARN": ["Inventory reservation retry order_id={oid} attempt={n}", "Order {oid} awaiting payment > 10m"],
        "ERROR": ["Failed to persist order {oid}: deadlock detected", "Order {oid} rollback: reservation expired"],
        "DEBUG": ["Saga step reserve_inventory ok order_id={oid}"],
    }),
    "payment-service": (0.10, 2, {
        "INFO": ["Payment authorized order_id={oid} amount=${amount} method={pm}", "Refund issued order_id={oid} amount=${amount}", "Payment captured order_id={oid}"],
        "WARN": ["Card declined order_id={oid} reason={decline}", "3DS challenge required order_id={oid}"],
        "ERROR": ["Payment provider timeout order_id={oid} after 8000ms", "Webhook signature mismatch event={evt}"],
        "DEBUG": ["Idempotency key reused order_id={oid}"],
    }),
    "inventory-service": (0.08, 1, {
        "INFO": ["Stock reserved sku={sku} qty={n}", "Restock received sku={sku} qty={big}", "Reservation released sku={sku}"],
        "WARN": ["Low stock sku={sku} remaining={n}", "Reservation TTL extended sku={sku}"],
        "ERROR": ["Stock went negative sku={sku} — reconciling", "Warehouse API 500 for sku={sku}"],
        "DEBUG": ["Reconcile batch size={big}"],
    }),
    "notification-service": (0.07, 1, {
        "INFO": ["Email sent template={tpl} user_id={uid}", "Push delivered user_id={uid}", "SMS queued user_id={uid}"],
        "WARN": ["Email bounced user_id={uid} type=soft", "SMS provider latency {ms}ms"],
        "ERROR": ["SMTP connection refused by relay", "Template {tpl} render failed: missing var 'first_name'"],
        "DEBUG": ["Dedup suppressed template={tpl} user_id={uid}"],
    }),
}

SEVERITY_WEIGHTS = {"INFO": 78, "DEBUG": 10, "WARN": 9, "ERROR": 3}

INCIDENTS = [
    ("payment-service", "ERROR", "Payment provider timeout order_id={oid} after 8000ms", "payment provider outage"),
    ("catalog-service", "ERROR", "Elasticsearch query failed: circuit open", "search cluster degraded"),
    ("api-gateway", "ERROR", "{method} {path} 504 upstream timeout after 10000ms", "gateway upstream timeouts"),
    ("order-service", "WARN", "Inventory reservation retry order_id={oid} attempt={n}", "inventory contention"),
]


def fill(t: str) -> str:
    return t.format(
        method=random.choice(["GET", "GET", "GET", "POST", "PUT"]),
        path=random.choice(ENDPOINTS).format(pid=random.randint(1000, 9999), oid=f"ord_{random.randint(100000, 999999)}"),
        code=random.choice([200, 200, 200, 200, 201, 204, 304, 404]),
        ms=int(random.lognormvariate(4.6, 0.6)),
        up=random.choice(["catalog-service", "order-service", "auth-service", "payment-service"]),
        ip=f"{random.randint(11, 220)}.{random.randint(0, 255)}.{random.randint(0, 255)}.{random.randint(1, 254)}",
        uid=random.randint(10000, 99999),
        mfa=random.choice(["true", "false"]),
        n=random.randint(1, 5),
        cc=random.choice(["BR", "RO", "VN", "NG"]),
        kid=f"k{random.randint(1, 4)}",
        sku=f"SKU-{random.randint(10000, 99999)}",
        cache=random.choice(["hit", "hit", "miss"]),
        q=random.choice(["running shoes", "usb-c hub", "coffee grinder", "yoga mat", "desk lamp", "rain jacket"]),
        price=f"{random.uniform(5, 300):.2f}",
        cat=random.choice(["electronics", "home", "outdoor", "apparel"]),
        oid=f"ord_{random.randint(100000, 999999)}",
        amount=f"{random.uniform(8, 640):.2f}",
        ostatus=random.choice(["paid", "packed", "shipped", "delivered"]),
        cart=f"cart_{uuid.uuid4().hex[:8]}",
        pm=random.choice(["card", "card", "paypal", "apple_pay"]),
        decline=random.choice(["insufficient_funds", "do_not_honor", "expired_card"]),
        evt=f"evt_{uuid.uuid4().hex[:10]}",
        big=random.randint(20, 500),
        tpl=random.choice(["order_confirmation", "shipping_update", "password_reset", "welcome"]),
    )


def traffic_weight(ts: datetime) -> float:
    """Diurnal curve in New York time: quiet overnight, peak early afternoon; weekends ~60%."""
    ny = ts.astimezone(NY)
    hour = ny.hour + ny.minute / 60
    day = 0.15 + 0.85 * max(0.0, math.sin(math.pi * (hour - 6) / 17)) if 6 <= hour <= 23 else 0.15
    return day * (0.6 if ny.weekday() >= 5 else 1.0)


def event(ts: datetime, service: str, severity: str, message: str, hosts: int, incident: str | None = None) -> dict:
    meta = {"region": random.choice(REGIONS), "env": "production", "version": random.choice(["2.14.0", "2.14.1", "2.15.0"])}
    if incident:
        meta["incident"] = incident
    return {
        "event_id": str(uuid.uuid4()),
        "timestamp": ts.isoformat().replace("+00:00", "Z"),
        "service": service,
        "severity": severity,
        "message": message,
        "host": f"{service.split('-')[0]}-{random.randint(1, hosts)}",
        "logger": f"storefront.{service.replace('-', '_')}",
        "trace_id": uuid.uuid4().hex,
        "request_id": f"req_{uuid.uuid4().hex[:12]}",
        "metadata": meta,
        "fields": {"duration_ms": int(random.lognormvariate(4.6, 0.6)), "status": "ok" if severity in ("INFO", "DEBUG") else "error"},
        "schema": 1,
    }


def poisson(lam: float) -> int:
    """Knuth's method — fine for the small per-minute rates used here."""
    limit, k, prod = math.exp(-lam), 0, random.random()
    while prod > limit:
        k += 1
        prod *= random.random()
    return k


def generate(start: datetime, end: datetime) -> tuple[list[dict], str | None]:
    events: list[dict] = []
    names = list(SERVICES)
    shares = [SERVICES[s][0] for s in names]
    t = start
    while t < end:  # per-minute Poisson arrivals, scaled by the diurnal curve
        for _ in range(poisson(RATE / 60 * traffic_weight(t))):
            svc = random.choices(names, weights=shares)[0]
            sev = random.choices(list(SEVERITY_WEIGHTS), weights=list(SEVERITY_WEIGHTS.values()))[0]
            ts = min(t + timedelta(seconds=random.uniform(0, 60)), end)
            events.append(event(ts, svc, sev, fill(random.choice(SERVICES[svc][2][sev])), SERVICES[svc][1]))
        t += timedelta(minutes=1)

    incident_name = None
    if chance(0.2) and (end - start) > timedelta(hours=1):
        svc, sev, tpl, incident_name = random.choice(INCIDENTS)
        at = start + (end - start) * random.uniform(0.1, 0.9)
        for _ in range(random.randint(40, 120)):
            ts = at + timedelta(minutes=random.uniform(0, random.randint(8, 25)))
            if ts <= end:
                events.append(event(ts, svc, sev, fill(tpl), SERVICES[svc][1], incident=incident_name))
        # The fix lands: a recovery line after the burst.
        events.append(event(min(at + timedelta(minutes=26), end), svc, "INFO", f"Recovered: {incident_name} resolved, error rate back to baseline", SERVICES[svc][1], incident=incident_name))

    events.sort(key=lambda e: e["timestamp"])
    return events, incident_name


def body(rec: Recorder, tally: Tally) -> None:
    key = os.getenv("LOGBASE_INGEST_KEY")
    if not key:
        raise RuntimeError("LOGBASE_INGEST_KEY is not set")

    end = datetime.now(UTC)
    last = rec.last_success_at()
    start = max(last, end - timedelta(hours=80)) if last else end - timedelta(hours=6)
    if start.tzinfo is None:
        start = start.replace(tzinfo=UTC)
    events, incident = generate(start, end)
    log.info("generated %d events for %s → %s%s", len(events), start.isoformat(timespec="minutes"), end.isoformat(timespec="minutes"), f" (incident: {incident})" if incident else "")

    s = http_session()
    wait_until_healthy(s, f"{INGEST}/health", lambda r: r.status_code == 200)

    for i in range(0, len(events), BATCH):
        chunk = events[i : i + BATCH]
        batch_id = f"cc-{uuid.uuid4()}"
        if DRY_RUN:
            log.info("[dry-run] would send batch of %d (first: %s %s)", len(chunk), chunk[0]["service"], chunk[0]["message"][:60])
            tally.add("events_sent", len(chunk))
            continue
        r = s.post(f"{INGEST}/ingest", json={"batch_id": batch_id, "events": chunk}, headers={"X-API-Key": key}, timeout=60)
        if r.status_code in (200, 202):
            tally.add("events_sent", int(r.json().get("accepted", len(chunk))))
            tally.add("batches")
            rec.record("log_batch", batch_id, "sent", {"count": len(chunk), "from": chunk[0]["timestamp"], "to": chunk[-1]["timestamp"]})
        else:
            tally.error(f"batch {i // BATCH + 1}: HTTP {r.status_code} {r.text[:200]}")
            if r.status_code in (401, 403):
                break  # bad key — every batch will fail the same way
    if incident:
        tally.add("incidents_simulated")


if __name__ == "__main__":
    run_seeder("logbase", "LogBase seed", body)
