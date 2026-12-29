// Life areas on the Overview: plain memories under areas/, with honest freshness and only real decisions.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHqService } from "../../src/core/service.js";
import { createHqHandler } from "../../src/index.js";
import {
  createBaseTestEnv,
  createMemoryKv,
  createMockJwksFetch,
  createRsaKeyMaterial,
  createTestD1,
  signAccessJwt,
  TEST_NOW_MS,
} from "../helpers.mjs";

const AGENT = { actor: "claude", via: "mcp", isHuman: false };
const DAY = 86_400_000;
const key = await createRsaKeyMaterial("kid-areas");
const jwt = await signAccessJwt(key);

function makeApp() {
  const env = createBaseTestEnv({ DB: createTestD1(), HQ_KV: createMemoryKv(), OAUTH_KV: createMemoryKv() });
  const handler = createHqHandler({ fetchImpl: createMockJwksFetch([key.publicJwk]), now: () => TEST_NOW_MS });
  const at = (ms) => createHqService(env.DB, { now: () => new Date(ms).toISOString() });
  return {
    env,
    svc: at(TEST_NOW_MS),
    daysAgo: (n) => at(TEST_NOW_MS - n * DAY),
    overview: async () => {
      const res = await handler(new Request("https://hq.example.test/", { headers: { "Cf-Access-Jwt-Assertion": jwt } }), env);
      assert.equal(res.status, 200);
      return res.text();
    },
  };
}

