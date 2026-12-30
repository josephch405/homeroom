# /// script
# requires-python = ">=3.10"
# dependencies = ["anki==26.11", "genanki==0.13.1"]
# ///
"""Anki adapter for a scheduled container, a server or an existing collection."""
import argparse
import json
import os
import sys
import time
from pathlib import Path
from urllib.error import HTTPError

from homeroom_connection import Connection
from anki_reports import Blocked, report, target


def adapter(deck, *, collection=None, auth=None, allow_add=False):
    """A borrowed collection is read-only. Only an isolated sync can deliver.

    Pass auth as a SyncAuth, or as a function that returns one when a job needs it.
    """
    if not deck or (collection is None) == (auth is None) or (allow_add and collection is not None):
        raise ValueError("Set a deck and either a collection or a sync login.")
    offered = ["counts", "history"] + (["add"] if allow_add else [])

    def run(send, granted):
        for _ in range(16):
            job = send("poll", {})
            if not job:
                return
            ticket = {key: job[key] for key in ("job_id", "lease")}

            def confirm():
                if send("confirm", ticket) != {"valid": True}:
                    raise Blocked("sync_error")

            try:
                if job["deck"] != deck:
                    raise Blocked("deck_missing")
                if job["kind"] == "probe":
                    if (bool(job.get("history")) != ("history" in granted)
                            or bool(job["stats"]) != bool({"counts", "history"} & granted)):
                        raise Blocked("conflict")
                elif job["kind"] != "add" or "add" not in granted or not allow_add:
                    raise Blocked("conflict")
                if collection is not None:
                    target(collection, deck)
                    result = {"outcome": "verified", "report": report(collection, deck, job.get("history"))}
                else:
                    from anki_sync import process
                    result = process(auth() if callable(auth) else auth, job, confirm)
            except Blocked as exc:
                result = {"outcome": exc.args[0]}
            except Exception:
                result = {"outcome": "sync_error"}
            send("finish", {**ticket, **result})
            if result["outcome"] != "verified":
                raise RuntimeError("Anki operation blocked.")
    return offered, run


def configure(options):
    """Build the adapter from homeroom_host.py settings. Checking in needs no AnkiWeb key."""
    allow_add = options.get("allow_add", False)
    if set(options) - {"deck", "allow_add", "key_file"} or not isinstance(allow_add, bool):
        raise ValueError("Anki takes deck, allow_add (true or false) and key_file.")
    key_file = options.get("key_file")

    def saved():
        data = (json.loads(Path(key_file).expanduser().read_text(encoding="utf-8")) if key_file
                else {"hkey": os.environ.get("ANKIWEB_SYNC_KEY")})
        key = data["hkey"]
        if not isinstance(key, str) or not key.strip():
            raise ValueError("Missing AnkiWeb key.")
        return {"hkey": key.strip(), "endpoint": data.get("endpoint") or None}

    def login():
        from anki_sync import SyncAuth
        return SyncAuth(**saved(), io_timeout_secs=60)

    offered, work = adapter(options["deck"], auth=login, allow_add=allow_add)

    def run(send, granted):
        saved()  # Fail before taking a job. A failed job is not retried.
        work(send, granted)
    return offered, run


def publish_reviews(collection, deck):
    """Call after syncing in an existing container. No extra AnkiWeb login."""
    return Connection().run({"anki": adapter(deck, collection=collection)})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-add", action="store_true", help="Offer automatic AnkiWeb uploads")
    parser.add_argument("--interval", type=int, help="Seconds between checks, minimum 60. Default is one check.")
    args = parser.parse_args()
    if args.interval is not None and args.interval < 60:
        parser.error("Use an interval of at least 60 seconds.")
    from anki_sync import SyncAuth
    key = os.environ.pop("ANKIWEB_SYNC_KEY", "").strip()
    if not key:
        raise ValueError("Missing AnkiWeb key.")
    auth = SyncAuth(hkey=key, io_timeout_secs=60)
    host = Connection()
    adapters = {"anki": adapter(os.environ["ANKI_DECK"], auth=auth, allow_add=args.allow_add)}
    while True:
        try:
            count = host.run(adapters)
            if not count:
                print("Checked in. Choose this host in Electives → Anki.", flush=True)
            elif not args.interval:
                print("Anki check complete.")
        except HTTPError as exc:
            if exc.code in (401, 403) or not args.interval:
                raise
            print("Check-in failed. Retrying later.", file=sys.stderr)
        except Exception:
            if not args.interval:
                raise
            print("Check your connection and Anki status in Electives.", file=sys.stderr)
        if not args.interval:
            break
        time.sleep(args.interval)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Check the host settings and the Anki page in Electives.") from None
