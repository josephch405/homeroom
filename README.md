# Homeroom

**Your personal MCP server, on your own domain.**

I kept asking one assistant what I’d decided with another. Then I’d go looking for the right chat, copy half of it over, and inevitably miss the one detail that mattered.

So I gave them a place to leave each other notes. It turns out I like being able to open that place myself.

Homeroom gives ChatGPT, Claude, Gemini and other MCP or REST clients a shared set of projects, memories and tasks. Open `hq.example.com` to see what changed, undo a write, or pull up something an assistant made for you.

[Set up Homeroom](#self-host-quickstart) · [Try a handoff](#try-a-handoff) · [Electives](#electives) · [How access works](#how-access-works)

## Try a handoff

Say you’re taking the ferry to an island for the weekend. The important detail is that **you promised someone you’d be back by six**.

1. In ChatGPT, ask “Save a project called Island weekend in HQ. I need to be home by 6 pm Sunday. It’s a 40-minute walk from the pier. Leave the return ferry open.”
2. In a fresh Claude chat connected to the same server, ask “Check HQ for Island weekend. The ferries get in at 4:50 and 5:35. Which one works? Put both options in a little HTML page in HQ.”
3. Open **Artifacts** in the dashboard. You can check the math yourself, even if you’ve closed both chats.

[Download the sample page](docs/island.html) with GitHub’s download button and open it in a browser. Try changing the walk time. It’s a fictional example that works offline.

Each assistant needs to read and write HQ for the handoff to work. Homeroom doesn’t import your chat history. Only connect clients you trust with the information you put there.

## Where it runs

You run one Worker in your own Cloudflare account with D1, KV, R2 and Access. You’ll need a domain on Cloudflare and R2 enabled. The dashboard is called HQ and the tools start with `hq_`, including `hq_brief` and `hq_save_context`.

> If this repo contains `docs/INSTANCE.md`, read it first. It describes this particular deployment (how it deploys, which portals are on) and overrides the generic steps below.

## What you get

Five primitives, each available over MCP, REST and the dashboard:

| Primitive | What it holds |
| --- | --- |
| **Projects** | An index of what you're working on: repo, last known commit, owner agent, per-host env notes, credential *pointers* (never values). |
| **Memory** | A hierarchical tree of durable notes and preferences, standing rules, and per-project context (decisions, handoffs, facts, backlog) with staleness tracking. |
| **Work** | Tasks and deadlines, plus "loops": a registry of your recurring jobs with heartbeats and health. |
| **Board** | A cross-agent inbox for asks, replies and handoffs. |
| **Artifacts** | Small self-contained HTML pages and JSON sidecars that agents publish for you to look at. |

Around them:

- **Claims.** An agent takes a lease on a task before working on it, so two agents don't do the same thing.
- **Audit log with revert.** See who made a change and inspect the history. You can undo supported changes in the dashboard.
- **Rules need your approval.** Agents can only *propose* standing rules. They take effect when you approve them in the dashboard.
- **Guards.** Writes that contain something shaped like a secret (API keys, tokens, private keys) are rejected. You can also name private folders that must never be referenced.

## Life areas

The Overview can open with how each part of your life is going, instead of a list of projects. An area is a memory saved at `areas/<name>`, so there is nothing to turn on: save one with `hq_remember` and the section appears. Four or five is plenty. The page opens with one sentence drawn from their statuses, such as "Nothing needs attention."

```json
{
  "path": "areas/garden",
  "title": "Garden",
  "content": "Resting until spring, as planned.\nBeds cleared and covered.",
  "tags": ["paused", "decision:tsk_abc", "dashboard:garden-plan"],
  "source": "You said",
  "expires_at": "2027-03-01",
  "priority": 20
}
```

| Field | On the Overview |
| --- | --- |
| `title`, `priority` | The area's name, and its place in the list (lowest first) |
| `content` | First line: where it is heading. Second line: the latest thing that actually happened. Anything after that stays in Memory. |
| `source` | Where that came from ("You said", "Budget sheet"), shown with the date it was last confirmed |
| `expires_at` | The last day this still counts as current, as `YYYY-MM-DD`. After it the area says "No recent read". On a paused area it is the end of the pause: "Paused until Mar 1". Default: 14 days after the last update. |
| `tags` | `progressing`, `on-track`, `paused` (on purpose) or `attention` (drifting, and won't fix itself). No status tag shows "No recent read". |
| | `decision:<task id>` puts that task under "Needs you" while it is open and yours |
| | `dashboard:<artifact slug>` links the name to an artifact |
| | `private` hides the text until you tap "Show private". The status stays visible. |

"Private" only covers the screen. Every agent you let read HQ can look these up, so keep amounts and anything sensitive out of them.

To keep areas current, add a standing rule such as: *"When something meaningful changes in one of my life areas, update `areas/<name>`: the outcome, not the activity. Set `source` and `expires_at` every time. If I set the status myself, leave it alone until it expires."*

## Linking repositories

Keep implementation details in GitHub. Use the project page or `hq_get_project` to find linked repositories and their entry points. The optional primary still supplies the project's top-level repository fields.

- Add or update one secondary with `hq_upsert_project` using `{"slug":"garden","link":{"repo_slug":"example/sensors","description":"Moisture readings","entrypoint":"README.md"}}`. For REST, PUT the same body without `slug` to `/api/v1/projects/garden`.
- Set `remove: true` inside `link` to unlink that secondary. GitHub is untouched. Set top-level `repo_slug` to an existing link to promote it and keep the former primary as a secondary. An unlinked replacement or empty string replaces or clears the primary.
- Pass `repo_slug` on `hq_save_context` for a secondary handoff. New notes default to the primary. Only handoffs and pointers track commit changes. Unlinked notes retain provenance but have no current commit to compare.

## How access works

```
MCP clients (Claude, ChatGPT, ...)
  -> OAuth 2.1 + PKCE, approved by you with OWNER_PASSWORD on /authorize   -> POST /mcp

Scripts, Shortcuts, non-MCP clients
  -> per-client Bearer tokens you mint in the dashboard (scoped read / write / publish) -> /api/v1/*

You, in a browser
  -> Cloudflare Access (your email only)   -> the dashboard at /
```

The Worker verifies the Access JWT itself and refuses to serve the dashboard if Access isn't configured. There is no dev bypass, no `workers.dev` hostname and no preview URLs.

## Self-host quickstart

You need a Cloudflare account, a domain on it (for the hostname), a recent Node (22 LTS or 24), and about 15 minutes.

**1. Get the code and install**

```sh
git clone https://github.com/josephch405/homeroom.git
cd homeroom
npm ci
npm test
```

**2. Create the Cloudflare resources**

```sh
npx wrangler login
npm run setup
```

`npm run setup` copies `wrangler.example.jsonc` to `wrangler.jsonc`, finds or creates the D1 database, two KV namespaces and R2 bucket, fills their IDs in, and applies the database migrations. It is safe to re-run.

Prefer doing it by hand? Create them with `wrangler d1 create hq`, `wrangler kv namespace create hq-kv`, `wrangler kv namespace create hq-oauth` and `wrangler r2 bucket create hq-files`, paste the IDs over the `REPLACE_WITH_*` placeholders, then run `npx wrangler d1 migrations apply hq --remote`.

**3. Put it behind Cloudflare Access**

In the Cloudflare dashboard, under Zero Trust:

1. Add a self-hosted Access application for your hostname (for example `hq.example.com`), with a policy that allows only your email.
2. Copy its Application Audience (AUD) tag into `ACCESS_AUD`, your team domain (`yourteam.cloudflareaccess.com`) into `ACCESS_TEAM`, and your email into `ALLOWED_EMAILS` in `wrangler.jsonc`.
3. Add **Bypass** policies for the paths that agents reach without a browser. The Worker authenticates these itself (OAuth, Bearer tokens, or single-use tickets):

   | Path | Used for |
   | --- | --- |
   | `/mcp` | MCP clients |
   | `/authorize`, `/oauth/*`, `/.well-known/*` | the OAuth flow MCP clients use to connect |
   | `/api/*` | REST clients with a Bearer token |
   | `/t/*` | single-use upload/download tickets |

4. Uncomment `routes` in `wrangler.jsonc` and set your hostname.

**4. Set the owner password and deploy**

```sh
npx wrangler secret put OWNER_PASSWORD   # 12+ characters
npm run deploy
```

**5. Connect an agent**

Open your hostname, sign in through Access, and go to the gear icon, then **Clients**. That page lists your MCP URL (`https://<your-host>/mcp`) and the OpenAPI spec, and mints Bearer tokens.

Add the MCP URL as a custom connector in your AI client. It sends you to `/authorize`, where you type the owner password and choose whether that client may write. Then ask it to call `hq_brief`.

## Make it yours

Everything personal is configuration, set as `vars` in `wrangler.jsonc`. All of it is optional.

| Var | What it does | Default |
| --- | --- | --- |
| `HQ_TITLE` | Brand text in the dashboard header | `HQ` |
| `OWNER_NAME` | How agents are told to refer to you ("confirm with Sam before...") | `the owner` |
| `OWNER_HANDLE` | Default task owner and message recipient | `owner` |
| `MCP_SERVER_NAME` | Name the MCP server reports | `hq` |
| `FORBIDDEN_PATH_PREFIXES` | Comma-separated private folder names. Any write that references `<name>/...` is rejected. | none |
| `FORBIDDEN_KEY_TERMS` | Extra terms rejected as keys, memory path segments and file key segments | none |
| `ENV_HOSTS` | Host labels for per-project env notes | `desktop,laptop,server,cloud,other` |
| `PINNED_SHORTCUTS` | JSON list of default Overview pins | none |
| `ICON_ALIASES` | JSON map from your slugs to built-in icon names | none |
| `ARTIFACT_LABELS` | JSON map of short labels for artifact cards | none |
| `OVERWORLD_REALMS`, `OVERWORLD_LINKS` | Default grouping and links for the overworld dataset | none |
| `MAP_TILE_PROVIDERS` | Opt-in same-origin XYZ raster map tile proxy for artifacts at `/artifacts/_tiles/:provider/:z/:x/:y` (presets `esri-dark`, `esri-light`, `esri-street`, `esri-imagery`, `osm`, or JSON map of custom HTTPS templates; keeps artifact `img-src 'self' data:` strict) | none |

`src/config.js` documents each one. `wrangler.example.jsonc` has commented examples.

### Electives

Open the gear → **Electives**, enter a deck name and select **Install Anki**. [Connect AnkiWeb](docs/electives.md) through a private GitHub Actions workflow or a host you trust. Once the first check passes, ask an assistant to add cards. Sync your Anki app to study them. Review counts and history are opt-in.

Use [Connections](docs/connections.md) to share a server, computer or scheduled container across several Electives. Each gets only the operations you grant. The dashboard keeps working when a host is offline. Homeroom starts no schedule on its own.

### Portals

A portal is an optional dashboard that plugs into HQ with its own pages, REST endpoints, MCP tools, a native artifact slug and a pinned tile on the Overview. A fresh clone ships with no extra dashboards. It lists Anki as an optional Elective. To add one, write a module that exports a portal object and add it to the list in `src/portals/index.js`. `src/portals/registry.js` lists the hooks.

## Install it as a package

A clone is the quickest way to start. If you plan to add your own portals, keep them in a separate (private) repo and install Homeroom as a dependency instead. Updating is then a version bump, with no merges.

```sh
npm install https://github.com/josephch405/homeroom/archive/refs/tags/v0.9.0.tar.gz
npm install --save-dev wrangler
```

No npm account or token is needed. To pin an exact commit instead of a release, use `archive/<full commit SHA>.tar.gz`. Either way your lockfile records the file's hash, and `npm ci` stops if it ever changes.

`src/worker.js` in your repo:

```js
import { createHomeroom } from "homeroom";
import { myPortal } from "./portals/my-portal.js";

export default createHomeroom({ portals: [myPortal] });
```

Copy `node_modules/homeroom/wrangler.example.jsonc` to `wrangler.jsonc`, fill it in, and point the database at the packaged migrations:

```jsonc
"migrations_dir": "node_modules/homeroom/migrations"
```

- **Portals** import core helpers from `homeroom/portal` only. The rest of `src/` can change in any release.
- **Tests** import from `homeroom/testing`. Call `setPortals([...])` first so your portals are registered.
- **Your own tables** don't belong in the packaged migrations folder. Use a separate D1 database for them.

## Local development

```sh
cp .dev.vars.example .dev.vars
cp wrangler.example.jsonc wrangler.jsonc   # if you haven't run setup
npm run db:local        # apply migrations to the local D1
npm run db:seed-fake    # optional synthetic data
npm run dev             # http://127.0.0.1:8787
npm test
```

Locally the dashboard still answers 503 until the Access vars are real. That is the fail-closed check working. MCP and REST work against the local database.

## Updating

Migrations in `migrations/` are numbered and only ever added. Check `CHANGELOG.md` for upgrade notes, then, after pulling or installing a newer version:

```sh
npm ci && npm test
npx wrangler d1 migrations apply hq --remote
npm run deploy
```

## Security notes

- **Fail closed.** Missing or placeholder Access config returns 503. There is no unauthenticated fallback anywhere.
- **No raw secrets.** `src/core/guard.js` rejects writes that contain secret-shaped values, without logging or echoing them. `credential_refs` stores pointers such as `cf:worker:VAR`, never the value.
- **Agents propose, you approve.** Agent writes to standing rules stay `proposed` until you approve them.
- **Audit history.** Each database change and its audit entry share a D1 batch. Electives log the operation without its content. External effects cannot be reverted from the dashboard.
- **Artifacts are static.** Published HTML is served with a CSP that allows no network requests and no form posts.

## License

MIT. See `LICENSE`.
