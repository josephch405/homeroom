# Connections

[Electives](electives.md) work on the Cloudflare deployment on their own. A connection lets the owner delegate specific operations to a trusted computer, a scheduled container or a server. Use it when a task needs desktop software, a local account or a private network.

The host calls Homeroom over HTTPS. It needs no inbound port. While the host is offline, the dashboard and assistants can read the last report and see its date. A request waits until the host checks in or the request expires.

## Connect once

1. In the dashboard, open **Electives → Connections**, name the host and choose **Create connection**. Store the one-time token in the host’s secret settings as `HOMEROOM_CONNECTION_TOKEN`. Set `HOMEROOM_URL` to the HTTPS origin shown on the page. Keep credentials out of chat, source control, logs and command arguments.
2. Run an adapter on that host. See the examples below. The first check-in advertises the supported operations. No Elective is connected yet.
3. Refresh **Connections**. Open Anki, install it if needed, expand **Use a computer or container** and select permissions. The next run can do the work. Run it again now if you want the first report immediately.

Use one token per independently managed host. Several adapters can run together through one connection. Their list replaces the previous list at each check-in, so give independent jobs separate tokens. A missing permission pauses that binding until the host offers it again or you change the grant.

### Run a computer from one script

`scripts/homeroom_host.py` looks after the connection for a whole computer: the address, the token and the check-in. Each adapter only does its own Elective’s work. Use it when a computer serves more than one Elective, or when you want one scheduled job.

Save the settings as `~/.config/homeroom/host.toml`. They contain no keys.

```toml
url = "https://hq.example.com"
quiet = ["22:20-23:00"]  # optional, local time

[electives.anki]
deck = "Geography"
allow_add = true  # optional, default false
key_file = "~/anki/ankiweb_auth.json"  # JSON with hkey and an optional endpoint
```

Leave out `key_file` to use `ANKIWEB_SYNC_KEY` from the environment. Then run the following once each.

```sh
uv run scripts/homeroom_host.py --save-token  # asks privately, saves to the system credential store
uv run scripts/homeroom_host.py --check-in    # tells Homeroom what this computer offers, starts no work
```

Grant permissions in the dashboard, then schedule `uv run scripts/homeroom_host.py`. Every five minutes is reasonable. A check with nothing waiting makes two small requests and never contacts AnkiWeb. Do not let runs overlap. On a server without a credential store, set `HOMEROOM_CONNECTION_TOKEN` instead of using `--save-token`.

Use `quiet` to stay clear of another job that syncs the same AnkiWeb account. If two syncs collide, a card batch can fail, and failed batches are not retried. Start the range a few minutes early so a run already in progress can finish.

### Use an existing Anki collection

If your job already syncs Anki, use its open collection. Put `scripts/` from a trusted Homeroom checkout on Python’s import path. For package deployments use `node_modules/homeroom/scripts/`. The read-only integration uses `anki_connection.py`, `anki_reports.py` and `homeroom_connection.py`. It needs no new Anki login or extra sync. After a successful sync, before closing the collection, call the following with your own deck name.

```python
from anki_connection import publish_reviews

publish_reviews(col, "Geography")
```

The adapter runs read queries on the supplied collection. It cannot accept card batches. If reporting is optional for the calling job, handle reporting failures separately from its sync result. An offline or outdated source can produce outdated data. Report times indicate receipt by Homeroom.

### Run a separate adapter

