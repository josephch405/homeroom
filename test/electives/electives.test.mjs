import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { defineElective } from "homeroom/electives";
import { createBaseTestEnv, createTestD1, requestServer, setPortals } from "homeroom/testing";
import { batch, fixture, origin, repo } from "./fixture.mjs";

const options = { deck: batch.deck };
const response = async r => {
  assert.equal(r.status, 200);
  return r.json();
};

test("owner install, tool discovery, cleanup, stale clients and reinstallation", async () => {
  const f = fixture();
  assert.equal((await f.page("/electives", {})).status, 401);
  assert.equal((await f.page("/electives/anki", {})).status, 401);
  assert.match(await (await f.page("/audit")).text(), /href="\/electives"/);
  assert.match(await (await f.page("/electives")).text(), /Install Anki/);
  assert.equal((await f.ui("install", options, { Origin: "https://foreign.test" })).status, 403);
  assert.equal((await f.ui("install", options, { "X-Requested-With": "" })).status, 403);
  assert.equal((await f.ui("install", options, { "Cf-Access-Jwt-Assertion": "" })).status, 401);
  assert.equal((await f.ui("install", { ...options, password: "no" })).status, 400);
  assert.equal((await f.ui("install", { deck: "Parent::Child" })).status, 400);
  assert.equal((await f.tools()).hq_anki_status, undefined);
  await response(await f.ui("install", options));
  assert.equal((await f.ui("install", options)).status, 409);
  const stale = await f.tools();
  assert.ok(stale.hq_anki_status && stale.hq_anki_add_cards);
  assert.equal(stale.hq_anki_status.annotations.readOnlyHint, true);
  const installation = f.row().installation;
  await f.tool("add_cards", batch);
  await response(await f.ui("remove"));
  assert.equal(f.row(), undefined);
  assert.equal((await f.tools()).hq_anki_add_cards, undefined);
  await response(await f.ui("install", options));
  assert.equal((await f.ui("remove", { installation })).status, 409);
  assert.equal((await stale.hq_anki_add_cards.handler(batch)).isError, true);
  assert.equal((await f.tool("status")).jobs.length, 0);
  const audit = f.env.DB.query("SELECT * FROM audit_log");
  assert.deepEqual(audit.map(a => a.action), ["install", "add_cards", "remove", "install"]);
  assert.doesNotMatch(JSON.stringify(audit), /Reykjavík|Practice/);
});

test("Anki publishes portable deck schemas and enforces Unicode names at runtime", async () => {
  const f = fixture();
  const deck = "練習 2";
  await response(await f.ui("install", { deck }));
  const tools = await f.tools();
  for (const tool of [tools.hq_anki_status, tools.hq_anki_add_cards]) {
    const schema = z.toJSONSchema(tool.inputSchema, { io: "input" });
    assert.equal(schema.properties.deck.pattern, undefined);
    assert.equal(schema.properties.deck.maxLength, 80);
  }
  assert.deepEqual((await f.tool("status", { deck })).decks, [deck]);
  assert.equal((await f.tool("add_cards", { ...batch, deck })).status, "ready_to_import");
  for (const invalid of ["*bad", "A::B", "Default"]) {
    await assert.rejects(f.tool("status", { deck: invalid }), /invalid_input/);
    await assert.rejects(f.tool("add_cards", { ...batch, deck: invalid }), /invalid_input/);
  }
});

test("second Elective can run inside the Worker with no Anki or workflow dependency", async () => {
  const echo = { id: "sample", title: "Practice", description: "Example", settings: z.strictObject({}),
    actions: [{ name: "show", title: "Display", write: false, description: "Read a value",
      inputSchema: z.strictObject({}), run: () => ({ answer: 42 }) }] };
  assert.throws(() => defineElective({ ...echo, actions: [...echo.actions, ...echo.actions] }), /duplicate/);
  assert.throws(() => defineElective({ ...echo, id: "../invalid" }), /Invalid/);
  assert.throws(() => defineElective({ ...echo, actions: [{ ...echo.actions[0], write: undefined }] }), /Invalid/);
  const f = fixture([defineElective(echo)]);
  await response(await f.ui("install", {}, {}, "sample"));
  const tools = await f.tools(false);
  assert.equal(tools.hq_anki_status, undefined);
  assert.deepEqual(JSON.parse((await tools.hq_sample_show.handler({})).content[0].text), { answer: 42 });
  const isolated = await requestServer(createBaseTestEnv({ DB: createTestD1({ through: "0011" }) }));
  assert.equal(isolated._registeredTools.hq_sample_show, undefined);
  assert.ok(isolated._registeredTools.hq_brief);
  setPortals([]);
});

