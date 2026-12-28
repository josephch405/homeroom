# Changelog

Every release is a git tag with an entry here. Entries say what you need to do when upgrading, if anything.

Released migrations are never renamed or edited, because D1 tracks them by file name.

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