/** The visible text of one area's row. */
function area(html, name) {
  const row = html.split('<article class="area">').slice(1).map((s) => s.slice(0, s.indexOf("</article>"))).find((s) => new RegExp(`<h3>(<a [^>]*>)?${name}<`).test(s));
  return row?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
const needsYou = (html) => html.match(/<div class="panel areas-ask">([\s\S]*?)<article/)?.[1] ?? "";

const headline = (html) => html.match(/<h1>([^<]*)<\/h1>(?:\s*<p>([^<]*)<\/p>)?/)?.slice(1).filter(Boolean).join(" ");

describe("Overview life areas", () => {
  it("sums the areas up in one honest sentence", async () => {
    const { svc, daysAgo, overview } = makeApp();
    const save = (s, title, status) => s.remember({ path: `areas/${title.toLowerCase()}`, title, content: "News.", tags: [status], priority: title.charCodeAt(0) }, AGENT);
    await save(daysAgo(30), "Piano", "on-track");
    assert.equal(headline(await overview()), "No recent read on anything.");
    await save(svc, "Work", "paused");
    assert.equal(headline(await overview()), "Nothing needs attention. No recent read on Piano.");
    await save(svc, "Car", "attention");
    assert.equal(headline(await overview()), "Car needs attention. No recent read on Piano.");
    await save(svc, "Piano", "attention");
    assert.equal(headline(await overview()), "Car, Piano need attention.");
  });

  it("leaves the page alone when there are none, with the operations open", async () => {
    const html = await makeApp().overview();
    assert.doesNotMatch(html, /id="hq-areas"/);
    assert.match(html, /<details class="system" open>/);
  });

  it("shows direction, outcome and evidence, in priority order, and folds the operations", async () => {
    const { svc, overview } = makeApp();
    await svc.remember({ path: "areas/garden", title: "Garden", content: "Resting until spring.\nBeds cleared.\nA private aside", tags: ["paused"], source: "Sam", expires_at: "2027-03-01", priority: 20 }, AGENT);
    await svc.remember({ path: "areas/home", content: "Kitchen <b>nearly</b> done.", tags: ["progressing"], source: "Builder", priority: 10 }, AGENT);
    await svc.remember({ path: "areas/home/boiler", content: "Serviced in May" }, AGENT);
    const html = await overview();
    assert.equal(area(html, "Garden"), "Garden Paused until Mar 1 Resting until spring. Beds cleared. Sam , Dec 18");
    assert.match(area(html, "Home"), /^Home Progressing Kitchen &lt;b&gt;nearly&lt;\/b&gt; done\. Builder , Dec 18$/);
    assert.ok(html.indexOf(">Home<") < html.indexOf(">Garden<"));
    assert.doesNotMatch(html, /Serviced in May|A private aside/);
    assert.match(html, /<details class="system">/);
  });

  it("stops presenting an old read as current", async () => {
    const { svc, daysAgo, overview } = makeApp();
    const save = (s, name, extra) => s.remember({ path: `areas/${name}`, content: "Fine.", tags: ["on-track"], source: "Sam", ...extra }, AGENT);
    await save(daysAgo(15), "default-old");
    await save(daysAgo(14), "default-ok");
    await save(daysAgo(5), "dated-old", { expires_at: "2026-12-17" });
    await save(daysAgo(60), "dated-ok", { expires_at: "2026-12-18" }); // good through that whole day
    await save(svc, "ends-today", { expires_at: "2026-12-18", tags: ["paused"] });
    await save(daysAgo(1), "ended-yesterday", { expires_at: "2026-12-17", tags: ["paused"] }); // saved on its last day
    await save(daysAgo(60), "words", { expires_at: "next summer" });
    await save(daysAgo(40), "refreshed", { expires_at: "2026-11-20" });
    await save(svc, "refreshed"); // updated without a new date
    await save(svc, "no-status", { tags: [] });
    const html = await overview();
    assert.match(area(html, "Default Old"), /^Default Old No recent read .*on track as of Dec 3$/);
    assert.match(area(html, "Default Ok"), /^Default Ok On track/);
    assert.match(area(html, "Dated Old"), /^Dated Old No recent read/);
    assert.match(area(html, "Dated Ok"), /^Dated Ok On track/);
    assert.match(area(html, "Ends Today"), /^Ends Today Paused until Dec 18/);
    assert.match(area(html, "Ended Yesterday"), /^Ended Yesterday No recent read/);
    assert.match(area(html, "Words"), /^Words No recent read/);
    assert.match(area(html, "Refreshed"), /^Refreshed On track/);
    assert.match(area(html, "No Status"), /^No Status No recent read .*Sam , Dec 18$/);
  });

  it("still finds an area behind a pile of notes about another one", async () => {
    const { svc, overview } = makeApp();
    for (let i = 0; i < 101; i++) await svc.remember({ path: `areas/home/note-${i}`, content: "Detail." }, AGENT);
    await svc.remember({ path: "areas/work", content: "Busy.", tags: ["attention"] }, AGENT);
    assert.equal(headline(await overview()), "Work needs attention.");
  });

  it("asks only for the owner's open decisions, however many tasks there are", async () => {
    const { svc, overview } = makeApp();
    const task = async (title, extra) => (await svc.upsertTask({ title, owner: "owner", ...extra }, AGENT)).task.id;
    const mine = await task("Choose the paint");
    const ids = { mine, theirs: await task("Order timber", { owner: "claude" }), done: await task("Pick tiles", { status: "done" }) };
    for (let i = 0; i < 101; i++) await task(`Chore ${i}`, { due_at: "2026-12-20" });
    for (const [name, id] of Object.entries(ids)) await svc.remember({ path: `areas/${name}`, content: "Going.", tags: ["progressing", `decision:${id}`] }, AGENT);
    const ask = needsYou(await overview());
    assert.match(ask, /Choose the paint/);
    assert.doesNotMatch(ask, /Order timber|Pick tiles|Chore/);
    await svc.upsertTask({ id: mine, status: "done" }, AGENT);
    assert.equal(needsYou(await overview()), "");
  });

  it("hides private text, including its decision, but not the status", async () => {
    const { svc, overview } = makeApp();
    const { id } = (await svc.upsertTask({ title: "Sensitive choice", owner: "owner" }, AGENT)).task;
    await svc.remember({ path: "areas/choir", content: "Quiet news.", tags: ["on-track", "private", `decision:${id}`] }, AGENT);
    const html = await overview();
    assert.match(html, /id="hq-areas" data-hide-private="1"/);
    assert.match(html, /<\/svg>On track<\/p>/);
    assert.match(needsYou(html), /Sensitive choice/);
    const outside = html.slice(html.indexOf('id="hq-areas"'), html.indexOf("</section>", html.indexOf('id="hq-areas"'))).replace(/<div class="area-private">[\s\S]*?<\/div>/g, "");
    assert.doesNotMatch(outside, /Quiet news|Sensitive choice/);
  });
});
