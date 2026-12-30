"""End-to-end runner check. Only uses disposable localhost services and generated data."""
import os
import json
from urllib import request
import secrets
import socket
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import anki_sync as runner
from anki.collection import Collection
from anki.collection import ImportCsvRequest, SyncOutput


def test_sync(tmp, endpoint, password):
    seed = Collection(str(Path(tmp) / "seed.anki2"))
    auth = seed.sync_login("local", password, endpoint)
    assert auth.endpoint == endpoint
    basic = seed.models.by_name("Basic")
    for name in ["Practice", "Other::Demo"]:
        note = seed.new_note(basic)
        note["Front"], note["Back"] = "Preexisting " + name, "original"
        seed.add_note(note, seed.decks.id(name))
    seed.close_for_full_sync()
    # Only bootstrap the test fixture, never an external collection.
    assert auth.endpoint.startswith("http://127.0.0.1:")
    seed.full_upload_or_download(auth=auth, server_usn=None, upload=True)
    seed.reopen(after_full_sync=True)
    seed.close()
    job = {"kind": "add", "deck": "Practice", "cards": [
        {"front": "Pick a number", "back": "<one> & two"},
        {"front": "Wait", "back": "First line\nNext line."},
    ]}
    def sentinel():
        raise AssertionError("An unexpected upload was attempted")

    calls = []
    assert runner.process(auth, job, lambda: calls.append(True))["verified"] == 2
    assert len(calls) == 1
    assert runner.process(auth, job, sentinel)["verified"] == 2
    for modified, outcome in [
        ({**job, "deck": "Other::Demo"}, "deck_missing"),
        ({**job, "cards": [{"front": "New", "back": "discard"},
                            {"front": "Wait", "back": "do not overwrite"}]}, "conflict"),
    ]:
        try:
            runner.process(auth, modified, sentinel)
        except runner.Blocked as exc:
            assert exc.args == (outcome,)
        else:
            raise AssertionError("invalid job succeeded")

    # A full-sync prompt after staging must fail closed, even on an empty target.
    denied = SyncOutput(required=SyncOutput.ChangesRequired.FULL_UPLOAD)
    original = Collection.sync_collection
    def reject_write(self, credentials, media):
        return denied if self.note_count() else original(self, credentials, media)
    with patch.object(Collection, "sync_collection", reject_write):
        try:
            runner.process(auth, {**job, "cards": [{"front": "No", "back": "upload"}]}, lambda: None)
        except runner.Blocked as exc:
            assert exc.args == ("full_sync_required",)
        else:
            raise AssertionError("expected refusal")

    probe = {"kind": "probe", "deck": "Practice", "stats": True}
    assert runner.process(auth, probe, sentinel)["report"] == {"cards": 3, "answers_7d": 0}
    assert runner.process(auth, {**probe, "stats": False}, sentinel) == {"outcome": "verified"}
    with runner.snapshot(auth) as col:
        assert col.note_count() == col.card_count() == 4
        fields = col.db.list("SELECT flds FROM notes")
        assert "Preexisting Other::Demo\x1foriginal" in fields
        assert "Pick a number\x1f&lt;one&gt; &amp; two" in fields
        assert "Wait\x1fFirst line<br>Next line." in fields

    if len(sys.argv) == 2:
        assert sys.argv[1].startswith("http://127.0.0.1:")
        file = Path(tmp) / "import.txt"
        file.write_text(sys.stdin.read(), encoding="utf-8")
        desktop = Collection(str(Path(tmp) / "desktop.anki2"))
        did = desktop.decks.id("Practice")
        meta = desktop.get_csv_metadata(str(file), None)
        desktop.import_csv(ImportCsvRequest(path=str(file), metadata=meta))
        assert desktop.db.scalar("SELECT did FROM cards") == did
        assert desktop.db.scalar("SELECT flds FROM notes") == "City in Iceland?\x1fReykjavík"
        desktop.close()

        def transport(op, data):
            msg = request.Request(sys.argv[1] + "/" + op, data=json.dumps(data).encode())
            with request.urlopen(msg, timeout=10) as response:
                return json.load(response)

        assert transport("check", {})["work"]
        assert runner.tick(auth, transport)  # read-only probe
        assert runner.tick(auth, transport)  # addition
        assert not runner.tick(auth, transport)
        assert not transport("check", {})["work"]
        with runner.snapshot(auth) as col:
            assert col.note_count() == 5
            assert "City in Iceland?\x1fReykjavík" in col.db.list("SELECT flds FROM notes")
    print("Local Anki sync, replay, conflict, aggregate counts and full-upload refusal passed.")


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            address = sock.getsockname()
        password = secrets.token_urlsafe(24)
        env = dict(os.environ, SYNC_BASE=str(Path(folder) / "server"),
                   SYNC_HOST=address[0], SYNC_PORT=str(address[1]),
                   SYNC_USER1="local:" + password, RUST_LOG="warn")
        service = subprocess.Popen([sys.executable, "-m", "anki.syncserver"], env=env)
        try:
            for _ in range(100):
                try:
                    with socket.create_connection(address, timeout=.2):
                        break
                except OSError:
                    time.sleep(.05)
            else:
                raise RuntimeError("local sync server did not start")
            test_sync(folder, "http://%s:%d/" % address, password)
        finally:
            service.terminate()
            service.wait(timeout=10)
