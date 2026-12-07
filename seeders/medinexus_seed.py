"""MediNexus seeder — drives the real API the way the front desk, nurses and doctors would.

Each run:
  1. Progresses earlier seeded appointments whose slot has passed:
       check-in → vitals → start consultation → save consultation → complete & bill
     (a few become No-Shows or Cancellations, like real clinics).
  2. Collects payment on most outstanding seeded bills (some stay Pending for a while).
  3. Registers 2-4 new patients, gives each an insurance policy (required to book).
  4. Books 3-6 appointments into genuinely offered future slots (the API rejects anything else).

Because everything goes through the API, MediNexus also emits real audit logs to LogBase.

Environment:
  MEDINEXUS_API_URL         default https://medinexus-api-zw2m.onrender.com
  MEDINEXUS_PASSWORD        password shared by the demo accounts below (required)
  MEDINEXUS_FRONTDESK_USER  default "reception"
  MEDINEXUS_NURSE_USER      default "nurse.anderson"
  MEDINEXUS_DOCTOR_USER     default "dr.sharma"   (handles their own visits)
  MEDINEXUS_ADMIN_USER      default "admin"       (handles visits for doctors without a login)
"""

from __future__ import annotations

import os
import random
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from faker import Faker

from common import DRY_RUN, ApiError, Recorder, Tally, chance, http_session, log, run_seeder, wait_until_healthy

API = os.getenv("MEDINEXUS_API_URL", "https://medinexus-api-zw2m.onrender.com").rstrip("/")
IST = ZoneInfo("Asia/Kolkata")  # MediNexus schedules in IST calendar days
UTC = timezone.utc

fakers = [Faker("en_US"), Faker("en_IN")]

# ─── Clinical flavour ─────────────────────────────────────────────────────────

REASONS: dict[str, list[str]] = {
    "cardio": ["Chest discomfort on exertion", "Hypertension review", "Palpitations", "Post-ECG follow-up", "Cholesterol management"],
    "neuro": ["Recurring migraines", "Dizziness episodes", "Numbness in left hand", "Sleep disturbance", "Follow-up after MRI"],
    "ortho": ["Knee pain after running", "Lower back pain", "Shoulder stiffness", "Ankle sprain review", "Post-fracture check"],
    "pedia": ["Routine child check-up", "Persistent cough", "Vaccination visit", "Fever for three days", "Ear pain"],
    "derma": ["Skin rash", "Acne treatment review", "Mole check", "Eczema flare-up", "Hair thinning"],
    "general": ["Annual physical", "Seasonal flu symptoms", "Fatigue and low energy", "Blood pressure check", "Diabetes follow-up", "Sore throat", "Stomach pain"],
}

DIAGNOSES: dict[str, list[tuple[str, str]]] = {
    "cardio": [("Essential hypertension", "Start lifestyle changes; recheck BP in 4 weeks"), ("Benign palpitations", "Reduce caffeine; Holter if persists"), ("Hyperlipidemia", "Diet plan and statin discussed")],
    "neuro": [("Migraine without aura", "Trigger diary; abortive therapy"), ("Benign positional vertigo", "Epley maneuver demonstrated"), ("Tension-type headache", "Posture and sleep hygiene")],
    "ortho": [("Patellofemoral pain syndrome", "Physio for 6 weeks"), ("Mechanical low back pain", "Core strengthening; NSAIDs as needed"), ("Grade I ankle sprain", "RICE and gradual loading")],
    "pedia": [("Viral upper respiratory infection", "Fluids and rest; review if fever persists"), ("Healthy child — routine visit", "Next check in 6 months"), ("Acute otitis media", "Analgesia; review in 48h")],
    "derma": [("Contact dermatitis", "Avoid trigger; topical steroid"), ("Acne vulgaris", "Topical retinoid regimen"), ("Atopic eczema flare", "Emollients and short steroid course")],
    "general": [("Viral fever", "Rest, fluids, paracetamol"), ("Type 2 diabetes — stable", "Continue metformin; HbA1c in 3 months"), ("Iron-deficiency fatigue", "Iron supplements; CBC in 6 weeks"), ("Acute pharyngitis", "Symptomatic care")],
}


def specialty_key(spec: str | None) -> str:
    s = (spec or "").lower()
    for key, words in {
        "cardio": ["cardio", "heart"],
        "neuro": ["neuro"],
        "ortho": ["ortho", "bone", "sport"],
        "pedia": ["pedia", "child"],
        "derma": ["derma", "skin"],
    }.items():
        if any(w in s for w in words):
            return key
    return "general"


# ─── API client ───────────────────────────────────────────────────────────────

