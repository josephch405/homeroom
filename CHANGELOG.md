# Changelog

Every release is a git tag with an entry here. Entries say what you need to do when upgrading, if anything.

Released migrations are never renamed or edited, because D1 tracks them by file name.

## v0.12.0 (unreleased)

**The artifact catalog lives in D1.** Each publish updates one row, so publishing two different artifacts at once keeps both entries. HTML and JSON stay at the same KV keys. A publish saves two KV writes. HTTP endpoints, MCP tools and artifact URLs are unchanged. Portal callers of `publishArtifact` need both the standard `DB` and `HQ_KV` bindings, including in test fixtures.

**Upgrading** requires migration `0014_artifact_catalog.sql` before the new Worker starts. It adds an empty table. Existing artifacts stay readable from KV and move into the catalog on their next publish. Keep the old index and metadata keys. The dashboard still reads them for older entries. Native portals can still read their own snapshot keys.

**Rollback** is simplest before the first publish. Older Workers only see the old catalog. After publishing, prefer fixing forward. To roll back, pause publishers and restore the affected KV metadata and index from `artifact_catalog` before routing traffic to the old Worker. Keep the D1 table. KV payloads and D1 cannot commit together. Retry a failed publish with the same payload.

## v0.11.0 (unreleased)

**[Connections](docs/connections.md)** let a scheduled container or a long-running host serve several Electives. The owner grants each permission in the dashboard. Trusted Electives can also share declared summaries with a specific installation when the owner allows it.

Anki sends requested cards automatically through a trusted host or the private GitHub workflow. Both can optionally share up to 1,000 recent review answers. An existing synced collection can report reviews without a new login. Refresh the assistant’s tool list to use the new filters on `hq_anki_status`.

`scripts/homeroom_host.py` runs every adapter on a computer from one settings file, saves the token in the system credential store and can check in without starting work. The Python clients now identify themselves, because Cloudflare rejects Python’s default client name with error 1010. Update the scripts on any host that reports a 403.

**Upgrading** requires migration `0013_elective_connections.sql` before deploying. It adds an empty registry and a revocation trigger. Anki keeps the configured deck. This release removes manual import. Cancel any old unsent batches before setting up GitHub. They are never delivered automatically. An unconnected deck needs setup before it accepts cards. No host, schedule, sharing grant or new MCP tool is enabled by this upgrade.

## v0.10.0 (unreleased)

**Electives** adds optional tools to an existing MCP connection. Open the dashboard gear and select **Electives**. The first integration prepares cards for one Anki deck. Review cards on your phone, import them on desktop or opt into a private GitHub Actions workflow for automatic delivery. See [Electives](docs/electives.md) for the setup and developer example.

**Upgrading** requires the additive D1 migration `0012_electives.sql`. No tools or schedules turn on by default. A clone includes Anki in the catalog. Package users can add `anki` from `homeroom/electives` to their portal list. Existing deployments keep their current portal lists.

## v0.9.0 (2026-12-29)

**Tasks can have subtasks, and ideas can wait in a backlog.**

- Give a task a `parent_id` and it sits under that task on the Tasks page. The parent shows "3 of 10 done", and its subtasks fold away. One level only.
- The new `backlog` status keeps an idea out of active lists, the Overview and agent briefs until you move it to the queue. It has its own tab on the Tasks page.
- The Tasks page loads up to 1000 tasks. It used to stop at 100 of any status, so open ones could go missing.

**Upgrading:** apply migration `0011_task_parents.sql` before deploying. It adds one column. Existing tasks and callers work as before.

## v0.8.0 (2026-12-29)

**The Overview can open with how your life is going.** Save a memory at `areas/<name>` and it gets a row with a status, where it is heading, the latest outcome, and how recent that is. One sentence at the top sums them up. Open tasks of yours that an area points at appear under "Needs you". The README has the fields.

- Deadlines, loop alerts and agent claims are folded into one System line. It starts open if you have no areas.
- The three count tiles are gone. "Upcoming Tasks" never went above 5, because the page only loads 5.
- Rule proposals and urgent messages stay visible, now at the top.
- The Overview is narrower and quieter, and the main navigation fits on one line on a phone.

**Upgrading:** nothing to do. No migration, and no change to the tools or the REST API. If you already keep memories directly under `areas/`, they will appear on the Overview.

## v0.7.0 (2026-12-28)

**Rules moved into the Memory page.** They were already stored as memories. Now they get a badge and a filter there instead of a page of their own.

- Proposals waiting for your approval are always at the top of the page.
- The list is grouped by what agents see: rules and pinned items go out in every brief, and everything else is looked up when needed. Unpinned rules used to be listed as if agents didn't always get them.
- Every item has the same Archive button, with Undo. Archived, rejected and expired items are under the "archived" filter, with Restore.
- Buttons no longer reload the page. A double-tap on Approve used to archive the rule it had just approved.

**Upgrading:** nothing to do. No migration, and no change to the tools or the REST API. `/rules` redirects to the rules filter on the Memory page. If your own tests read the `/rules` page, point them at `/memory`.

## v0.6.0 (2026-12-27)

**Homeroom can now be installed as a package.** Your repo keeps its config and portals, and pins a Homeroom version. Running HQ from a clone still works the same way.

- `createHomeroom({ portals })` from `homeroom` builds the Worker. The list is required, even when empty, and a missing or malformed one fails the deploy.
- `homeroom/portal` holds everything a portal may import from core. Removing or changing one of those is a breaking release.
- `homeroom/testing` holds what your own tests need to run your portals and real config against the installed core.
- `src/portals/index.js` now exports a `portals` array. It was a function returning one.
- The dashboard footer and the MCP server report the version in `package.json`.

Also since the first commit:

- Tasks page grouped by due date, with lenses, search, a detail drawer and keyboard shortcuts.
- Independent scope checkboxes on the Clients page, including tokens that can only publish artifacts.
- Projects can link several repositories.
- Recurring job coverage and possible duplicates on the Loops page.
- Board moved under Work, and Admin > Usage shows aggregate click counts.

**Upgrading:** apply migrations `0009` and `0010`. If you added portals to `src/portals/index.js`, change the function to an array.
