# /// script
# requires-python = ">=3.11"
# dependencies = ["anki==26.11", "genanki==0.13.1", "keyring==25.7.0"]
# ///
"""Check in with Homeroom once and do any work it has for this computer.

Run it from a scheduler. It handles the address, token and check-in for every
Elective on the computer. The adapters it lists do the work.
"""
import argparse
import getpass
import os
import sys
import tomllib
from datetime import datetime, time
from importlib import import_module
from pathlib import Path
from urllib.error import HTTPError, URLError

from homeroom_connection import Connection

# Elective ID to a local module with configure(options) -> (permissions, callback).
ADAPTERS = {"anki": "anki_connection"}
CONFIG = "~/.config/homeroom/host.toml"


def load(path):
    config = tomllib.loads(Path(path).expanduser().read_text(encoding="utf-8"))
    electives = config.get("electives", {})
    if set(config) - {"url", "quiet", "electives"} or not electives or set(electives) - set(ADAPTERS):
        raise ValueError("Set url, an optional quiet list and at least one supported Elective.")
    is_quiet(config.get("quiet", []), time())  # Reject a bad range now, not at night.
    adapters = {name: import_module(ADAPTERS[name]).configure(options) for name, options in electives.items()}
    return config["url"].rstrip("/"), config.get("quiet", []), adapters


def is_quiet(ranges, now):
    """Local HH:MM-HH:MM ranges. A range can cross midnight."""
    found = False
    for item in ranges:
        start, end = (time.fromisoformat(part) for part in item.split("-"))
        found |= start <= now < end if start <= end else now >= start or now < end
    return found


def save_token(url):
    """Keep the token in the system credential store (Windows, macOS or Linux desktop)."""
    import keyring
    token = (getpass.getpass("Connection token (hidden): ") if sys.stdin.isatty() else sys.stdin.readline()).strip()
    Connection(url, token)  # Checks the format. Sends nothing.
    keyring.set_password("homeroom", url, token)


def read_token(url):
    token = os.environ.pop("HOMEROOM_CONNECTION_TOKEN", "").strip()
    if not token:
        import keyring
        token = keyring.get_password("homeroom", url)
    if not token:
        raise SystemExit("No connection token. Run again with --save-token.")
    return token


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=CONFIG, help="Settings file. Default: " + CONFIG)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--save-token", action="store_true", help="Save the connection token on this computer")
    mode.add_argument("--check-in", action="store_true", help="Only tell Homeroom what this computer offers")
    args = parser.parse_args()
    url, quiet, adapters = load(args.config)
    if args.save_token:
        save_token(url)
        print("Token saved.")
        return
    if not args.check_in and is_quiet(quiet, datetime.now().time()):
        print("Quiet hours. Nothing sent.")
        return
    host = Connection(url, read_token(url))
    try:
        count = len(host.check_in(adapters)) if args.check_in else host.run(adapters)
    except HTTPError as exc:
        raise SystemExit("Homeroom rejected the token. It may have been revoked." if exc.code == 401
                         else f"Homeroom answered {exc.code}.") from None
    except URLError:
        raise SystemExit("Could not reach Homeroom.") from None
    print(f"Checked in. Active grants: {count}.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Name the type only. A message could quote a setting or a key file.
        raise SystemExit(f"Check the host settings and Electives ({type(exc).__name__}).") from None