class MediNexus:
    def __init__(self) -> None:
        self.s = http_session()
        self.tokens: dict[str, str] = {}
        self.staff_ids: dict[str, int | None] = {}

    def call(self, method: str, path: str, role: str, json: Any = None, params: dict | None = None) -> Any:
        is_write = method != "GET"
        if is_write and DRY_RUN:
            log.info("[dry-run] %s %s %s", method, path, json if not isinstance(json, dict) else {k: json[k] for k in list(json)[:4]})
            return random.randint(900000, 999999)
        r = self.s.request(
            method,
            f"{API}{path}",
            json=json,
            params=params,
            headers={"Authorization": f"Bearer {self.tokens[role]}"},
            timeout=90,
        )
        try:
            body = r.json()
        except ValueError:
            body = {"message": r.text[:200]}
        if r.status_code >= 400 or (isinstance(body, dict) and body.get("success") is False):
            msg = body.get("message") if isinstance(body, dict) else str(body)
            if isinstance(body, dict) and body.get("errors"):
                msg = f"{msg} {body['errors']}"
            raise ApiError(r.status_code, msg or r.reason)
        return body.get("data") if isinstance(body, dict) and "data" in body else body

    def login(self, role: str, username: str, password: str) -> None:
        for attempt in range(2):
            r = self.s.post(f"{API}/api/auth/login", json={"login": username, "password": password}, timeout=90)
            if r.status_code == 429 and attempt == 0:
                log.info("login rate-limited; waiting 65s")
                time.sleep(65)
                continue
            body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
            if r.status_code != 200 or not body.get("success"):
                raise ApiError(r.status_code, f"login failed for {username}: {body.get('message', r.text[:120])}")
            self.tokens[role] = body["data"]["token"]
            self.staff_ids[role] = body["data"]["user"].get("staffId")
            log.info("logged in as %s (%s)", username, role)
            return


# ─── Steps ────────────────────────────────────────────────────────────────────

# A visit moves through these seed_records states, one per API step. Each step is saved as it
# succeeds, so a visit that fails halfway (e.g. vitals) resumes at that step on the next run
# instead of being retried from check-in.
VISIT_STATES = ["scheduled", "checked_in", "vitals_taken", "in_consultation", "consulted"]
MAX_STEP_FAILURES = 3  # then give up on the visit (state "stuck") instead of erroring every run


def progress_visits(api: MediNexus, rec: Recorder, tally: Tally, doctor_fees: dict[int, float]) -> None:
    now = datetime.now(UTC)
    due = [a for a in rec.find("appointment", VISIT_STATES) if datetime.fromisoformat(a["meta"]["slot"]) < now - timedelta(minutes=30)]
    log.info("%d seeded appointments are past their slot", len(due))
    my_doctor = api.staff_ids.get("doctor")

    for appt in due:
        aid = int(appt["ref"])
        meta = appt["meta"]
        state = appt["state"]
        clinician = "doctor" if my_doctor and meta.get("doctorId") == my_doctor else "admin"

        def advance(new_state: str) -> None:
            nonlocal state
            rec.update("appointment", aid, new_state, {"failures": 0})
            state = new_state

        try:
            if state == "scheduled":
                roll = random.random()
                if roll < 0.07:
                    api.call("PUT", f"/api/appointments/{aid}/status", "frontdesk", json="No-Show")
                    rec.update("appointment", aid, "no_show")
                    tally.add("no_shows")
                    continue
                if roll < 0.12:
                    api.call("PUT", f"/api/appointments/{aid}/status", "frontdesk", json="Cancelled")
                    rec.update("appointment", aid, "cancelled")
                    tally.add("cancellations")
                    continue
                api.call("PUT", f"/api/appointments/{aid}/checkin", "frontdesk")
                advance("checked_in")

            if state == "checked_in":
                api.call(
                    "POST",
                    f"/api/files/{aid}/vitals",
                    "nurse",
                    json={
                        "bloodPressure": f"{random.randint(104, 148)}/{random.randint(64, 94)}",
                        "pulse": str(random.randint(58, 104)),
                        "temperature": f"{random.uniform(97.4, 100.4):.1f} F",
                        "spo2": f"{random.randint(95, 100)}%",
                        "notes": random.choice(["", "", "Patient anxious", "Mild dehydration", "Reports poor sleep"]),
                    },
                )
                advance("vitals_taken")

            if state == "vitals_taken":
                api.call("PUT", f"/api/appointments/{aid}/start", clinician)
                advance("in_consultation")

            if state == "in_consultation":
                diagnosis, plan = random.choice(DIAGNOSES[meta.get("specialty", "general")])
                api.call(
                    "POST",
                    f"/api/files/{aid}/consultation",
                    clinician,
                    json={
                        "diagnosis": diagnosis,
                        "notes": f"Presented with: {meta.get('reason', 'routine visit').lower()}.",
                        "treatmentPlan": plan,
                        "followUpRequired": chance(0.3),
                    },
                )
                advance("consulted")

            fee = doctor_fees.get(meta.get("doctorId"), 0) or random.choice([500, 750, 1000, 1200])
            extra = random.choice([0, 0, 0, 150, 300, 450])
            bill_id = api.call(
                "POST",
                "/api/billing/complete-appointment",
                clinician,
                json={
                    "appointmentId": aid,
                    "consultationFee": fee,
                    "additionalFees": extra,
                    "additionalFeesDescription": random.choice(["Dressing", "Nebulization", "ECG", "Injection"]) if extra else None,
                    "discountPercentage": random.choice([0, 0, 0, 5, 10]),
                },
            )
            rec.update("appointment", aid, "completed", {"billId": bill_id})
            rec.record("bill", bill_id, "pending", {"appointmentId": aid})
            tally.add("visits_completed")
        except ApiError as e:
            # 404 here means someone (a demo visitor?) already moved it along — stop tracking it.
            if e.status == 404:
                rec.update("appointment", aid, "external", {"note": e.message})
                tally.add("visits_skipped")
                continue
            failures = int(meta.get("failures") or 0) + 1 if state == appt["state"] else 1
            if failures >= MAX_STEP_FAILURES:
                rec.update("appointment", aid, "stuck", {"failures": failures, "note": e.message})
                tally.error(f"visit #{aid}: giving up at '{state}' after {failures} failures: {e}")
            else:
                rec.update("appointment", aid, state, {"failures": failures})
                tally.error(f"visit #{aid} at '{state}' (attempt {failures}/{MAX_STEP_FAILURES}): {e}")