Use a trusted machine with [uv](https://docs.astral.sh/uv/). Set `ANKI_DECK` to the exact deck name and supply `ANKIWEB_SYNC_KEY` through the host’s secret manager. The sync key gives the host **account-wide access**. A sync downloads a temporary collection without media. The adapter enforces the deck restriction. Homeroom never receives the sync key.

Run this once per scheduled job, or add `--interval 300` to keep checking every five minutes. The default is read-only.

```sh
uv run scripts/anki_connection.py
```

To offer uploads too, add `--allow-add` and grant **Automatically send new cards to AnkiWeb** in the dashboard. The adapter and the dashboard must both allow uploads. Once the first check passes, requested batches go to the host on its next run. Only `verified` confirms a fresh check of the uploaded notes. Sync your mobile app to see them. Existing notes cannot be edited or deleted.

If your job already has an Anki sync login, you can reuse its Anki `SyncAuth` object after closing the synced collection. This lets the adapter open its own temporary collection and verify delivery. Run the following only on a host intended for automatic additions.

```python
from anki_connection import adapter
from homeroom_connection import Connection

Connection().run({"anki": adapter("Geography", auth=auth, allow_add=True)})
```

The [GitHub workflow](electives.md#automatic-delivery-with-github) also supports automatic delivery and optional history. Disconnect it before using a host for this Elective.

## Data and removal

| Permission | What assistants can see or do |
| --- | --- |
| Counts | Read a dated card total and the number of answers in the previous seven days. |
| History | Read counts plus up to 1,000 of the latest answers for cards currently in the selected deck. Each event contains card ID, time, rating, review type and duration. No note text or media. |
| Automatic delivery | Assistants with write access can queue up to 12 cards per batch. Only the connected deck can receive them. |

Anki requests new reports on the first run and on the first check-in at least 20 hours after a successful report (24 hours for GitHub). D1 retains only the latest snapshot. `hq_anki_status` marks counts stale after two days. History defaults to 20 results, newest first. Pass `limit` from 1 to 100, an optional string `card_id`, and the returned `next_before_ms` as `before_ms` to page backward. A null cursor ends that snapshot. `truncated` means older answers exist outside the snapshot.

**Disconnect Anki** clears that binding, report, pending remote batches and remote receipts. **Revoke connection** invalidates the host token and clears every binding to that host, including those in disabled modules. Remove local secrets and stop the local job separately. An upload already in progress can finish. Removing an Elective clears its installation and grants without removing cards in Anki.

## Adding an adapter

Use the existing [Elective definition](electives.md#add-another-elective). Add a `worker` with named `permissions`, `start({settings, state, permissions, now})` for initial binding data, and `exchange({settings, state, permissions}, operation, body, now)`. The exchange receives only the binding’s data as `state`. Validate every request against a strict schema and the granted permissions. Keep all pending work inside this state so revocation removes it. Only the owner can bind a host.

The Python `Connection().run(adapters)` takes a mapping from Elective ID to a pair of supported permission keys and a local callback. The callback receives `send(operation, body)` and its granted permissions. Use `poll` for requests, `confirm` to recheck a lease before an external write, and `finish` for a bounded receipt. The adapter owns retry policy, idempotency and validation of external results. See `scripts/anki_connection.py` for the full example. To run an adapter from `homeroom_host.py`, give its module a `configure(options)` function that returns the pair, and add it to `ADAPTERS`. `configure` must work without the adapter’s own login, so a computer can check in before anything is granted. Run only locally installed handlers. Never execute a command or follow a URL supplied in a job.

The connection endpoints are Worker-authenticated POSTs under `/oauth/connections/`. The host token is stored as a digest and grants no dashboard, REST or MCP access. Owner forms remain behind Access and same-origin checks. A host with several grants must be trusted with all of them.

## Let another Elective read a summary

Declare an output on the source with a key, title, strict schema and a `read` projection. On the recipient, declare `inputs: ["anki.activity"]` and call `await shared("anki.activity")` inside its tool handler. The owner must allow this under **Share with another Elective** on Anki. The result is `null` until the grant and data exist. Anki exposes only `cards`, `answers_7d` and `as_of`. Sharing a host never grants access to this summary.

Grants refer to specific installations. Reinstalling either Elective needs fresh consent. Sharing is independent of the host chosen for the source. Bundled modules are trusted Worker code with access to deployment bindings. Review them before deploying. See `test/electives/connections.test.mjs` for a working second Elective and tests of these boundaries.
