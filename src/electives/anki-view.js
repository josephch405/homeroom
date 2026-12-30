import { escapeHtml as esc } from "../security.js";

export const icon = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
  <rect x="4" y="4" width="16" height="19" rx="3" transform="rotate(-12 12 14)" opacity=".55"/>
  <rect x="8" y="5" width="16" height="19" rx="3" fill="var(--surface-2)"/>
  <path d="m16 9 1.6 3.5 3.8.5-2.8 2.6.7 3.8-3.3-1.9-3.3 1.9.7-3.8-2.8-2.6 3.8-.5z" fill="currentColor" stroke="none"/></svg>`;

// Generated only for an owner who opts in. No workflow or schedule in a fresh clone.
export function workflow(endpoint) {
  return `name: Anki
on:
  workflow_dispatch:
  push:
    branches: [main]
    paths: [.github/workflows/anki.yml]
  schedule:
    - cron: '17 */6 * * *'
permissions:
  contents: read
  id-token: write
concurrency:
  group: homeroom-anki
  cancel-in-progress: false
jobs:
  sync:
    if: github.event.repository.private && github.ref == 'refs/heads/main'
    runs-on: ubuntu-24.04
    timeout-minutes: 8
    env:
      ELECTIVE_URL: '${endpoint}'
    steps:
      - name: Read the exact deployment revision
        env:
          GH_TOKEN: \${{ github.token }}
        run: |
          set -o pipefail
          gh api "repos/$GITHUB_REPOSITORY/tarball/$GITHUB_SHA" | tar -xz --strip-components=1
      - name: Check for work
        id: pending
        run: |
          runner=scripts/anki_sync.py
          if [ ! -f "$runner" ]; then
            npm ci --ignore-scripts --omit=dev --no-audit --no-fund
            runner=node_modules/homeroom/scripts/anki_sync.py
          fi
          echo "RUNNER_FILE=$runner" >> "$GITHUB_ENV"
          python3 "$runner" --check
      - name: Install Anki
        if: steps.pending.outputs.work == 'true'
        run: |
          python3 -m venv "$RUNNER_TEMP/anki"
          "$RUNNER_TEMP/anki/bin/python" -m pip install --only-binary=:all: anki==26.11 genanki==0.13.1
      - name: Sync requested cards
        if: steps.pending.outputs.work == 'true'
        env:
          ANKIWEB_SYNC_KEY: \${{ secrets.ANKIWEB_SYNC_KEY }}
        run: '"$RUNNER_TEMP/anki/bin/python" "$RUNNER_FILE"'