def collect_payments(api: MediNexus, rec: Recorder, tally: Tally) -> None:
    for bill in rec.find("bill", ["pending"]):
        if not chance(0.8):
            continue  # some bills stay outstanding for a while
        try:
            api.call("POST", "/api/billing/pay", "frontdesk", json={"billId": int(bill["ref"]), "method": random.choice(["Cash", "Card", "Card"])})
            rec.update("bill", bill["ref"], "paid")
            tally.add("bills_paid")
        except ApiError as e:
            if e.status in (400, 404, 409):
                rec.update("bill", bill["ref"], "external", {"note": e.message})
            else:
                tally.error(f"bill #{bill['ref']}: {e}")


def make_patient(doctors: list[dict]) -> dict[str, Any]:
    fk = random.choice(fakers)
    gender = random.choices(["M", "F", "O"], weights=[48, 49, 3])[0]
    first = fk.first_name_male() if gender == "M" else fk.first_name_female() if gender == "F" else fk.first_name()
    last = fk.last_name()
    dob = fk.date_of_birth(minimum_age=1, maximum_age=88)
    slug = re.sub(r"[^a-z]", "", f"{first}.{last}".lower()) or "patient"
    contact = random.choice(fakers)
    return {
        "firstName": first[:50],
        "lastName": last[:50],
        "dateOfBirth": dob.isoformat(),
        "gender": gender,
        "phoneNumber": f"+1 {random.randint(200, 989)}{random.randint(1000000, 9999999)}" if fk is fakers[0] else f"+91 9{random.randint(100000000, 999999999)}",
        # example.com is reserved (RFC 2606): never a real inbox. Also marks seeded patients.
        "email": f"{slug}{random.randint(10, 99)}@example.com",
        "address": fk.address().replace("\n", ", ")[:200],
        "bloodType": random.choices(["O+", "A+", "B+", "AB+", "O-", "A-", "B-", "AB-"], weights=[37, 30, 10, 4, 7, 6, 2, 1])[0],
        "emergencyContact": f"{contact.name()} ({random.choice(['spouse', 'parent', 'sibling', 'friend'])})"[:100],
        "maritalStatus": random.choices(["Single", "Married", "Divorced", "Widowed"], weights=[35, 50, 10, 5])[0] if dob.year < 2006 else "Single",
        "primaryPhysicianId": random.choice(doctors)["doctorId"] if doctors and chance(0.7) else None,
    }


