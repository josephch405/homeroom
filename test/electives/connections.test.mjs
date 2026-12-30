import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { defineElective } from "homeroom/electives";
import { createTestD1, TEST_NOW_MS } from "homeroom/testing";
import { load, save } from "../../src/electives/store.js";
import { batch, fixture, repo } from "./fixture.mjs";

const deck = { deck: batch.deck };
const capabilities = ["anki.counts", "anki.history", "anki.add", "study.sync"];
async function ok(promise) {
  const res = await promise;
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}
const lease = ({ job_id, lease }) => ({ job_id, lease });
const counts = { cards: 2, answers_7d: 3 };
const history = { events: [0, 1, 2].map(i => ({
  card_id: String(101 + i % 2), at_ms: TEST_NOW_MS - i * 500, rating: i + 1, kind: 1, duration_ms: 700,
})), truncated: false };

async function setup(f, permissions = { history: "on" }) {
  await ok(f.ui("install", deck));
  const host = await ok(f.manage("create", { name: "Practice server" }));
  const hello = () => ok(f.post(host.token, "hello", { capabilities }));
  assert.deepEqual(await hello(), { bindings: [] });
  await ok(f.ui("bind", { host: host.id, ...permissions }));
  const [{ binding }] = (await hello()).bindings;
  const send = (op, data, token = host.token) => f.post(token, "anki/" + binding + "/" + op, data);
  return { ...host, send, hello, binding };
}

test("migration preserves existing settings and leaves an unconnected deck inactive", async () => {
  const f = fixture();
  f.env.DB = createTestD1({ through: "0012" });
  await ok(f.ui("install", deck));
  await assert.rejects(f.tool("add_cards", batch), /setup_pending/);
  const before = f.row();
  f.env.DB.migrateToLatest();
  assert.deepEqual(f.row(), before);
  assert.equal(f.env.DB.query("SELECT * FROM elective_connections").length, 0);
  const current = await f.tool("status");
  assert.deepEqual(current.jobs, []);
  assert.equal(current.mode, "setup_required");
  assert.equal(current.history, undefined);
  assert.match(await (await f.page("/electives/anki")).text(), /Choose how to connect/);
});

