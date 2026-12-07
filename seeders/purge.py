"""Remove seeded data. Only touches records listed in seed_records — never anything else.

  python purge.py medinexus            # show what would be removed
  python purge.py medinexus --yes      # remove it
  python purge.py duologue --yes --older-than-days 30

LogBase events live in their own project (e.g. "storefront"), so they never mix with MediNexus's
real logs; to retire them, revoke the seeder key / drop that project with LogBase's CLI.
"""

from __future__ import annotations

import argparse
import os
import sys

from common import Recorder, log


def targets(rec: Recorder, kind: str, older_than_days: int | None) -> list[dict]:
    rows = rec.find(kind, ["scheduled", "checked_in", "vitals_taken", "in_consultation", "consulted", "stuck", "completed", "no_show", "cancelled", "external", "active", "pending", "paid", "published"], limit=100000)
    if older_than_days is None:
        return rows
    from datetime import datetime, timedelta, timezone

    cutoff = datetime.now(timezone.utc) - timedelta(days=older_than_days)
    return [r for r in rows if r["created_at"] < cutoff]


def purge_medinexus(rec: Recorder, yes: bool, days: int | None) -> None:
    from medinexus_seed import API, MediNexus

    appts, patients = targets(rec, "appointment", days), targets(rec, "patient", days)
    print(f"MediNexus: {len(appts)} appointments, {len(patients)} patients")
    if not yes:
        return
    api = MediNexus()
    api.login("frontdesk", os.getenv("MEDINEXUS_FRONTDESK_USER", "reception"), os.environ["MEDINEXUS_PASSWORD"])
    for kind, rows, path in (("appointment", appts, "/api/appointments/{}"), ("patient", patients, "/api/patients/{}")):
        for r in rows:
            try:
                api.call("DELETE", path.format(r["ref"]), "frontdesk")
                rec.update(kind, r["ref"], "purged")
            except Exception as e:  # noqa: BLE001
                log.warning("could not delete %s #%s: %s", kind, r["ref"], e)
    print(f"done ({API})")


def purge_duologue(rec: Recorder, yes: bool, days: int | None) -> None:
    eps = targets(rec, "episode", days)
    print(f"Duologue: {len(eps)} episodes")
    if not yes or not eps:
        return
    from supabase import create_client

    client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])
    for e in eps:
        try:
            client.storage.from_("episodes").remove([f"{e['ref']}.mp3"])
            client.table("episodes").delete().eq("id", e["ref"]).execute()
            rec.update("episode", e["ref"], "purged")
        except Exception as ex:  # noqa: BLE001
            log.warning("could not delete episode %s: %s", e["ref"], ex)
    print("done")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("project", choices=["medinexus", "duologue", "logbase"])
    ap.add_argument("--yes", action="store_true", help="actually delete")
    ap.add_argument("--older-than-days", type=int, default=None)
    args = ap.parse_args()
    if not os.getenv("CC_DATABASE_URL"):
        sys.exit("CC_DATABASE_URL is required — purge only deletes what seed_records lists.")
    rec = Recorder(args.project)
    if args.project == "medinexus":
        purge_medinexus(rec, args.yes, args.older_than_days)
    elif args.project == "duologue":
        purge_duologue(rec, args.yes, args.older_than_days)
    else:
        print(__doc__.split("\n\n")[-1])
    if not args.yes:
        print("(dry run — add --yes to delete)")


if __name__ == "__main__":
    main()