`;
}

function batch(job) {
  const label = job.status === "queued" || job.status === "running" ? job.status : "unsent";
  return `<div class="line rule"><span>${job.count} ${job.count === 1 ? "card" : "cards"} · ${label}</span>
    ${job.status !== "running" ? `<form data-action="cancel" data-confirm="Cancel this batch and discard its pending cards?">
      <input type="hidden" name="job_id" value="${esc(job.job_id)}"><button>Cancel batch</button></form>` : ""}
  </div>`;
}

function report(c, now) {
  const r = c?.report;
  if (!r) return "";
  const total = r.history?.events.length;
  return `<div class="intro sample"><div>${r.cards} ${r.cards === 1 ? "card" : "cards"} · ${r.answers_7d} ${r.answers_7d === 1 ? "answer" : "answers"} in the past 7 days</div>
    <div class="note">${now - Date.parse(r.as_of) >= 2 * 86400000 ? "Out of date · " : ""}Report received ${esc(r.as_of.slice(0, 16).replace("T", " "))} UTC</div>
    ${r.history ? `<div class="note">${r.history.truncated ? "Latest " : ""}${total} individual ${total === 1 ? "answer" : "answers"} available to assistants</div>` : ""}</div>`;
}

function githubSetup(c, origin) {
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) return "<p>Open your HTTPS dashboard to set up automatic sync.</p>";
  const yaml = workflow(origin + "/oauth/electives/anki/" + c.connection);
  const repo = "https://github.com/" + c.repo;
  const editor = repo + "/new/main?filename=.github%2Fworkflows%2Fanki.yml&value=" + encodeURIComponent(yaml);
  const action = repo + "/actions/workflows/anki.yml";
  const link = (url, label) => `<a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${label}</a>`;
  const issue = {
    missing_key: "Add the AnkiWeb sync key in GitHub, then rerun the workflow.",
    deck_missing: "Check the deck name and sync your device to AnkiWeb.",
    basic_missing: "Anki needs the Basic note type with Front and Back.",
    unsupported_collection: "Check that your AnkiWeb collection has synced cards.",
    sync_error: "Check your AnkiWeb login and rerun the workflow.",
  }[c.problem];
  return `<div class="intro rule">
    <div class="line"><h3>${c.ready ? "AnkiWeb connected" : "Connect AnkiWeb"}</h3>
      <a href="/electives/anki">Refresh status</a></div>
    <p class="note">${esc(c.repo)} · Every six hours${c.lastSeen ? " · Last check " + esc(c.lastSeen) : ""}</p>
    ${issue ? `<p class="banner">${issue}</p>` : ""}
    ${c.ready ? `<div>${link(action, "Run now on GitHub")}</div>` : `
    <ol>
      <li>Save your sync key in your private repository. ${link(repo + "/settings/secrets/actions/new", "Add an Actions secret")} named <code>ANKIWEB_SYNC_KEY</code> using only the key. Keep passwords out of HQ.
        <details><summary>Need a key?</summary>With uv and the GitHub CLI signed in, run this once from your checkout. It asks for your AnkiWeb login locally and saves only the key to GitHub.
        <pre>uv run scripts/anki_sync.py --connect ${esc(c.repo)}</pre>
        If you installed the package, use <code>node_modules/homeroom/scripts/anki_sync.py</code>.</details></li>
      <li>${link(editor, "Create the workflow")} in the same private repository. Review the file and commit it to <code>main</code>. The first run checks your deck without adding cards.
        <details><summary>View workflow or copy it manually</summary><p>Save as <code>.github/workflows/anki.yml</code>.</p><pre>${esc(yaml)}</pre></details></li>
      <li>${link(action, "Check the first run")}, then refresh this page. Tools can send cards only after the check passes.</li>
    </ol>`}
    <p class="note">When disconnecting, also ${link(action, "disable the workflow")} and ${link(repo + "/settings/secrets/actions", "remove the secret")} on GitHub.</p>
    <form data-action="disconnect" data-confirm="Stop automatic delivery and clear waiting jobs? An upload already in progress may finish.">
      <div><button>${c.ready ? "Disconnect sync" : "Cancel setup"}</button></div>
    </form></div>`;
}

export function ankiView({ settings: { deck }, state, origin, now, defaultRepo = "" }, jobs) {
  const pending = jobs.filter(j => j.cards);
  const recent = jobs.filter(j => !j.cards).slice(-4).reverse();
  const c = state.cloud || state.connection?.data.cloud;
  const mode = !c ? "Connect AnkiWeb" : !c.ready ? "Waiting for sync" : c.deliver === false ? "Read only" : "Automatic";
  return `<div class="line"><div><div class="kicker">Deck</div><h3>${esc(deck)}</h3></div><span class="pill">${mode}</span></div>
    ${!c ? `<div class="intro"><h3>Choose how to connect</h3>
      <p class="note">Cards go to AnkiWeb automatically after setup. Any assistant with write access can send plain Basic cards to this deck. No edits or deletions.</p></div>
      <details class="rule"><summary>Use GitHub Actions · Cloud sync</summary>
        <p>A private workflow checks for cards every six hours or on demand. Runs use your Actions allowance and may incur charges.</p>
        <p class="note">The runner downloads a temporary copy of your collection. Its AnkiWeb key has account-wide access. Use a private repository you trust.</p>
        <form data-action="connect">
          <label>Private GitHub repository running this deployment<input name="repo" placeholder="owner/repository" value="${esc(defaultRepo)}" required maxlength="170" autocomplete="off"></label>
          <label class="scope-opt"><input type="checkbox" name="stats">Share card count and seven-day answer count with assistants</label>
          <label class="scope-opt"><input type="checkbox" name="history">Share counts and up to 1,000 recent ratings, card IDs, times and durations. No note text.</label>
          <div class="note">You’ll need an AnkiWeb sync key or a one-time sign-in from a computer. You can cancel before enabling sync.</div>
          <div><button class="primary">Show GitHub setup</button></div>
        </form></details>` : ""}
    ${state.connection ? `<div class="line"><div class="note">${c.problem ? "Check the host · " + esc(c.problem.replaceAll("_", " ")) :
      !c.ready ? "Run the host again to check this deck." : c.deliver ? "Cards go to AnkiWeb on the next host run." : "This host only reports reviews."}</div>
      <a href="/electives/anki">Refresh</a></div>` : ""}
    ${c?.ready && c.deliver !== false ? `<div class="intro sample"><strong>Ask your assistant</strong>
      <div>“Add a card about Iceland’s capital to my ${esc(deck)} deck.”</div>
      <div class="note">Once delivery is verified, sync your Anki app.</div></div>` : ""}
    ${report(c, now)}
    ${pending.map(batch).join("")}
    ${recent.length ? `<div class="intro"><h3>Recent batches</h3>${recent.map(j =>
      `<div class="line note"><span>${esc(j.finished_at.slice(0, 10))} · ${j.count} ${j.count === 1 ? "card" : "cards"}</span>
       <span>${esc((j.reason || j.status).replaceAll("_", " "))}</span></div>`).join("")}</div>` : ""}
    ${state.cloud ? githubSetup(state.cloud, origin) : ""}`;
}