test("an unsent pre-upgrade batch can be canceled and never goes to a new provider", async () => {
  const f = fixture();
  f.env.DB = createTestD1({ through: "0012" });
  await ok(f.ui("install", deck));
  const job_id = crypto.randomUUID();
  const row = await load(f.env, "anki");
  row.state.jobs = [{ job_id, status: "ready_to_import", created_at: new Date(TEST_NOW_MS).toISOString(),
    count: 1, attempts: 0, cards: batch.cards }];
  await save(f.env, row, { actor: "example", via: "mcp", action: "add_cards", now: TEST_NOW_MS });
  f.env.DB.migrateToLatest();
  const html = await (await f.page("/electives/anki")).text();
  assert.match(html, /1 card · unsent/);
  assert.match(html, /Cancel batch/);
  assert.doesNotMatch(html, /Reykjavík|anki:\/\//);
  assert.equal((await f.ui("connect", { repo })).status, 409);
  await ok(f.ui("cancel", { job_id }));
  assert.doesNotMatch(f.row().state, /Reykjavík/);
  await ok(f.ui("connect", { repo }));
  const probe = await ok(f.github("poll"));
  await ok(f.github("finish", { ...lease(probe), outcome: "verified" }));
  assert.equal(await ok(f.github("poll")), null);
});

test("connections require an owner, same origin and separate revocable credentials", async () => {
  const f = fixture();
  assert.equal((await f.page("/electives/connections", {})).status, 401);
  assert.equal((await f.manage("create", { name: "Home" }, { Origin: "https://other.test" })).status, 403);
  assert.equal((await f.manage("create", { name: "Home" }, { "Cf-Access-Jwt-Assertion": "" })).status, 401);
  assert.equal((await f.manage("create", { name: "key", token: "injected" })).status, 400);
  const h = await setup(f);
  const html = await (await f.page("/electives/connections")).text();
  assert.match(html, /Practice server/);
  assert.match(html, /Connected/);
  assert.equal(html.includes(h.token), false);
  const dump = table => JSON.stringify(f.env.DB.query("SELECT * FROM " + table));
  assert.doesNotMatch(dump("elective_connections"), /study\.sync/);
  for (const table of ["elective_connections", "electives", "audit_log"]) assert.equal(dump(table).includes(h.token), false);
  assert.equal((await h.send("poll", { data: h.token })).status, 422);
  assert.equal((await h.send("poll", { data: "journal/notes" })).status, 422);
  assert.equal((await f.post("wrong", "hello", { capabilities })).status, 401);
  assert.equal((await f.page("/electives", { Authorization: "Bearer " + h.token })).status, 401);
  const other = await ok(f.manage("create", { name: "Other" }));
  assert.equal((await h.send("poll", {}, other.token)).status, 403);
  assert.deepEqual((await ok(f.post(other.token, "hello", { capabilities }))).bindings, []);
  assert.equal((await h.send("exec")).status, 403);
  assert.equal((await f.ui("connect", { repo })).status, 409);
  await assert.rejects(f.tool("add_cards", batch), /read_only/);
  assert.equal((await f.ui("disconnect")).status, 409);
  const probe = await ok(h.send("poll"));
  assert.equal(probe.read_only, true);
  const stale = await load(f.env, "anki");
  await ok(f.manage("revoke", { id: h.id }));
  assert.equal((await h.send("finish", { ...lease(probe), outcome: "verified" })).status, 401);
  await assert.rejects(save(f.env, stale, { actor: "old", via: "system", action: "finish", now: TEST_NOW_MS }), /changed/);
  assert.equal(JSON.parse(f.row().state).connection, undefined);
  assert.equal((await f.tool("status")).can_add, false);
  assert.equal(f.env.DB.query("SELECT * FROM audit_log WHERE entity_type='connection' AND action='revoke'").length, 1);
});

test("history is opt-in, validated and paginated with no note text", async () => {
  const f = fixture();
  const h = await setup(f);
  const probe = await ok(h.send("poll"));
  assert.equal(probe.history, true);
  assert.equal(await ok(h.send("poll")), null);
  const finish = report => h.send("finish", { ...lease(probe), outcome: "verified", report });
  assert.equal((await finish(counts)).status, 400);
  assert.equal((await finish({ ...counts, history, notes: ["leak"] })).status, 400);
  assert.equal((await finish({ ...counts, history: { ...history, events: [...history.events].reverse() } })).status, 400);
  await ok(finish({ ...counts, history }));
  assert.equal((await finish({ ...counts, history })).status, 409);
  const first = await f.tool("status", { limit: 2 }, false);
  assert.equal(first.mode, "read_only");
  assert.equal(first.history.events.length, 2);
  const second = await f.tool("status", { before_ms: first.history.next_before_ms });
  assert.deepEqual(second.history.events, history.events.slice(2));
  assert.equal((await f.tool("status", { card_id: "101" })).history.events.length, 2);
  assert.equal(await ok(h.send("poll")), null);
  assert.match(await (await f.page("/electives/anki")).text(), /3 individual answers/);
  assert.doesNotMatch(JSON.stringify(f.env.DB.query("SELECT * FROM audit_log")), /card_id|duration_ms|Practice/);
  await assert.rejects(f.tool("add_cards", batch), /read_only/);
  assert.equal(first.can_add, false);
  f.advance(2 * 86400000);
  assert.equal((await f.tool("status")).reports[0].stale, true);
  assert.equal((await ok(h.send("poll"))).kind, "probe");
});

test("a worker cannot expand a grant or replay it across rebinds", async () => {
  const f = fixture();
  const h = await setup(f, { counts: "on" });
  const probe = await ok(h.send("poll"));
  const ack = { ...lease(probe), outcome: "verified" };
  assert.equal((await h.send("finish", { ...ack, report: { ...counts, history } })).status, 400);
  await ok(h.send("finish", { ...ack, report: counts }));
  assert.equal((await f.tool("status")).history, undefined);
  await ok(f.ui("unbind", { binding: h.binding }));
  assert.equal((await f.tool("status")).reports.length, 0);
  await ok(f.post(h.token, "hello", { capabilities: ["anki.counts"] }));
  assert.equal((await f.ui("bind", { host: h.id, add: "on" })).status, 400);
  await ok(f.ui("bind", { host: h.id, counts: "on" }));
  assert.equal((await h.send("poll")).status, 403);
  assert.equal((await f.ui("unbind", { binding: h.binding })).status, 409);
  const current = (await h.hello()).bindings[0];
  await ok(f.ui("remove"));
  await ok(f.ui("install", deck));
  assert.equal((await f.post(h.token, "anki/" + current.binding + "/poll")).status, 403);
  assert.deepEqual(await h.hello(), { bindings: [] });
});

test("automatic delivery needs a valid first probe and revocation stops confirmation", async () => {
  const f = fixture();
  const h = await setup(f, { add: "on" });
  await assert.rejects(f.tool("add_cards", batch), /setup_pending/);
  const probe = await ok(h.send("poll"));
  assert.equal(probe.stats, false);
  await ok(h.send("finish", { ...lease(probe), outcome: "verified" }));
  assert.equal((await f.tool("status")).can_add, true);
  const queued = await f.tool("add_cards", batch);
  assert.equal(queued.status, "queued");
  assert.match(await (await f.page("/electives/anki")).text(), /Cancel batch/);
  const results = await Promise.all([h.send("poll"), h.send("poll")]);
  const jobs = (await Promise.all(results.filter(r => r.ok).map(r => r.json()))).filter(Boolean);
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].cards, batch.cards);
  assert.equal((await f.ui("cancel", { job_id: queued.job_id })).status, 409);
  await ok(f.manage("revoke", { id: h.id }));
  assert.equal((await h.send("confirm", lease(jobs[0]))).status, 401);
  assert.doesNotMatch(f.row().state, /Reykjavík/);
  assert.equal((await f.tool("status")).mode, "setup_required");
  await assert.rejects(f.tool("add_cards", batch), /setup_pending/);
});

