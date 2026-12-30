import { z } from "zod";
import { HqValidationError } from "../core/guard.js";
import { sha256Hex } from "../security.js";
import { defineElective } from "./define.js";
import { githubRoute } from "./github.js";
import { ankiView, icon } from "./anki-view.js";

const DAY = 86400000;
const LEASE = 10 * 60 * 1000;
// Some MCP clients reject Unicode property escapes in JSON Schema patterns.
// Keep this check in the Worker so discovery works across regex engines.
const deck = z.string().trim().min(1).max(80)
  .refine(s => /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&'’-]*$/u.test(s))
  .refine(s => !/^default$/i.test(s) && !/[a-zA-Z0-9_]{24,}/.test(s));
const plain = limit => z.string().trim().min(1).max(limit).refine(s =>
  !/[\x00-\x09\x0b-\x1f\x7f]|\[(?:sound:|\/?(?:latex|anki:tts|anki:play))|\{\{c\d+::|^[a-z][a-z0-9+.-]*:\/\//i.test(s)
  && s.isWellFormed() && !/[a-z0-9_+=/-]{28,}|(?:hkey|token|secret|password)\s*[:=]\s*\S{8,}/i.test(s));
const uuid = z.string().uuid();
const count = z.number().int().min(0).max(10000000);
const cardId = z.string().max(19).refine(s => /^[1-9]\d*$/.test(s));
const review = z.strictObject({
  card_id: cardId, at_ms: z.number().int().positive(), rating: z.number().int().min(1).max(4),
  kind: z.number().int().min(0).max(3), duration_ms: z.number().int().min(0).max(2147483647),
});
const counts = { cards: count, answers_7d: count };
const details = z.strictObject({ events: z.array(review).max(1000), truncated: z.boolean() });
const lease = { job_id: uuid, lease: uuid };
const finish = z.strictObject({
  ...lease, outcome: z.enum(["verified", "full_sync_required", "conflict", "deck_missing", "basic_missing",
    "verification_failed", "sync_error", "unsupported_collection"]),
  verified: count.optional(), report: z.strictObject({ ...counts, history: details.optional() }).optional(),
});

function fail(code, message, status = 400) {
  throw new HqValidationError(code, message, status);
}

const iso = now => new Date(now).toISOString();
function receipt({ job_id, count, status, reason, created_at, finished_at }) {
  return { job_id, count, status, reason, created_at, finished_at };
}
function settle(job, status, now, reason) {
  delete job.cards;
  delete job.lease;
  delete job.until;
  Object.assign(job, { status, reason, finished_at: iso(now) });
}

// Age out receipts and text on access. Only writes persist cleanup.
export function activeJobs(state, now) {
  const jobs = state.jobs ?? [];
  for (const j of jobs) {
    if (!j.cards || j.until > now) continue;
    if (now - Date.parse(j.created_at) >= 7 * DAY || j.attempts >= 3)
      settle(j, "blocked", now, j.attempts >= 3 ? "lease_expired" : "expired");
    else if (j.status === "running") j.status = "queued";
  }
  return state.jobs = jobs.filter(j => !j.finished_at || now - Date.parse(j.finished_at) < 30 * DAY);
}

// GitHub stores its queue on the installation. A host keeps its queue and
// report inside its binding, so a revoke can drop them together.
const delivery = state => state.connection?.data || state;
const provider = state => delivery(state).cloud;

function activity({ state }) {
  const r = provider(state)?.report;
  return r ? { cards: r.cards, answers_7d: r.answers_7d, as_of: r.as_of } : null;
}

async function add({ state: root, settings, now, origin }, input) {
  const state = delivery(root);
  if (input.deck !== settings.deck) fail("deck_denied", "Use the deck approved in Electives.", 403);
  if (new Set(input.cards.map(c => c.front.normalize("NFC"))).size !== input.cards.length)
    fail("duplicate_front", "Each card needs a different front.");
  if (state.cloud?.deliver === false) fail("read_only", "This connection only reports reviews.", 403);
  if (!state.cloud?.ready) fail("setup_pending", "Connect AnkiWeb in Electives and wait for the first successful check.", 409);
  const jobs = activeJobs(state, now);
  const digest = await sha256Hex(JSON.stringify(input));
  const match = jobs.find(j => j.digest === digest && !["blocked", "discarded"].includes(j.status));
  if (match) return { ...receipt(match), url: origin + "/electives/anki" };
  if (jobs.filter(j => j.cards).length >= 16) fail("full", "Finish pending batches first.", 429);
  if (jobs.length >= 100) jobs.splice(jobs.findIndex(j => !j.cards), 1);
  const job = { job_id: crypto.randomUUID(), digest, count: input.cards.length, cards: input.cards,
    status: "queued",
    attempts: 0, created_at: iso(now) };
  jobs.push(job);
  return { ...receipt(job), url: origin + "/electives/anki" };
}

function status({ settings, state, now, origin }, input) {
  if (input.deck && input.deck !== settings.deck) fail("deck_denied", "Deck is outside this installation.", 403);
  const cloud = provider(state);
  const jobs = activeJobs(delivery(state), now)
    .filter(j => !input.job_id || j.job_id === input.job_id);
  const report = activity({ state });
  const history = cloud?.report?.history;
  const events = history?.events.filter(r => (!input.card_id || r.card_id === input.card_id) &&
    (!input.before_ms || r.at_ms < input.before_ms));
  const page = events?.slice(0, input.limit || 20);
  if (input.job_id && !jobs.length) fail("unknown_job", "No matching Anki receipt.", 404);
  return {
    decks: [settings.deck], mode: !cloud ? "setup_required" : state.cloud ? "github" : cloud.deliver ? "connection" : "read_only",
    ready: !!cloud?.ready, can_add: !!cloud?.ready && cloud.deliver !== false,
    connection: state.connection ? { permissions: state.connection.permissions, ready: !!cloud.ready } : undefined,
    last_seen: cloud?.lastSeen || null, problem: cloud?.problem, url: origin + "/electives/anki",
    reports: report ? [{ deck: settings.deck, ...report, stale: now - Date.parse(report.as_of) >= 2 * DAY }] : [],
    history: history ? { events: page, truncated: history.truncated,
      next_before_ms: events.length > page.length ? page.at(-1).at_ms : null } : undefined,
    jobs: jobs.slice(-16).reverse().map(receipt),
  };
}

// Both transports verify the caller and active binding before dispatch.
export function exchange({ settings, state }, op, data, now) {
  const c = state.cloud;
  const jobs = activeJobs(state, now);
  if (["check", "poll", "missing"].includes(op)) {
    if (!z.strictObject({}).safeParse(data).success) fail("bad_request", "Expected an empty request.");
    if (op === "missing") {
      c.problem = "missing_key";
      c.ready = false;
      return { recorded: true };
    }
    const busy = c.probe?.until > now || jobs.some(j => j.status === "running");
    const job = c.deliver === false ? undefined : jobs.find(j => j.status === "queued");
    // Allow a little scheduling jitter for a host that checks in once per day.
    const interval = c.deliver === undefined ? DAY : 20 * 3600000;
    const probe = !c.ready || (c.stats && (!c.report || now - Date.parse(c.report.as_of) >= interval));
    if (op === "check") return { work: !busy && !!(probe || job) };
    if (busy || !(probe || job)) return null;
    c.lastSeen = iso(now);
    const ticket = { lease: crypto.randomUUID(), until: now + LEASE };
    if (c.ready && job) {
      Object.assign(job, ticket, { status: "running", attempts: job.attempts + 1 });
      return { kind: "add", job_id: job.job_id, lease: job.lease, deck: settings.deck, cards: job.cards };
    }
    c.probe = { ...ticket, job_id: crypto.randomUUID() };
    return { kind: "probe", job_id: c.probe.job_id, lease: ticket.lease, deck: settings.deck, stats: c.stats,
      ...(c.history ? { history: true } : {}), ...(c.deliver === false ? { read_only: true } : {}) };
  }
  const parsed = (op === "confirm" ? z.strictObject(lease) : finish).safeParse(data);
  if (!parsed.success) fail("bad_receipt", "Invalid receipt.");
  const body = parsed.data;
  const checking = c.probe?.job_id === body.job_id;
  const job = checking ? c.probe : jobs.find(j => j.job_id === body.job_id && j.status === "running");
  if (!job || job.lease !== body.lease || !(job.until > now)) fail("expired", "Lease expired.", 409);
  if (op === "confirm") {
    if (checking || !c.ready || c.deliver === false) fail("not_ready", "No permitted write.", 409);
    job.until = now + LEASE;
    return { valid: true };
  }
  const ok = body.outcome === "verified";
  if (checking) {
    if (body.verified !== undefined || !!body.report !== (ok && c.stats)) fail("bad_report", "Invalid check.");
    if (body.report) {
      if (!!body.report.history !== !!c.history) fail("bad_report", "Check history permission.");
      const rows = body.report.history?.events || [];
      if (rows.some((event, i) => event.at_ms > now + 300000 || (i && event.at_ms >= rows[i - 1].at_ms)))
        fail("bad_report", "Expected recent answers first, without duplicates.");
      c.report = { ...body.report, as_of: iso(now) };
    }
    c.ready = ok;
    c.problem = ok ? null : body.outcome;
    delete c.probe;
  } else {
    if (body.report || (ok && body.verified !== job.count)) fail("bad_count", "Invalid result.");
    settle(job, ok ? "verified" : "blocked", now, ok ? undefined : body.outcome);
  }
  c.lastSeen = iso(now);
  return { recorded: true };
}

const definition = {
  id: "anki", title: "Anki", icon,
  description: "Send cards from your assistant to one AnkiWeb deck. Sync in AnkiMobile or on desktop to study them.",
  setupPending: ({ state }) => !provider(state)?.ready,
  settings: z.strictObject({ deck }),
  setupHtml: `<label>Deck name<input name="deck" required maxlength="80" autocomplete="off" placeholder="e.g. Geography"></label>
    <div class="note">Choose an existing top-level deck other than Default. Next, connect a private GitHub workflow or a trusted host.</div>`,
  render(ctx) { return ankiView(ctx, activeJobs(delivery(ctx.state), ctx.now)); },
  outputs: [{ key: "activity", title: "Card count and seven-day answer count",
    schema: z.strictObject({ ...counts, as_of: z.string().datetime() }), read: activity }],
  worker: {
    description: "Choose what this host may do. Automatic delivery lets any assistant with write access send cards to this deck. Reviews exclude note text.",
    permissions: [
      { key: "counts", title: "Share card count and seven-day answer count" },
      { key: "history", title: "Include counts and up to 1,000 recent ratings, card IDs, times and durations" },
      { key: "add", title: "Automatically send new cards to AnkiWeb" },
    ],
    setupHtml: `<p><strong>Already sync Anki in a container?</strong> Use the Python files in Homeroom’s <code>scripts/</code> directory. With that directory on your Python path, add this after a successful sync while the collection is open.</p>
      <pre>from anki_connection import publish_reviews
publish_reviews(col, "Your deck name")</pre>
      <p class="note">Use your collection variable and exact deck name. The first run checks in. After you grant access, the next run sends a read-only report. No new AnkiWeb login needed.</p>
      <details><summary>Run a separate Anki adapter</summary>
      <p>Set <code>ANKI_DECK</code> to the exact deck name and store <code>ANKIWEB_SYNC_KEY</code> on the trusted host. The key gives that host access to the entire collection.</p>
      <pre>uv run scripts/anki_connection.py</pre>
      <p class="note">Run once per scheduled check or add --interval 300 for a server. Add --allow-add to offer automatic delivery. In a package deployment, the scripts are under node_modules/homeroom/scripts/.</p></details>`,
    available: ({ state }) => !state.cloud,
    start({ state, permissions }) {
      if (state.cloud) fail("pending", "Disconnect GitHub first.", 409);
      return { jobs: [], cloud: { stats: permissions.includes("counts") || permissions.includes("history"),
        history: permissions.includes("history"), deliver: permissions.includes("add"), ready: false } };
    },
    exchange,
  },
  removalNote: "If you set up GitHub sync, also delete the workflow and its Actions secret in GitHub.",
  actions: [
    {
      name: "status", title: "Check deck and delivery status", write: false,
      description: "Check can_add before adding. Get the permitted deck, delivery mode, receipts and optional review counts and history. No card text. Use next_before_ms as before_ms to page backward. Missing reports mean unknown.",
      inputSchema: z.strictObject({ deck: deck.optional(), job_id: uuid.optional(), card_id: cardId.optional(),
        before_ms: z.number().int().positive().optional(), limit: z.number().int().min(1).max(100).optional() }),
      run: status,
    },
    {
      name: "add_cards", title: "Add up to 12 cards at a time", write: true, external: true,
      description: "Automatically send only owner-requested plain cards to the connected deck. If can_add is false, use the status URL to finish setup. Check hq_anki_status with job_id. Only verified confirms sync. Never edits or deletes existing notes.",
      inputSchema: z.strictObject({ deck, cards: z.array(z.strictObject({ front: plain(400), back: plain(1200) })).min(1).max(12) }),
      run: add,
    },
  ],
  commands: [
    {
      name: "cancel", inputSchema: z.strictObject({ job_id: uuid }),
      run({ state, now }, { job_id }) {
        const job = activeJobs(delivery(state), now).find(j => j.job_id === job_id);
        // Unsent batches from older installations can be canceled but never
        // promoted to automatic delivery. A leased batch cannot be recalled.
        if (!job?.cards || job.status === "running") fail("closed", "This batch is no longer waiting.", 409);
        settle(job, "discarded", now);
      },
    },
    {
      name: "connect",
      inputSchema: z.strictObject({
        repo: z.string().trim().transform(s => s.replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, ""))
          .pipe(z.string().regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i)),
        stats: z.literal("on").optional(), history: z.literal("on").optional(),
      }),
      run({ state, now }, { repo, stats, history }) {
        if (state.cloud || state.connection || activeJobs(state, now).some(j => j.cards))
          fail("pending", "Cancel unsent batches or disconnect first.", 409);
        state.cloud = { connection: crypto.randomUUID(), repo, ready: false, stats: !!(stats || history), history: !!history };
      },
    },
    {
      name: "disconnect", inputSchema: z.strictObject({}),
      run({ state, now }) {
        if (!state.cloud) fail("inactive", "GitHub sync is already disconnected.", 409);
        for (const job of activeJobs(state, now)) if (job.cards) settle(job, "blocked", now, "disconnected");
        delete state.cloud;
      },
    },
  ],
};

export const anki = { ...defineElective(definition), handlePublicRoute: githubRoute("anki", exchange) };
