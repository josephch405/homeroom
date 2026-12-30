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
      - name: Sync approved cards
        if: steps.pending.outputs.work == 'true'
        env:
          ANKIWEB_SYNC_KEY: \${{ secrets.ANKIWEB_SYNC_KEY }}
        run: '"$RUNNER_TEMP/anki/bin/python" "$RUNNER_FILE"'
`;
}

const field = s => esc(s).replaceAll("\n", "<br>");
function mobile(deck, { front, back }) {
  return "anki://x-callback-url/addnote?type=Basic&deck=" + encodeURIComponent(deck) +
    "&fldFront=" + encodeURIComponent(field(front)) + "&fldBack=" + encodeURIComponent(field(back));
}

function download(deck, cards) {
  const rows = ["#separator:tab", "#html:true", "#notetype:Basic", "#deck:" + deck, "#columns:Front\tBack"];
  for (const { front, back } of cards)
    rows.push(field(front).replace(/^#/, "&#35;") + "\t" + field(back));
  return "data:text/plain;charset=utf-8," + encodeURIComponent(rows.join("\n") + "\n");
}

function batch(deck, job) {
  const manual = job.status === "ready_to_import";
  const done = (result, label) => `<form data-action="finish" ${result === "discarded" ? 'data-confirm="Discard these pending cards? A sync already in progress may still finish."' : ""}>
    <input type="hidden" name="job_id" value="${job.job_id}"><input type="hidden" name="result" value="${result}">
    <button>${label}</button></form>`;
  return `<div class="intro rule"><div class="line"><h3>${job.count} ${job.count === 1 ? "card" : "cards"}</h3>
    <span class="pill">${manual ? "For review" : esc(job.status)}</span></div>
    ${job.cards.map(c => `<div class="sample"><div class="cue"><strong>${esc(c.front)}</strong></div>
      <div class="cue muted">${esc(c.back)}</div>${manual ? `<a class="btn mobile-add" href="${esc(mobile(deck, c))}">Add in AnkiMobile</a>` : ""}</div>`).join("")}
    ${manual ? `<p class="note">Tap once per card on iPhone or iPad. Confirm after you see the cards in Anki. For desktop imports, choose to ignore existing notes.</p>` : ""}
    <div class="actions">${manual ? `<a class="btn" download="anki-cards.txt" href="${esc(download(deck, job.cards))}">Download for desktop</a>${done("owner_confirmed", job.count === 1 ? "I added this card" : "I added these cards")}` : ""}
      ${done("discarded", "Discard")}</div></div>`;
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

export function ankiView({ settings: { deck }, state, origin }, jobs) {
  const pending = jobs.filter(j => j.cards);
  const recent = jobs.filter(j => !j.cards).slice(-4).reverse();
  const mode = state.cloud ? state.cloud.ready ? "Automatic" : "Setup pending" : "Review in HQ";
  return `<div class="line"><div><div class="kicker">Deck</div><h3>${esc(deck)}</h3></div><span class="pill">${mode}</span></div>
    ${!jobs.length && !state.cloud ? `<div class="intro sample"><strong>Try it in your assistant</strong>
      <div>“Make one Anki card about the capital of Iceland for my ${esc(deck)} deck.”</div>
      <div class="note">Refresh your assistant’s tools if needed. Return here to review the card.</div><div><a href="/electives/anki">Check for cards</a></div></div>` : ""}
    ${pending.map(j => batch(deck, j)).join("")}
    ${recent.length ? `<div class="intro"><h3>Recent batches</h3>${recent.map(j =>
      `<div class="line note"><span>${esc(j.finished_at.slice(0, 10))} · ${j.count} ${j.count === 1 ? "card" : "cards"}</span>
       <span>${esc((j.reason || j.status).replaceAll("_", " "))}</span></div>`).join("")}</div>` : ""}
    ${state.cloud ? githubSetup(state.cloud, origin) : `<details class="rule"><summary>Set up automatic sync <span class="note">· Optional</span></summary>
      <p>Have cards sent to AnkiWeb while your phone is offline. Sync in AnkiMobile to get them. A private GitHub Actions workflow runs every six hours or on demand. Runs use your GitHub Actions allowance and may incur charges.</p>
      <p>The runner downloads a temporary copy of your full collection. The AnkiWeb key grants account-wide sync access. The workflow limits additions to this deck. Use a private repository whose code and contributors you trust.</p>
      ${pending.length ? "<p>Finish or discard the pending cards before connecting.</p>" : `<form data-action="connect">
        <label>Private GitHub repository running this deployment<input name="repo" placeholder="owner/repository" required maxlength="170" autocomplete="off"></label>
        <label class="scope-opt"><input type="checkbox" name="stats">Share this deck’s card count and seven-day review count with connected assistants</label>
        <div class="note">You’ll need the AnkiWeb sync key or a one-time sign-in from a computer. You can cancel before enabling sync.</div><div><button>Show GitHub setup</button></div>
      </form>`}</details>`}`;
}
