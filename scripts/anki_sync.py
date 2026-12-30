# /// script
# requires-python = ">=3.10"
# dependencies = ["anki==26.11", "genanki==0.13.1"]
# ///
"""Optional AnkiWeb sync. No resident process or general HQ credential."""
import argparse
import getpass
import hashlib
import html
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib import parse, request

# The idle workflow check uses only the Python standard library.
if __name__ != "__main__" or "--check" not in sys.argv:
    from anki.collection import Collection
    from anki.lang import set_lang
    from anki.sync_pb2 import SyncAuth
    from anki.utils import strip_html_media
    from genanki import guid_for

    set_lang("en_US")


class Blocked(Exception):
    """An enumerated result. No exception text is sent to the dashboard."""


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post(operation, data):
    base = os.environ["ELECTIVE_URL"]
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::\d+)?/oauth/electives/anki/[a-f0-9-]{36}", base):
        raise ValueError
    url = base + "/" + operation
    raw = json.dumps(data, separators=(",", ":")).encode()
    audience = url + "/" + hashlib.sha256(raw).hexdigest()
    issuer = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    if not issuer.startswith("https://"):
        raise ValueError
    issuer += ("&" if "?" in issuer else "?") + parse.urlencode({"audience": audience})
    opener = request.build_opener(NoRedirect())
    token_request = request.Request(issuer, headers={
        "Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    with opener.open(token_request, timeout=25) as response:
        token = json.load(response)["value"]
    msg = request.Request(url, data=raw, headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json"})
    with opener.open(msg, timeout=25) as response:
        return json.load(response)


def connect(repo):
    """Sign in once on the owner's device. Send only a key via gh's stdin."""
    if not re.fullmatch(r"[a-zA-Z0-9][\w-]*/[a-zA-Z0-9_][\w.-]*", repo) or not sys.stdin.isatty():
        raise SystemExit("Use an interactive terminal and an owner/repository name.")
    info = json.loads(subprocess.check_output(
        ["gh", "api", "--hostname", "github.com", "repos/" + repo]))
    if (not info["private"] or info["full_name"].lower() != repo.lower()
            or info["default_branch"] != "main" or not info["permissions"]["admin"]):
        raise SystemExit("Choose your private deployment repository with a main branch and admin access.")
    print("This gives workflows in", info["full_name"], "access to your full AnkiWeb collection.")
    if input("Save or replace its ANKIWEB_SYNC_KEY secret? [y/N] ").strip().lower() != "y":
        return
    with TemporaryDirectory() as folder:
        col = Collection(str(Path(folder) / "login.anki2"))
        try:
            auth = col.sync_login(input("AnkiWeb email: ").strip(), getpass.getpass("AnkiWeb password: "), None)
        finally:
            col.close()
    if not auth.hkey:
        raise SystemExit("AnkiWeb login failed.")
    subprocess.run(["gh", "secret", "set", "ANKIWEB_SYNC_KEY", "--repo", "github.com/" + repo],
                   input=auth.hkey.encode(), check=True)
    print("Key saved. Continue in Electives.")


@contextmanager
def snapshot(auth):
    """Pull a new, disposable collection. Never touch the desktop collection."""
    with TemporaryDirectory(prefix="hq-anki-") as folder:
        col = Collection(str(Path(folder) / "collection.anki2"))
        try:
            initial = col.sync_collection(auth, False)
            if initial.new_endpoint:
                auth.endpoint = initial.new_endpoint
            changes = initial.ChangesRequired
            if initial.required in (changes.FULL_SYNC, changes.FULL_DOWNLOAD):
                col.close_for_full_sync()
                col.full_upload_or_download(auth=auth, server_usn=None, upload=False)
                col.reopen(after_full_sync=True)
            elif initial.required != changes.NO_CHANGES:
                raise Blocked("unsupported_collection")
            if not col.note_count():
                raise Blocked("unsupported_collection")
            yield col
        finally:
            if col.db:
                col.close()


def target(col, name):
    deck = col.decks.by_name(name)
    if (not deck or deck["dyn"] or deck["name"] != name or "::" in name
            or name.casefold() == "default"):
        raise Blocked("deck_missing")
    return deck["id"]


def report(col, name):
    since = int((time.time() - 7 * 86400) * 1000)
    did = target(col, name)
    n, answers = col.db.first("""
        SELECT count(DISTINCT c.id), count(r.id)
          FROM cards c LEFT JOIN revlog r
            ON c.id=r.cid AND r.id>=? AND r.ease>0 AND r.type IN (0,1,2,3)
         WHERE coalesce(nullif(c.odid,0), c.did)=?""", since, did)
    return {"cards": n, "answers_7d": answers}


def field(value):
    # Jobs are plain text, never Anki media, executable templates or raw HTML.
    if not isinstance(value, str) or not value.strip() or re.search(
            r"\[(?:sound:|/?(?:latex|anki:tts|anki:play))|\{\{c\d+::", value, re.I):
        raise Blocked("conflict")
    return html.escape(unicodedata.normalize("NFC", value.strip()), quote=False).replace("\n", "<br>")


def key(value):
    return " ".join(strip_html_media(re.sub(r"<br\s*/?>", " ", value, flags=re.I)).split())


def basic_model(col):
    model = col.models.by_name("Basic")
    if (not model or [f["name"] for f in model["flds"]] != ["Front", "Back"]
            or len(model["tmpls"]) != 1 or model["tmpls"][0].get("did")):
        raise Blocked("basic_missing")
    return model


def check_cards(col, job, *, insert):
    did = target(col, job["deck"])
    model = basic_model(col)
    existing = {}
    for guid, mid, fields in col.db.all("""
            SELECT DISTINCT n.guid, n.mid, n.flds FROM notes n JOIN cards c ON c.nid=n.id
            WHERE coalesce(nullif(c.odid,0), c.did)=?""", did):
        parts = fields.split("\x1f")
        existing.setdefault(key(parts[0]), []).append((mid, parts))
    pending = []
    seen = set()
    for card in job["cards"]:
        front, back = field(card["front"]), field(card["back"])
        k = key(front)
        if not k or k in seen:
            raise Blocked("conflict")
        seen.add(k)
        guid = guid_for("hq-anki-v1", did, k)
        if k in existing:
            if existing[k] != [(model["id"], [front, back])]:
                raise Blocked("conflict")
            continue
        # A user might have moved or rewritten a previously delivered note.
        if col.db.scalar("SELECT 1 FROM notes WHERE guid=?", guid):
            raise Blocked("conflict")
        if not insert:
            raise Blocked("verification_failed")
        note = col.new_note(model)
        note.guid = guid
        note["Front"], note["Back"] = front, back
        pending.append(note)
    for note in pending:
        col.add_note(note, did)
    return len(pending)


def process(auth, job, confirm):
    with snapshot(auth) as col:
        if job["kind"] == "probe":
            target(col, job["deck"])
            basic_model(col)
            result = {"outcome": "verified"}
            if job["stats"]:
                result["report"] = report(col, job["deck"])
            return result
        if job["kind"] != "add" or not 1 <= len(job["cards"]) <= 12:
            raise Blocked("conflict")
        if check_cards(col, job, insert=True):
            confirm()  # Recheck connection and lease immediately before the only write.
            sync = col.sync_collection(auth, False)
            if sync.required != sync.ChangesRequired.NO_CHANGES:
                raise Blocked("full_sync_required")
    # Fresh server read independently checks the deck and both fields, even on replay.
    with snapshot(auth) as fresh:
        check_cards(fresh, job, insert=False)
    return {"outcome": "verified", "verified": len(job["cards"])}


def tick(auth, send=post):
    job = send("poll", {})
    if not job:
        return False
    lease = {name: job[name] for name in ("job_id", "lease")}

    def confirm():
        if send("confirm", lease) != {"valid": True}:
            raise Blocked("sync_error")

    try:
        result = process(auth, job, confirm)
    except Blocked as exc:
        result = {"outcome": exc.args[0]}
    except Exception:
        result = {"outcome": "sync_error"}
    send("finish", {**lease, **result})
    if result["outcome"] != "verified":
        raise SystemExit("Delivery blocked. Check Electives for details.")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--connect", metavar="OWNER/REPO")
    args = parser.parse_args()
    if args.connect:
        return connect(args.connect)
    if args.check:
        work = post("check", {})["work"] is True
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            print("work=" + str(work).lower(), file=output)
        return
    key_value = os.environ.pop("ANKIWEB_SYNC_KEY", "").strip()
    if not key_value:
        post("missing", {})
        raise SystemExit("Set the Actions secret in the private deployment repository.")
    auth = SyncAuth(hkey=key_value, io_timeout_secs=60)
    for _ in range(16):
        if not tick(auth):
            break


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Could not complete setup or sync. Check the repository and Electives.") from None
