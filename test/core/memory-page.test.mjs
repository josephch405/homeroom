// The Memory page: one place for memories and rules, with undo instead of a reload.

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { clearJwksCache } from "../../src/auth.js";
import { createHqService } from "../../src/core/service.js";
import { createHqHandler } from "../../src/index.js";
import { buildHqMcpServer } from "../../src/mcp.js";
import {
  createBaseTestEnv,
  createMemoryKv,
  createMockJwksFetch,
  createRsaKeyMaterial,
  createTestD1,
  signAccessJwt,
  TEST_NOW_MS,
  TEST_USER_EMAIL,
} from "../helpers.mjs";

const ORIGIN = "https://hq.example.test";
const AGENT = { actor: "claude", via: "mcp", isHuman: false };
const HUMAN = { actor: TEST_USER_EMAIL, via: "ui", isHuman: true };

const key = await createRsaKeyMaterial("kid-memory-page");
const jwt = await signAccessJwt(key);

function makeApp() {
  const env = createBaseTestEnv({ DB: createTestD1(), HQ_KV: createMemoryKv(), OAUTH_KV: createMemoryKv() });
  const handler = createHqHandler({ fetchImpl: createMockJwksFetch([key.publicJwk]), now: () => TEST_NOW_MS });
  const headers = { "Cf-Access-Jwt-Assertion": jwt };
  return {
    env,
    svc: createHqService(env.DB, { now: () => new Date(TEST_NOW_MS).toISOString() }),
    get: (path) => handler(new Request(`${ORIGIN}${path}`, { headers }), env),
    page: async (path) => {
      const res = await handler(new Request(`${ORIGIN}${path}`, { headers }), env);
      assert.equal(res.status, 200, path);
      return res.text();
    },
    post: async (path, body) => {
      const res = await handler(
        new Request(`${ORIGIN}${path}`, {
          method: "POST",
          headers: { ...headers, Origin: ORIGIN, "Content-Type": "application/json", "X-Requested-With": "hq-ui" },
          body: JSON.stringify(body),
        }),
        env,
      );
      return { status: res.status, body: await res.json() };
    },
  };
}

/** The items listed under a heading, as { name, state, buttons }. */
function rowsUnder(html, heading) {
  const start = html.search(new RegExp(`<h2>${heading} \\(`));
  if (start < 0) return [];
  const part = html.slice(start, html.indexOf("</section>", start));
  return part
    .split('<div class="row" ')
    .slice(1)
    .map((r) => ({
      name: /data-name="([^"]*)"/.exec(r)[1],
      state: /data-state="([^"]*)"/.exec(r)[1],
      buttons: [...r.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]),
    }));
}
const names = (rows) => rows.map((r) => r.name);

async function seed(svc) {
  const rule = (slug, extra = {}) => svc.upsertRule({ slug, title: slug, body: `${slug} body`, ...extra }, HUMAN);
  await rule("pinned-rule");
  await rule("unpinned-rule", { salience: "normal", scope: "project:garden" });
  await svc.remember({ path: "events/locked-date", title: "Locked date", content: "Do not move it.", category: "event", enforcement: "hard_guardrail" }, HUMAN);
  await svc.remember({ path: "profile/tone", title: "Tone", content: "Short.", category: "preference", salience: "pinned" }, AGENT);
  await svc.remember({ path: "topics/tea", title: "Tea", content: "Oolong.", category: "fact" }, AGENT);
  await svc.upsertRule({ slug: "proposed-rule", title: "Proposed rule", body: "Ask first." }, AGENT);
}