test("manual cards respect write policy, content guards, one deck and idempotency", async () => {
  const f = fixture();
  await response(await f.ui("install", options));
  await assert.rejects(f.tool("add_cards", batch, false), /Insufficient scope/);
  await assert.rejects(f.tool("add_cards", { ...batch, deck: "Geography" }), /deck_denied/);
  for (const front of ["journal/entry", "x".repeat(401), "Bearer " + "x".repeat(36),
    "[sound:demo]", "https://example.test/a.jpg", "\x00"]) {
    await assert.rejects(f.tool("add_cards", { ...options, cards: [{ front, back: "b" }] }), /invalid_input|forbidden_private_data/);
  }
  await assert.rejects(f.tool("add_cards", { ...batch, command: "unexpected" }), /invalid_input/);
  await assert.rejects(f.tool("add_cards", { ...options, cards: [...batch.cards, ...batch.cards] }), /duplicate_front/);
  const j = await f.tool("add_cards", batch);
  assert.equal(j.status, "ready_to_import");
  assert.deepEqual(await f.tool("add_cards", batch), j);
  assert.equal(j.url, origin + "/electives/anki");
  assert.equal((await f.ui("connect", { repo })).status, 409);
  assert.equal((await f.ui("finish", { job_id: j.job_id, result: "verified" })).status, 400);
  await response(await f.ui("finish", { job_id: j.job_id, result: "owner_confirmed" }));
  const status = await f.tool("status", {}, false);
  assert.equal(status.jobs[0].status, "owner_confirmed");
  assert.doesNotMatch(f.row().state + JSON.stringify(status), /Reykjavík/);
});

