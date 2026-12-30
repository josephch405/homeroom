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
const lease = { job_id: uuid, lease: uuid };
const finish = z.strictObject({
  ...lease, outcome: z.enum(["verified", "full_sync_required", "conflict", "deck_missing", "basic_missing",
    "verification_failed", "sync_error", "unsupported_collection"]),
  verified: count.optional(), report: z.strictObject({ cards: count, answers_7d: count }).optional(),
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

async function add({ state, settings, now, origin }, input) {
  if (input.deck !== settings.deck) fail("deck_denied", "Use the deck approved in Electives.", 403);
  if (new Set(input.cards.map(c => c.front.normalize("NFC"))).size !== input.cards.length)
    fail("duplicate_front", "Each card needs a different front.");
  const jobs = activeJobs(state, now);
  const digest = await sha256Hex(JSON.stringify(input));
  const match = jobs.find(j => j.digest === digest && !["blocked", "discarded"].includes(j.status));
  if (match) return { ...receipt(match), url: origin + "/electives/anki" };
  if (state.cloud && !state.cloud.ready) fail("setup_pending", "Finish or cancel cloud setup in Electives first.", 409);
  if (jobs.filter(j => j.cards).length >= 16) fail("full", "Finish pending batches first.", 429);
  if (jobs.length >= 100) jobs.splice(jobs.findIndex(j => !j.cards), 1);
  const job = { job_id: crypto.randomUUID(), digest, count: input.cards.length, cards: input.cards,
    status: state.cloud ? "queued" : "ready_to_import", attempts: 0, created_at: iso(now) };
  jobs.push(job);
  return { ...receipt(job), url: origin + "/electives/anki" };
}

function status({ settings, state, now, origin }, input) {
  if (input.deck && input.deck !== settings.deck) fail("deck_denied", "Deck is outside this installation.", 403);
  const cloud = state.cloud;
  const jobs = activeJobs(state, now).filter(j => !input.job_id || j.job_id === input.job_id);
  if (input.job_id && !jobs.length) fail("unknown_job", "No matching Anki receipt.", 404);
  return {
    decks: [settings.deck], mode: cloud ? "github" : "manual", ready: !cloud || !!cloud.ready,
    last_seen: cloud?.lastSeen || null, problem: cloud?.problem, url: origin + "/electives/anki",
    reports: cloud?.report ? [{ deck: settings.deck, ...cloud.report }] : [],
    jobs: jobs.slice(-16).reverse().map(receipt),
  };
}

// Callback operations run only after repository, workflow and body verification.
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
    const job = jobs.find(j => j.status === "queued");
    const probe = !c.ready || (c.stats && (!c.report || now - Date.parse(c.report.as_of) >= DAY));
    if (op === "check") return { work: !busy && !!(probe || job) };
    if (busy || !(probe || job)) return null;
    c.lastSeen = iso(now);
    const ticket = { lease: crypto.randomUUID(), until: now + LEASE };
    if (c.ready && job) {
      Object.assign(job, ticket, { status: "running", attempts: job.attempts + 1 });
      return { kind: "add", job_id: job.job_id, lease: job.lease, deck: settings.deck, cards: job.cards };
    }
    c.probe = { ...ticket, job_id: crypto.randomUUID() };
    return { kind: "probe", job_id: c.probe.job_id, lease: ticket.lease, deck: settings.deck, stats: c.stats };
  }
  const parsed = (op === "confirm" ? z.strictObject(lease) : finish).safeParse(data);
  if (!parsed.success) fail("bad_receipt", "Invalid receipt.");
  const body = parsed.data;
  const checking = c.probe?.job_id === body.job_id;
  const job = checking ? c.probe : jobs.find(j => j.job_id === body.job_id && j.status === "running");
  if (!job || job.lease !== body.lease || !(job.until > now)) fail("expired", "Lease expired.", 409);
  if (op === "confirm") {
    if (checking || !c.ready) fail("not_ready", "No permitted write.", 409);
    job.until = now + LEASE;
    return { valid: true };
  }
  const ok = body.outcome === "verified";
  if (checking) {
    if (body.verified !== undefined || !!body.report !== (ok && c.stats)) fail("bad_report", "Invalid check.");
    if (body.report) c.report = { ...body.report, as_of: iso(now) };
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
  description: "Prepare flashcards for one deck. Review them here or connect AnkiWeb for automatic delivery.",
  settings: z.strictObject({ deck }),
  setupHtml: `<label>Deck name<input name="deck" required maxlength="80" autocomplete="off" placeholder="e.g. Geography"></label>
    <div class="note">Choose an existing top-level deck other than Default. Cards use Basic with Front and Back. No login needed for manual review.</div>`,
  render(ctx) { return ankiView(ctx, activeJobs(ctx.state, ctx.now)); },
  removalNote: "If you set up GitHub sync, also delete the workflow and its Actions secret in GitHub.",
  actions: [
    {
      name: "status", title: "Check deck and delivery status", write: false,
      description: "Get the permitted deck, delivery mode, recent receipts and optional dated review counts. No card text. Missing counts mean unknown.",
      inputSchema: z.strictObject({ deck: deck.optional(), job_id: uuid.optional() }),
      run: status,
    },
    {
      name: "add_cards", title: "Add up to 12 cards at a time", write: true, external: true,
      description: "Only add cards the owner requested. Use the approved deck and plain text. For ready_to_import, share the returned URL for owner review. For queued, check hq_anki_status with job_id. Only verified confirms sync. Never edits or deletes existing notes.",
      inputSchema: z.strictObject({ deck, cards: z.array(z.strictObject({ front: plain(400), back: plain(1200) })).min(1).max(12) }),
      run: add,
    },
  ],
  commands: [
    {
      name: "finish", inputSchema: z.strictObject({ job_id: uuid, result: z.enum(["owner_confirmed", "discarded"]) }),
      run({ state, now }, { job_id, result }) {
        const job = activeJobs(state, now).find(j => j.job_id === job_id && j.cards);
        if (!job || (result === "owner_confirmed" && job.status !== "ready_to_import"))
          fail("closed", "Refresh to see the latest status.", 409);
        settle(job, result, now);
      },
    },
    {
      name: "connect",
      inputSchema: z.strictObject({
        repo: z.string().trim().transform(s => s.replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, ""))
          .pipe(z.string().regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i)),
        stats: z.literal("on").optional(),
      }),
      run({ state, now }, { repo, stats }) {
        if (state.cloud || activeJobs(state, now).some(j => j.cards))
          fail("pending", "Finish existing batches or disconnect first.", 409);
        state.cloud = { connection: crypto.randomUUID(), repo, ready: false, stats: !!stats };
      },
    },
    {
      name: "disconnect", inputSchema: z.strictObject({}),
      run({ state, now }) {
        for (const job of activeJobs(state, now)) if (job.cards) settle(job, "blocked", now, "disconnected");
        delete state.cloud;
      },
    },
  ],
};

export const anki = { ...defineElective(definition), handlePublicRoute: githubRoute("anki", exchange) };
