"""Host script checks. Standard library only, with a local server and made-up tokens.

Run with: python -B test/electives/host.test.py
"""
import contextlib
import io
import json
import os
import sys
import threading
import types
import unittest
from datetime import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import anki_connection
import homeroom_connection
import homeroom_host

URL, TOKEN = "https://hq.example.test", "hq_host_" + "x" * 43


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        operation = self.path.rsplit("/", 1)[1]
        self.server.seen.append((operation, body, self.headers))
        reply = {"hello": {"bindings": self.server.bindings}, "poll": self.server.jobs.pop(0) if
                 operation == "poll" and self.server.jobs else None}.get(operation, {"recorded": True})
        self.send_response(self.server.status)
        self.end_headers()
        self.wfile.write(json.dumps(reply).encode())

    def log_message(self, *args):
        pass


class HostTest(unittest.TestCase):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.server.seen, self.server.jobs, self.server.status = [], [], 200
        self.server.bindings = [{"elective": "anki", "binding": "a" * 36, "permissions": ["counts", "add"]}]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        (self.folder / "key.json").write_text('{"hkey": "made-up"}')
        self.stored = {}
        self.keyring = types.SimpleNamespace(
            get_password=lambda service, name: self.stored.get((service, name)),
            set_password=lambda service, name, value: self.stored.update({(service, name): value}))
        self.config()

    def config(self, top="", anki="allow_add = true"):
        key = (self.folder / "key.json").as_posix()
        (self.folder / "host.toml").write_text(
            f'url = "{URL}"\n{top}\n[electives.anki]\ndeck = "Practice"\nkey_file = "{key}"\n{anki}\n')

    def run_host(self, *args, stdin="", token=TOKEN):
        """Returns everything printed. The token must never be part of it."""
        base = "http://127.0.0.1:%d/oauth/connections/" % self.server.server_port
        create = homeroom_connection.Connection.__init__

        def local(connection, *values):
            create(connection, *values)
            connection._base = base
        output = io.StringIO()
        with patch.object(homeroom_connection.Connection, "__init__", local), \
                patch.dict(sys.modules, keyring=self.keyring), patch.object(sys, "stdin", io.StringIO(stdin)), \
                patch.dict(os.environ, {"HOMEROOM_CONNECTION_TOKEN": token}), \
                patch.object(sys, "argv", ["host", "--config", str(self.folder / "host.toml"), *args]), \
                contextlib.redirect_stdout(output):
            try:
                homeroom_host.main()
            except SystemExit as exc:
                output.write(str(exc))
            self.token_left = "HOMEROOM_CONNECTION_TOKEN" in os.environ
        self.assertNotIn(TOKEN, output.getvalue())
        return output.getvalue()

    def operations(self):
        return [operation for operation, _, _ in self.server.seen]

    def test_check_in_only_starts_no_work(self):
        self.server.jobs = [{"kind": "probe"}]
        (self.folder / "key.json").unlink()  # Not needed to check in.
        self.assertIn("Active grants: 1", self.run_host("--check-in"))
        self.assertFalse(self.token_left)
        [(operation, body, headers)] = self.server.seen
        self.assertEqual((operation, body), ("hello", {"capabilities": ["anki.counts", "anki.history", "anki.add"]}))
        self.assertEqual(headers["User-Agent"], "homeroom-connection/1.0")
        self.assertEqual(headers["Authorization"], "Bearer " + TOKEN)

    def test_idle_run_never_loads_anki(self):
        with patch.dict(sys.modules, {"anki_sync": None}):  # Importing it would fail.
            self.assertIn("Checked in", self.run_host())
        self.assertEqual(self.operations(), ["hello", "poll"])

    def test_job_uses_the_saved_login(self):
        self.server.jobs = [{"kind": "probe", "deck": "Practice", "stats": True, "job_id": "1", "lease": "2"}]
        logins = []

        def process(auth, job, confirm):
            logins.append(auth)
            return {"outcome": "verified", "report": {"cards": 1, "answers_7d": 0}}
        fake = types.SimpleNamespace(SyncAuth=lambda **values: values, process=process)
        with patch.dict(sys.modules, anki_sync=fake):
            self.run_host()
        self.assertEqual(logins, [{"hkey": "made-up", "endpoint": None, "io_timeout_secs": 60}])
        self.assertEqual(self.operations(), ["hello", "poll", "finish", "poll"])

    def test_missing_key_never_takes_a_job(self):
        (self.folder / "key.json").unlink()
        with self.assertRaises(RuntimeError):
            self.run_host()
        self.assertEqual(self.operations(), ["hello"])

    def test_empty_key_never_takes_a_job(self):
        for content in ['{"hkey": ""}', '{"hkey": " "}', '{"hkey": null}']:
            (self.folder / "key.json").write_text(content)
            with self.assertRaises(RuntimeError, msg=content):
                self.run_host()
        (self.folder / "host.toml").write_text(f'url = "{URL}"\n[electives.anki]\ndeck = "Practice"\nallow_add = true\n')
        with patch.dict(os.environ, {"ANKIWEB_SYNC_KEY": " "}), self.assertRaises(RuntimeError):
            self.run_host()
        self.assertEqual(self.operations(), ["hello"] * 4)

    def test_read_only_by_default(self):
        self.config(anki="")
        self.run_host("--check-in")
        self.assertEqual(self.server.seen[0][1], {"capabilities": ["anki.counts", "anki.history"]})

    def test_quiet_hours(self):
        self.config('quiet = ["00:00-23:59", "23:59-00:00"]')
        self.assertIn("Quiet hours", self.run_host())
        self.assertEqual(self.server.seen, [])
        self.run_host("--check-in")
        self.assertEqual(self.operations(), ["hello"])
        for now, expected in [("22:29", False), ("22:30", True), ("23:59", True), ("00:14", True), ("00:15", False)]:
            self.assertEqual(homeroom_host.is_quiet(["22:30-00:15"], time.fromisoformat(now)), expected, now)
        self.assertFalse(homeroom_host.is_quiet(["09:00-10:00"], time(10)))

    def test_token_is_saved_and_reused(self):
        self.assertIn("--save-token", self.run_host(token=""))
        self.assertIn("Token saved", self.run_host("--save-token", stdin=TOKEN + "\n", token=""))
        self.assertEqual(self.stored, {("homeroom", URL): TOKEN})
        self.assertEqual(self.server.seen, [])
        self.assertIn("Checked in", self.run_host(token=""))
        with self.assertRaises(ValueError):
            self.run_host("--save-token", stdin="not a token\n", token="")
        self.assertEqual(self.stored, {("homeroom", URL): TOKEN})

    def test_clear_errors(self):
        self.server.status = 401
        self.assertIn("rejected the token", self.run_host())
        self.server.status = 503
        self.assertIn("answered 503", self.run_host())

    def test_bad_settings_are_refused(self):
        for top, anki in [('quiet = ["late"]', ""), ("typo = 1", ""), ("", 'allow_add = "false"'), ("", "allow-add = true")]:
            self.config(top, anki)
            with self.assertRaises(ValueError, msg=(top, anki)):
                self.run_host()
        self.assertEqual(self.server.seen, [])

    def test_a_ready_login_still_works(self):
        ready = object()
        fake = types.SimpleNamespace(process=lambda auth, job, confirm: {"outcome": "verified" if auth is ready else "sync_error"})
        jobs = iter([{"kind": "probe", "deck": "Practice", "stats": False, "job_id": "1", "lease": "2"}, None])
        sent = []
        with patch.dict(sys.modules, anki_sync=fake):
            anki_connection.adapter("Practice", auth=ready, allow_add=True)[1](
                lambda operation, data: next(jobs) if operation == "poll" else sent.append(data), {"add"})
        self.assertEqual(sent[0]["outcome"], "verified")


if __name__ == "__main__":
    unittest.main()