def register_patients(api: MediNexus, rec: Recorder, tally: Tally, doctors: list[dict], policies: list[dict]) -> list[int]:
    created: list[int] = []
    for _ in range(random.randint(2, 4)):
        p = make_patient(doctors)
        try:
            pid = int(api.call("POST", "/api/patients", "frontdesk", json=p))
            policy = random.choice(policies)
            api.call("POST", "/api/insurance/assign", "frontdesk", json={"patientId": pid, "policyId": policy["policyId"], "isPrimary": True})
            rec.record("patient", pid, "active", {"name": f"{p['firstName']} {p['lastName']}", "policyId": policy["policyId"]})
            created.append(pid)
            tally.add("patients_registered")
        except ApiError as e:
            tally.error(f"register {p['firstName']} {p['lastName']}: {e}")
    return created


def book_appointments(api: MediNexus, rec: Recorder, tally: Tally, doctors: list[dict], new_patients: list[int]) -> None:
    returning = [int(p["ref"]) for p in rec.find("patient", ["active"], limit=500) if int(p["ref"]) not in new_patients]
    patients = [(pid, "Consultation") for pid in new_patients if chance(0.9)]
    patients += [(pid, "Follow-up") for pid in random.sample(returning, k=min(len(returning), random.randint(1, 3)))]
    random.shuffle(patients)
    today_ist = datetime.now(IST).date()

    for pid, appt_type in patients:
        doctor = random.choice(doctors)
        spec = specialty_key(doctor.get("specialization"))
        booked = False
        for offset in random.sample(range(1, 8), k=7):  # look up to a week ahead, random order
            day = today_ist + timedelta(days=offset)
            slots = api.call("GET", "/api/appointments/slots", "frontdesk", params={"doctorId": doctor["doctorId"], "date": day.isoformat()}) or []
            if not slots:
                continue
            slot = random.choice(slots)
            reason = random.choice(REASONS[spec])
            try:
                aid = api.call(
                    "POST",
                    "/api/appointments",
                    "frontdesk",
                    json={"patientId": pid, "doctorId": doctor["doctorId"], "dateTime": slot, "reason": reason, "appointmentType": appt_type, "duration": 30},
                )
                slot_utc = datetime.fromisoformat(slot.replace("Z", "+00:00"))
                if slot_utc.tzinfo is None:
                    slot_utc = slot_utc.replace(tzinfo=UTC)
                rec.record("appointment", aid, "scheduled", {"patientId": pid, "doctorId": doctor["doctorId"], "slot": slot_utc.isoformat(), "reason": reason, "specialty": spec})
                tally.add("appointments_booked")
                booked = True
            except ApiError as e:
                tally.error(f"book patient #{pid} with doctor #{doctor['doctorId']}: {e}")
            break
        if not booked:
            log.info("no open slot found for doctor #%s in the next week", doctor["doctorId"])


# ─── Main ─────────────────────────────────────────────────────────────────────

def body(rec: Recorder, tally: Tally) -> None:
    password = os.getenv("MEDINEXUS_PASSWORD")
    if not password:
        raise RuntimeError("MEDINEXUS_PASSWORD is not set")

    api = MediNexus()
    wait_until_healthy(api.s, f"{API}/health", lambda r: r.status_code == 200 and r.json().get("db") == "up")

    # 4 logins, under the API's 5-per-minute limit.
    api.login("frontdesk", os.getenv("MEDINEXUS_FRONTDESK_USER", "reception"), password)
    api.login("nurse", os.getenv("MEDINEXUS_NURSE_USER", "nurse.anderson"), password)
    api.login("admin", os.getenv("MEDINEXUS_ADMIN_USER", "admin"), password)
    try:
        api.login("doctor", os.getenv("MEDINEXUS_DOCTOR_USER", "dr.sharma"), password)
    except ApiError as e:
        log.warning("doctor login failed, admin will handle all visits: %s", e)

    doctors = [d for d in api.call("GET", "/api/doctors", "frontdesk") or [] if (d.get("availability") or "Available") not in ("Retired", "On Leave")]
    if not doctors:
        raise RuntimeError("no available doctors returned by /api/doctors")
    fees = {d["doctorId"]: float(d.get("consultationFee") or 0) for d in doctors}

    today = datetime.now(UTC).date().isoformat()
    policies = [p for p in api.call("GET", "/api/insurance/policies", "frontdesk") or [] if not p.get("validTo") or p["validTo"][:10] >= today]
    if not policies:
        raise RuntimeError("no currently valid insurance policies — extend INSURANCE_POLICY.ValidTo")

    progress_visits(api, rec, tally, fees)
    collect_payments(api, rec, tally)
    new_patients = register_patients(api, rec, tally, doctors, policies)
    book_appointments(api, rec, tally, doctors, new_patients)


if __name__ == "__main__":
    run_seeder("medinexus", "MediNexus seed", body)