test("AnkiMobile and desktop export preserve text without creating extra fields or HTML", async () => {
  const f = fixture();
  await response(await f.ui("install", options));
  const text = { front: "#question & 日本語", back: "<b>word</b>\n' &deck=Other" };
  await f.tool("add_cards", { ...options, cards: [text] });
  const html = await (await f.page("/electives/anki")).text();
  assert.doesNotMatch(html, /<b>word/);
  const url = new URL(html.match(/href="(anki:[^"]+)"/)[1].replaceAll("&amp;", "&"));
  assert.equal(url.searchParams.get("deck"), "Practice");
  assert.equal(url.searchParams.get("fldFront"), "#question &amp; 日本語");
  assert.equal(url.searchParams.get("fldBack"), "&lt;b&gt;word&lt;/b&gt;<br>&#39; &amp;deck=Other");
  assert.deepEqual(url.searchParams.getAll("deck"), ["Practice"]);
  const file = decodeURIComponent(html.match(/data:text\/plain;charset=utf-8,([^"]+)/)[1]);
  assert.match(file, /#deck:Practice\n#columns:Front\tBack\n&#35;question &amp; 日本語\t/);
  assert.equal(file.trim().split("\n").length, 6);
});

test("workflow identity and exact operation are checked before data leaves the dashboard", async () => {
  const f = fixture();
  await response(await f.ui("install", options));
  assert.equal((await f.ui("connect", { repo: "not/a/repo" })).status, 400);
  await response(await f.ui("connect", { repo: "https://github.com/" + repo }));
  await assert.rejects(f.tool("add_cards", batch), /setup_pending/);
  assert.equal((await f.send(f.path("check"), {}, "{}")).status, 401);
  const html = await (await f.page("/electives/anki")).text();
  assert.match(html, /ANKIWEB_SYNC_KEY/);
  assert.match(html, /settings\/secrets\/actions\/new/);
  for (const invalid of [{ event_name: "pull_request" }, { ref: "refs/heads/other" }, { runner_environment: "self-hosted" },
    { workflow_sha: "b".repeat(40) }, { workflow_ref: "other/file" }, { repository_visibility: "public" },
    { repository: "other/deployment", workflow_ref: "other/deployment/.github/workflows/anki.yml@refs/heads/main" }])
    assert.equal((await f.github("check", {}, invalid)).status, 403);
  for (const invalid of [{ aud: "other" }, { iss: "https://invalid.test" }, { exp: 100 }])
    assert.equal((await f.github("check", {}, invalid)).status, 401);
  assert.deepEqual(await response(await f.github("check")), { work: true });
  assert.equal((await f.github("poll", {}, { repository_id: "999" })).status, 403);
  await response(await f.github("missing"));
  assert.equal((await f.tool("status")).problem, "missing_key");
  const old = f.path("poll");
  await response(await f.ui("disconnect"));
  await response(await f.ui("connect", { repo }));
  assert.equal((await f.signed(old, "{}")).status, 403);
});

async function cloud(f, stats) {
  await response(await f.ui("install", options));
  await response(await f.ui("connect", { repo, ...(stats ? { stats: "on" } : {}) }));
  const probe = await response(await f.github("poll"));
  assert.equal(probe.kind, "probe");
  assert.equal(probe.stats, stats);
  const ack = { job_id: probe.job_id, lease: probe.lease, outcome: "verified" };
  const report = { cards: 4, answers_7d: 2 };
  assert.equal((await f.github("finish", stats ? ack : { ...ack, report })).status, 400);
  await response(await f.github("finish", stats ? { ...ack, report } : ack));
  assert.deepEqual(await response(await f.github("check")), { work: false });
  assert.equal((await f.tool("status")).reports.length, stats ? 1 : 0);
}

test("a probe gates cloud writes, counts are opt-in and deliveries are verified exactly once", async () => {
  const f = fixture();
  await cloud(f, true);
  const j = await f.tool("add_cards", batch);
  assert.equal(j.status, "queued");
  const job = await response(await f.github("poll"));
  assert.deepEqual(job.cards, batch.cards);
  const claim = { job_id: j.job_id, lease: job.lease };
  assert.equal(await response(await f.github("poll")), null);
  assert.deepEqual(await response(await f.github("confirm", claim)), { valid: true });
  const ack = { ...claim, outcome: "verified", verified: 1 };
  assert.equal((await f.github("finish", { ...ack, verified: 0 })).status, 400);
  await response(await f.github("finish", ack));
  assert.equal((await f.github("finish", ack)).status, 409);
  assert.equal((await f.tool("add_cards", batch)).status, "verified");
  assert.doesNotMatch(f.row().state + JSON.stringify(f.env.DB.query("SELECT * FROM audit_log")), /Reykjavík/);
});

test("only one runner gets the batch and a stale or revoked lease cannot authorize a sync", async () => {
  const f = fixture();
  await cloud(f, false);
  await f.tool("add_cards", batch);
  const replies = await Promise.all([f.github("poll"), f.github("poll")]);
  const jobs = (await Promise.all(replies.filter(r => r.ok).map(r => r.json()))).filter(Boolean);
  assert.equal(jobs.length, 1);
  const { job_id, lease } = jobs[0];
  f.advance(601000);
  const next = await response(await f.github("poll"));
  assert.notEqual(lease, next.lease);
  assert.equal((await f.github("confirm", { job_id, lease })).status, 409);
  await response(await f.ui("remove"));
  assert.equal((await f.signed("/oauth/electives/anki/" + crypto.randomUUID() + "/poll", "{}")).status, 403);
});

test("pending text is retired on the next write after a week", async () => {
  const f = fixture();
  await response(await f.ui("install", options));
  await f.tool("add_cards", batch);
  f.advance(8 * 86400000);
  const result = await f.tool("status");
  assert.equal(result.jobs[0].reason, "expired");
  await f.tool("add_cards", { ...options, cards: [{ front: "Other", back: "Different" }] });
  assert.doesNotMatch(f.row().state, /Reykjavík/);
});