describe("Memory page", () => {
  beforeEach(() => clearJwksCache());

  it("groups items by what agents see, with the same Archive button on all of them", async () => {
    const { svc, page } = makeApp();
    await seed(svc);
    const html = await page("/memory");
    assert.deepEqual(rowsUnder(html, "Waiting for your approval"), [{ name: "Proposed rule", state: "proposed", buttons: ["Approve", "Reject"] }]);
    assert.match(html, /Waiting for your approval \(<span data-pending>1<\/span>\)/);
    assert.deepEqual(names(rowsUnder(html, "Rules")).sort(), ["Locked date", "pinned-rule", "unpinned-rule"]);
    assert.deepEqual(names(rowsUnder(html, "Pinned")), ["Tone"]);
    assert.deepEqual(names(rowsUnder(html, "Everything else")), ["Tea"]);
    assert.deepEqual(rowsUnder(html, "Rules")[0].buttons, ["Archive"]);
    assert.deepEqual(rowsUnder(html, "Pinned")[0].buttons, ["Unpin", "Archive"]);
    assert.deepEqual(rowsUnder(html, "Everything else")[0].buttons, ["Pin", "Archive"]);

    // The Rules section is exactly what the brief sends as standing rules.
    const brief = await svc.getBrief({});
    assert.equal(brief.standing_rules.length, rowsUnder(html, "Rules").length);
  });

  it("sends old /rules links to the matching filter", async () => {
    const { svc, get, page } = makeApp();
    await seed(svc);
    const to = async (path) => {
      const res = await get(path);
      assert.equal(res.status, 302, path);
      return res.headers.get("Location");
    };
    assert.equal(await to("/rules"), "/memory?category=rule");
    assert.equal(await to("/rules?enforcement=soft_preference"), "/memory?enforcement=soft_preference");
    assert.equal(await to("/rules?scope=project"), "/memory?category=rule&scope=project");
    // Strength and type are independent: a rule can be a soft one, and it has to stay in that filter.
    await svc.upsertRule({ slug: "soft-rule", title: "soft-rule", body: "Prefer tea.", category: "rule", enforcement: "soft_preference" }, HUMAN);
    const soft = await page("/memory?enforcement=soft_preference");
    assert.deepEqual(names(rowsUnder(soft, "Rules")), ["soft-rule"]);
    assert.deepEqual(names(rowsUnder(soft, "Pinned")), ["Tone"]);
    await svc.forgetMemory({ path: "workflows/soft-rule" }, HUMAN);

    const all = await page("/memory?category=rule");
    assert.equal(rowsUnder(all, "Rules").length, 3);
    assert.deepEqual(rowsUnder(all, "Pinned"), []);
    assert.deepEqual(names(rowsUnder(await page("/memory?category=rule&scope=project"), "Rules")), ["unpinned-rule"]);
  });

  it("keeps proposals and their badge in view whatever the filter", async () => {
    const { svc, page } = makeApp();
    await seed(svc);
    for (const path of ["/memory", "/memory?category=person", "/memory?q=nothing", "/memory?show=archived"]) {
      const html = await page(path);
      assert.match(html, /data-state="proposed" data-name="Proposed rule"/, path);
      assert.match(html, /class="active">Memory<span class="st-badge">1<\/span>/, path);
    }
    assert.match(await page("/context"), /href="\/memory" class="">Memory<span class="st-badge">1<\/span>/);
    assert.match(await page("/"), /href="\/memory">Review in Memory/);
  });

  it("undoes an archive exactly, for the owner only", async () => {
    const { svc, page, post } = makeApp();
    await seed(svc);
    const before = (await svc.recallMemories({ query: "unpinned-rule" }))[0];
    const archived = await post("/ui/api/memories/forget", { id: before.id });
    assert.equal(archived.status, 200);
    assert.equal((await svc.getBrief({})).standing_rules.some((r) => r.id === before.id), false);

    const old = rowsUnder(await page("/memory?show=archived"), "Archived");
    assert.deepEqual(old, [{ name: "unpinned-rule", state: "archived", buttons: ["Restore"] }]);

    await assert.rejects(() => svc.revertAudit(archived.body.audit_id, AGENT), /via HQ dashboard/);
    assert.equal((await post("/ui/api/audit/revert", { audit_id: archived.body.audit_id })).status, 200);
    const after = (await svc.recallMemories({ query: "unpinned-rule" }))[0];
    for (const field of ["path", "content", "scope", "salience", "approval_status", "enforcement", "priority"]) assert.equal(after[field], before[field], field);
  });

  it("restores a rejected proposal as a proposal, never as a live rule", async () => {
    const { svc, page, post } = makeApp();
    await seed(svc);
    const [prop] = await svc.recallMemories({ approval_status: "proposed" });
    await post("/ui/api/rules/reject", { id: prop.id });
    assert.deepEqual(rowsUnder(await page("/memory?show=archived"), "Archived")[0], { name: "Proposed rule", state: "rejected", buttons: ["Restore"] });

    // What the Restore button sends for a rejected row.
    const res = await post("/ui/api/memories", { id: prop.id, lifecycle: "active", approval_status: "proposed" });
    assert.equal(res.status, 200);
    assert.equal((await svc.getBrief({})).standing_rules.some((r) => r.id === prop.id), false);
    assert.match(await page("/memory"), /data-state="proposed" data-name="Proposed rule"/);
  });

  it("never offers an undo that would leave a replaced rule retired", async () => {
    const { svc, page } = makeApp();
    await seed(svc);
    await svc.upsertRule({ slug: "pinned-rule", title: "Better wording", body: "New text." }, AGENT);
    const html = await page("/memory");
    assert.match(html, /data-name="Better wording"[^>]* data-replaces="pinned-rule"/);
    assert.match(html, /replaces pinned-rule/);
    // The row it replaces can be found by that name, so approving folds it away too.
    assert.match(html, /data-state="active" data-name="pinned-rule" data-key="pinned-rule"/);
  });

  it("does not offer the dashboard-only filters to agents", () => {
    const { env } = makeApp();
    const tool = buildHqMcpServer(env, { actor: "claude" }, ORIGIN)._registeredTools.hq_recall;
    const parsed = tool.inputSchema.parse({ query: "x", governed: false, inactive: true });
    assert.deepEqual(parsed, { query: "x" });
  });

  it("escapes item text in the page", async () => {
    const { svc, page } = makeApp();
    await svc.remember({ path: "topics/x", title: `"><img src=x onerror=alert(1)>`, content: "<script>alert(1)</script>", category: "fact" }, AGENT);
    const html = await page("/memory");
    assert.doesNotMatch(html, /<img src=x|<script>alert\(1\)/);
  });
});