test("two Electives share a host but see only explicitly shared projections", async () => {
  const study = defineElective({
    id: "study", title: "Study", description: "A weekly digest", settings: z.strictObject({}),
    inputs: ["anki.activity"],
    worker: { permissions: [{ key: "sync", title: "Check in" }], start: () => ({}),
      exchange: () => ({ digest: true }) },
    actions: [{ name: "summary", title: "Summary", description: "Shared totals", write: false,
      inputSchema: z.strictObject({}), run: ({ shared }) => shared("anki.activity") }],
  });
  const f = fixture([study]);
  const h = await setup(f);
  const probe = await ok(h.send("poll"));
  await ok(h.send("finish", { ...lease(probe), outcome: "verified", report: { ...counts, history } }));
  await ok(f.ui("install", {}, {}, "study"));
  const recipient = f.env.DB.query("SELECT installation FROM electives WHERE id='study'")[0].installation;
  const other = (op, data) => f.send("/ui/api/electives/study/" + op, {}, JSON.stringify(data));
  assert.equal((await other("bind", { installation: recipient, host: h.id, sync: "on" })).status, 401);
  await ok(f.ui("bind", { installation: recipient, host: h.id, sync: "on" }, {}, "study"));
  const { bindings } = await h.hello();
  assert.equal(bindings.length, 2);
  const studyLink = bindings.find(b => b.elective === "study").binding;
  assert.deepEqual(await ok(f.post(h.token, "study/" + studyLink + "/poll")), { digest: true });
  assert.equal((await f.post(h.token, "anki/" + studyLink + "/poll")).status, 403);
  const read = async () => JSON.parse((await (await f.tools(false)).hq_study_summary.handler({})).content[0].text);
  const choice = { recipient, key: "activity.study" };
  assert.equal(await read(), null);
  await ok(f.ui("share", { ...choice, allow: "yes" }));
  assert.deepEqual(await read(), { ...counts, as_of: new Date(TEST_NOW_MS).toISOString() });
  await ok(f.ui("share", { ...choice, allow: "no" }));
  assert.equal(await read(), null);
  await ok(f.ui("share", { ...choice, allow: "yes" }));
  await ok(f.ui("remove", { installation: recipient }, {}, "study"));
  await ok(f.ui("install", {}, {}, "study"));
  assert.equal(await read(), null);
});
