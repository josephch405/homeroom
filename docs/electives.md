# Electives

An Elective adds tools to the MCP connection you already use. An owner who can sign in to the dashboard chooses which tools to enable. The deployment ships the available code. Installing from the dashboard saves the choice and settings without fetching or running new code.

## Try Anki

1. Open **Settings** (the gear) → **Electives**. Enter the exact name of one existing top-level deck other than Default. Select **Install Anki**.
2. Ask your assistant to make a card for that deck. For example, “Make one Anki card about Iceland’s capital for my Geography deck.” Refresh its tool list if the new tools don’t appear.
3. Follow the returned link to **Electives → Anki** and review the cards. On iPhone or iPad, tap **Add in AnkiMobile** once per card. On desktop, download the text file and import it into Anki. Check the deck, select Basic and choose to ignore existing notes. Confirm in the dashboard once you’ve checked the result.

This works with the standard Worker and D1. No additional account, computer running in the background or automation is required. The [AnkiMobile link](https://docs.ankimobile.net/url-schemes.html) opens the app in its active profile. Check that profile before adding. [Desktop import](https://docs.ankiweb.net/importing/text-files.html) uses tab-separated UTF-8 text with deck, note type, column and HTML headers. Both paths escape card text. A manually confirmed batch is recorded as `owner_confirmed`. The dashboard cannot tell whether you tapped a link or imported a file successfully.

### Optional automatic delivery

For unattended additions, use a **private** GitHub repository containing your deployment, with a `main` branch and Actions enabled. The workflow reads `scripts/anki_sync.py` in a clone or the locked Homeroom package in an npm deployment. Review changes to that repository carefully. Only enable this if you trust everyone who can change its workflows.

- The sync key gives **account-wide** AnkiWeb access. The runner downloads a disposable copy of your collection without media. The single-deck restriction is enforced by the code. GitHub hosts that temporary copy and the key, so use manual review if you prefer to keep them off GitHub.
- Runs start upon committing the workflow, every six hours and on manual dispatch. GitHub may delay a scheduled run. Private runs consume Actions allowance and can incur charges. No schedule is installed by Homeroom itself.
- Sync your existing collection to AnkiWeb first. Use the English Basic note type with Front and Back and a single card template without a deck override. The workflow adds plain notes only. It stops on conflicting fronts or a full-upload request.

Finish or discard pending manual batches. On the Anki page, open **Set up automatic sync**, enter your deployment repository, optionally share aggregate counts, then choose **Show GitHub setup**.

1. Follow the link to add an encrypted Actions secret called `ANKIWEB_SYNC_KEY`. Use only your existing sync key, never a password or a JSON file. If you don’t have a key, the **Need a key?** section shows a one-time command for [uv](https://docs.astral.sh/uv/) and the signed-in [GitHub CLI](https://cli.github.com/). Run it in your trusted checkout. It signs in to AnkiWeb locally and pipes the key into `gh secret set`. No secret goes into chat, the dashboard or the workflow file.
2. Use **Create the workflow**. Review and commit the prefilled file to `main`. If the editor opens blank, copy the workflow under the link to `.github/workflows/anki.yml`. Check for deployment automation triggered by a commit to your repository.
3. Wait for the first run and refresh the page. It checks the named deck and note type before accepting any writes. Fix missing keys, account or deck problems and rerun from GitHub Actions. On a working connection you’ll see **AnkiWeb connected**. Sync AnkiMobile to pick up new cards.

To stop automatic delivery, **Disconnect sync** in the dashboard and disable or delete the workflow and its Actions secret on GitHub. A sync that has already started may finish. Reconnecting needs the new workflow URL. To change the permitted deck, remove Anki under **Permissions and removal** and reinstall it.

### What the tools can do

| Tool | Access | Result |
| --- | --- | --- |
| `hq_anki_status` | Read | Mode, approved deck, readiness and up to 16 recent receipts. Optional `job_id` or `deck` filter. If enabled, the last dated card count and number of review answers over seven days. |
| `hq_anki_add_cards` | Write | A receipt for 1–12 plain front/back pairs in the approved deck. On manual delivery, share the returned URL with the owner. On automatic delivery, follow the job ID until `verified` or `blocked`. |

A batch can be ready for import, queued, running, confirmed by the owner, verified, discarded or blocked. Verification downloads a fresh collection and compares both fields. Identical active or completed batches reuse their receipts. Conflicting existing notes block automatic delivery. After a failure, check Anki before retrying the same request.

D1 holds the settings, up to 16 pending batches, and up to 100 receipts per installation. Finishing, discarding or removing clears pending text. Unfinished jobs expire after seven days and receipts after thirty. Expiry is evaluated on access and persisted on the next write. Audit entries record the actor and action and omit settings, card text and sync credentials. An external write cannot be undone from the audit page.

## Add another Elective

A deployment can include trusted modules alongside its portals. In a clone, add your module to the list in `src/worker.js`. If you use Homeroom as a dependency, import the bundled Anki module or define your own using `homeroom/electives` (v0.10.0 onwards).

```js
import { createHomeroom } from "homeroom";
import { anki, defineElective } from "homeroom/electives";
import { z } from "zod";

const garden = defineElective({
  id: "garden",
  title: "Garden",
  description: "Let assistants check the greenhouse temperature.",
  settings: z.strictObject({}),
  actions: [{
    name: "temperature",
    title: "Read temperature",
    description: "Return the latest greenhouse temperature in Celsius.",
    write: false,
    inputSchema: z.strictObject({}),
    run: async ({ env }) => ({ celsius: await env.HQ_KV.get("garden:temperature") }),
  }],
});

export default createHomeroom({ portals: [anki, garden] });
```

This example assumes another process updates the KV value. No background job is needed to serve the read. To omit Anki entirely, leave it out of the list. Existing portal lists still work unchanged.

- Use a unique ID and action names. The example becomes `hq_garden_temperature`. Use strict schemas, declare `write` explicitly and set `external: true` on tools that contact another service. Each action inherits the connection’s pause and write policy. Every invocation checks the current installation again.
- An optional trusted `setupHtml` string supplies form fields. Names map to strings in `settings`. For controls after installation, use `render` and named owner `commands` with strict input schemas. Escape every variable before placing it in markup. Keep credentials in service bindings or a dedicated secret store.
- A handler receives `{ env, origin, settings, state, actor, now }` plus its parsed input. Mutate `state` only on writes. It is small JSON, capped at 512 KiB. The core checks the revision and records an audit entry in the same D1 batch. A competing update fails without automatically replaying the action. External effects need their own idempotency.
- The optional Anki workflow authenticates with short-lived GitHub OIDC tokens bound to the URL and request body. The handler checks the private repository, workflow, main branch, commit, event and runner environment, and remembers the repository ID on first contact. Only the installed connection can request a job. The runner rechecks its lease immediately before a write.
- These modules have the same trust as other Worker code. Review them before deployment. Removing an installation deletes its state and disables its tools. It does not delete upstream data or revoke credentials held elsewhere.

Run `npm test` for the dashboard, access, discovery, export and signed workflow checks. For the optional integration test, install `anki==26.11` and `genanki==0.13.1` in a Python environment and run `node test/electives/end-to-end.mjs`. Set `PYTHON` to that environment’s interpreter if needed. The test uses a disposable Anki sync server on loopback and synthetic identities.
