// Core suite: HQ as it ships in the template. No portals, no instance config beyond what each test sets.
// Everything here uses synthetic names (hq.example.test, "Sam", journal/) and must stay generic.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { getArtifactData, listArtifacts, publishArtifact } from "../../src/artifacts.js";
import { clearJwksCache } from "../../src/auth.js";
import { DEFAULT_HQ_CONFIG, resolveHqConfig } from "../../src/config.js";
import { buildGuardPolicy, guardPolicyFromConfig, OPEN_GUARD_POLICY } from "../../src/core/guard.js";
import { buildMetaLoopDiagram } from "../../src/core/loops.js";
import { createHqService } from "../../src/core/service.js";
import { createHqHandler } from "../../src/index.js";
import { buildHqMcpServer } from "../../src/mcp.js";
import { defaultPinnedShortcuts, enabledPortals } from "../../src/portals/registry.js";
import { cleanFileKey } from "../../src/tickets.js";
import { pickIconMeta } from "../../src/ui/pins.js";
import { siteFromConfig } from "../../src/ui/site.js";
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
const key = await createRsaKeyMaterial("kid-core");
const HUMAN = { actor: TEST_USER_EMAIL, via: "ui", isHuman: true };
const AGENT = { actor: "claude", via: "mcp", isHuman: false };

function makeApp(vars = {}) {
  const db = createTestD1();
  const handler = createHqHandler({ fetchImpl: createMockJwksFetch([key.publicJwk]), now: () => TEST_NOW_MS });
  const env = createBaseTestEnv({ DB: db, HQ_KV: createMemoryKv(), OAUTH_KV: createMemoryKv(), ...vars });
  const config = resolveHqConfig(env);
  const svc = createHqService(db, {
    now: () => new Date(TEST_NOW_MS).toISOString(),
    config,
    defaultPins: defaultPinnedShortcuts(env, config),
  });
  return { db, env, handler, svc, config };
}

async function asOwner(handler, env, pathname, init = {}) {
  const jwt = await signAccessJwt(key);
  const headers = { "Cf-Access-Jwt-Assertion": jwt, ...(init.headers ?? {}) };
  return handler(new Request(`${ORIGIN}${pathname}`, { ...init, headers }), env);
}

function uiPost(handler, env, pathname, body) {
  return asOwner(handler, env, pathname, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Requested-With": "hq-ui", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function toolNames(server) {
  return Object.keys(server._registeredTools ?? {});
}

describe("HQ template core (no portals, config-driven)", () => {
  beforeEach(() => {
    clearJwksCache();
  });

  it("resolves an unconfigured deployment to neutral defaults", () => {
    const cfg = resolveHqConfig({});
    assert.equal(cfg.title, "HQ");
    assert.equal(cfg.ownerName, "the owner");
    assert.equal(cfg.ownerShort, "Owner");
    assert.equal(cfg.ownerHandle, "owner");
    assert.equal(cfg.mcpServerName, "hq");
    assert.deepEqual(cfg.forbiddenPathPrefixes, []);
    assert.deepEqual(cfg.forbiddenKeyTerms, []);
    assert.equal(cfg.pinnedShortcuts, null);
    assert.deepEqual(cfg.overworldRealms, {});
    assert.deepEqual(cfg.overworldLinks, []);
    assert.ok(cfg.envHosts.includes("laptop") && cfg.envHosts.includes("cloud"));
    assert.equal(resolveHqConfig(undefined), DEFAULT_HQ_CONFIG);
    assert.equal(guardPolicyFromConfig(cfg), OPEN_GUARD_POLICY);

    const site = siteFromConfig(cfg);
    assert.equal(site.title, "HQ");
    assert.equal(site.privateNotice, "Never stores raw secrets");
  });

  it("parses instance config from plain strings and JSON vars, ignoring junk", () => {
    const env = {
      HQ_TITLE: "  Sam's HQ ",
      OWNER_NAME: "Sam",
      OWNER_HANDLE: "Sam",
      MCP_SERVER_NAME: "sam-hq",
      FORBIDDEN_PATH_PREFIXES: "journal, Medical/ , ../etc, ",
      FORBIDDEN_KEY_TERMS: ["diary", 42, "bad term!"],
      ENV_HOSTS: "desk,nas,cloud",
      PINNED_SHORTCUTS: '[{"kind":"project","slug":"garden","label":"Garden"},{"slug":"Reports","icon":"Chart"},{"slug":"../x"},7]',
      ICON_ALIASES: { garden: "castle", "Bad Key": "x" },
      ARTIFACT_LABELS: { reports: "Reports" },
      OVERWORLD_REALMS: '{"garden":"heartland"}',
      OVERWORLD_LINKS: [{ a: "garden", b: "taxes", w: 3, why: "seed budget" }, { a: "x", b: "x" }, "nope"],
    };
    const cfg = resolveHqConfig(env);
    assert.equal(cfg.title, "Sam's HQ");
    assert.equal(cfg.ownerName, "Sam");
    assert.equal(cfg.ownerHandle, "sam");
    assert.equal(cfg.mcpServerName, "sam-hq");
    assert.deepEqual(cfg.forbiddenPathPrefixes, ["journal", "medical"]);
    assert.deepEqual(cfg.forbiddenKeyTerms, ["diary", "42"]);
    assert.deepEqual(cfg.envHosts, ["desk", "nas", "cloud"]);
    assert.deepEqual(cfg.pinnedShortcuts, [
      { kind: "project", slug: "garden", label: "Garden" },
      { kind: "artifact", slug: "reports", icon: "chart" },
    ]);
    assert.deepEqual(cfg.iconAliases, { garden: "castle" });
    assert.deepEqual(cfg.artifactLabels, { reports: "Reports" });
    assert.deepEqual(cfg.overworldRealms, { garden: "heartland" });
    assert.deepEqual(cfg.overworldLinks, [{ a: "garden", b: "taxes", w: 3, why: "seed budget" }]);
    assert.equal(resolveHqConfig(env), cfg, "config is cached per env object");

    // The dashboard chrome never carries markup from config into HTML/JS.
    const site = siteFromConfig(resolveHqConfig({ HQ_TITLE: `<b>"HQ"</b>`, OWNER_NAME: "Sam'); alert(1); ('" }));
    assert.ok(!/[<>"'\\]/.test(site.title + site.ownerShort));
    assert.equal(siteFromConfig(cfg).privateNotice, "Never stores raw secrets or journal/, medical/ notes");
  });

  it("always blocks raw secrets; blocks private folders only when configured", async () => {
    const open = makeApp();
    await open.svc.upsertProject({ slug: "demo", name: "Demo" }, AGENT);
    // With no private folders configured, a path-looking string is just text.
    await open.svc.saveContext({ project_slug: "demo", kind: "fact", title: "Note", body: "see journal/2026.md" }, AGENT);
    await assert.rejects(
      () => open.svc.saveContext({ project_slug: "demo", kind: "fact", title: "Key", body: `token ghp_${"a".repeat(36)}` }, AGENT),
      (err) => err.code === "secret_detected" && !err.message.includes("ghp_"),
    );

    const strict = makeApp({ FORBIDDEN_PATH_PREFIXES: "journal", FORBIDDEN_KEY_TERMS: "diary" });
    await strict.svc.upsertProject({ slug: "demo", name: "Demo" }, AGENT);
    await assert.rejects(
      () => strict.svc.saveContext({ project_slug: "demo", kind: "fact", title: "Note", body: "see journal/2026.md" }, AGENT),
      (err) => err.code === "forbidden_private_data" && err.status === 422 && !err.message.includes("2026.md"),
    );
    await assert.rejects(
      () => strict.svc.remember({ path: "people/diary/entries", content: "x" }, AGENT),
      (err) => err.code === "forbidden_private_data",
    );
    await assert.rejects(
      () => strict.svc.remember({ content: "x", scope: "project:journal" }, AGENT),
      (err) => err.code === "forbidden_private_data",
    );
    await assert.rejects(
      () => publishArtifact(strict.env, "notes", { data: { my_diary: "x" } }, { actor: "claude" }),
      (err) => err.code === "forbidden_private_data",
    );
    // Words that merely contain the term are fine; only folder references and exact key terms are blocked.
    await strict.svc.saveContext({ project_slug: "demo", kind: "fact", title: "Ok", body: "started journaling this week" }, AGENT);

    const policy = buildGuardPolicy({ forbiddenPathPrefixes: ["journal"], forbiddenKeyTerms: ["diary"] });
    assert.throws(() => cleanFileKey("backups/journal/2026.zip", policy), (err) => err.code === "forbidden_private_data");
    assert.throws(() => cleanFileKey("backups/diary/a.txt", policy), (err) => err.code === "forbidden_private_data");
    assert.equal(cleanFileKey("backups/journal/2026.zip"), "backups/journal/2026.zip");
    assert.throws(() => cleanFileKey("a/./b"), (err) => err.code === "forbidden_private_data");
  });

  it("uses the configured owner name, handle and host labels in the service layer", async () => {
    const plain = makeApp();
    await assert.rejects(
      () => plain.svc.createApiClient({ label: "x", actor_name: "x", scopes: ["hq:read"] }, AGENT),
      /Only the owner \(via HQ dashboard\)/,
    );
    const t1 = await plain.svc.upsertTask({ title: "Water the plants" }, AGENT);
    assert.equal(t1.task.owner, "owner");
    assert.match((await plain.svc.getBrief({})).notice, /Confirm with the owner before/);
    assert.match((await plain.svc.getBrief({})).notice, /Never store raw secrets\.$/);
    await plain.svc.upsertProject({ slug: "demo", name: "Demo" }, AGENT);
    await plain.svc.upsertEnvManifest({ project_slug: "demo", host: "laptop", working_dir: "~/demo" }, AGENT);
    await assert.rejects(() => plain.svc.upsertEnvManifest({ project_slug: "demo", host: "mainframe", working_dir: "/" }, AGENT), /host must be one of/);

    const sam = makeApp({ OWNER_NAME: "Sam", OWNER_HANDLE: "sam", ENV_HOSTS: "desk,nas", FORBIDDEN_PATH_PREFIXES: "journal" });
    await assert.rejects(
      () => sam.svc.createApiClient({ label: "x", actor_name: "x", scopes: ["hq:read"] }, AGENT),
      /Only Sam \(via HQ dashboard\)/,
    );
    const t2 = await sam.svc.upsertTask({ title: "Water the plants" }, AGENT);
    assert.equal(t2.task.owner, "sam");
    const notice = (await sam.svc.getBrief({})).notice;
    assert.match(notice, /Confirm with Sam before/);
    assert.match(notice, /Never store raw secrets or journal\/ notes\.$/);
    await sam.svc.upsertProject({ slug: "demo", name: "Demo" }, AGENT);
    await sam.svc.upsertEnvManifest({ project_slug: "demo", host: "nas", working_dir: "/srv/demo" }, AGENT);
    await assert.rejects(() => sam.svc.upsertEnvManifest({ project_slug: "demo", host: "laptop", working_dir: "~" }, AGENT), /host must be one of/);

    assert.match(buildMetaLoopDiagram([], null).mermaid, /Human Gate: Owner/);
    assert.match(buildMetaLoopDiagram([], null, { ownerShort: "Sam" }).mermaid, /Human Gate: Sam/);
  });

  it("boots with zero portals: only core routes, REST paths, OpenAPI entries and MCP tools", async () => {
    const { handler, env, svc } = makeApp();
    assert.deepEqual(enabledPortals(env), []);

    // Nothing outside the core route table is served, signed in or not.
    for (const p of ["/reports", "/reports/", "/reports/api/summary", "/artifacts/nothing-here"]) {
      const res = await asOwner(handler, env, p);
      assert.equal(res.status, 404, `${p} should not exist`);
    }
    const anon = await handler(new Request(`${ORIGIN}/reports/widget.json`), env);
    assert.equal(anon.status, 401, "unknown paths still fail closed before any routing decision leaks");
    assert.equal(anon.headers.get("location"), null);

    const ro = await svc.createApiClient({ label: "Reader", actor_name: "reader", scopes: ["hq:read"] }, HUMAN);
    const bearer = { headers: { Authorization: `Bearer ${ro.token}` } };
    assert.equal((await handler(new Request(`${ORIGIN}/api/v1/reports/summary`, bearer), env)).status, 404);

    const spec = await (await handler(new Request(`${ORIGIN}/api/openapi.json`, bearer), env)).json();
    assert.equal(spec.openapi, "3.1.0");
    assert.equal(spec.info.title, "HQ API");
    assert.ok(spec.paths["/api/v1/brief"]);
    const CORE_API = /^\/api\/v1\/(brief|overworld|artifacts|projects|context|rules|env|creds|credentials|messages|tasks|memories|memory|claims|loops|search|audit|quick|tickets|files)(\/|$)/;
    assert.deepEqual(
      Object.keys(spec.paths).filter((p) => !CORE_API.test(p)),
      [],
      "every documented path belongs to a core resource",
    );

    const server = buildHqMcpServer(env, { actor: "claude" }, ORIGIN);
    const names = toolNames(server);
    assert.ok(names.includes("hq_brief") && names.includes("hq_save_context") && names.includes("hq_publish_artifact"));
    assert.equal(names.length, 34, `core MCP tool count changed: ${names.join(", ")}`);
    assert.ok(names.every((n) => n.startsWith("hq_")));
    assert.equal(server.server._serverInfo.name, "hq");
    assert.equal(buildHqMcpServer({ ...env, MCP_SERVER_NAME: "sam-hq" }, {}, ORIGIN).server._serverInfo.name, "sam-hq");

    // With no portal claiming a slug, every artifact uses the generic store, URLs and validators.
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body>hi</body></html>`;
    const pub = await publishArtifact(env, "status-page", { html, data: { any: "shape" } }, { actor: "claude" });
    assert.equal(pub.artifact.html_url, "/artifacts/status-page");
    assert.equal(pub.artifact.data_url, "/artifacts/status-page/data.json");
    assert.equal(pub.artifact.project_slug, null);
    assert.deepEqual(await getArtifactData(env, "status-page"), { any: "shape" });
    const page = await asOwner(handler, env, "/artifacts/status-page");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="hq-home-bar"/);
    assert.deepEqual((await listArtifacts(env)).map((a) => a.slug), ["status-page"]);
  });

  it("renders the dashboard with configured branding and no built-in pins", async () => {
    const plain = makeApp();
    const home = await asOwner(plain.handler, plain.env, "/");
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    assert.match(homeHtml, /<title>HQ<\/title>/);
    assert.match(homeHtml, /<a class="brand" href="\/">HQ<\/a>/);
    assert.ok(!homeHtml.includes('aria-label="Pinned shortcuts"'), "a fresh install has nothing pinned");
    assert.match(homeHtml, /Never stores raw secrets\./);
    for (const p of ["/projects", "/memory", "/context", "/inbox", "/rules", "/tasks", "/loops", "/artifacts", "/audit", "/clients"]) {
      const res = await asOwner(plain.handler, plain.env, p);
      assert.equal(res.status, 200, p);
      const html = await res.text();
      assert.match(html, /<a class="brand" href="\/">HQ<\/a>/, p);
      assert.match(html, /Never stores raw secrets</, p);
    }
    const loops = await (await asOwner(plain.handler, plain.env, "/loops")).text();
    assert.match(loops, /3\. HUMAN GATE · OWNER/);

    const sam = makeApp({ HQ_TITLE: "Sam's HQ", OWNER_NAME: "Sam", FORBIDDEN_PATH_PREFIXES: "journal" });
    const samHome = await (await asOwner(sam.handler, sam.env, "/")).text();
    assert.match(samHome, /<title>Sams HQ<\/title>/);
    const samTasks = await (await asOwner(sam.handler, sam.env, "/tasks")).text();
    assert.match(samTasks, /<a class="brand" href="\/">Sams HQ<\/a>/);
    assert.match(samTasks, /Never stores raw secrets or journal\/ notes</);
    assert.match(await (await asOwner(sam.handler, sam.env, "/loops")).text(), /3\. HUMAN GATE · SAM/);
  });

  it("drives default pins, icons, labels and the overworld layout from config", async () => {
    const vars = {
      PINNED_SHORTCUTS: [
        { kind: "artifact", slug: "reports", icon: "books" },
        { kind: "artifact", slug: "not-published-yet" },
        { kind: "project", slug: "garden" },
      ],
      ICON_ALIASES: { books: "language", garden: "rings" },
      ARTIFACT_LABELS: { reports: "Reports" },
      OVERWORLD_REALMS: { garden: "heartland" },
      OVERWORLD_LINKS: [{ a: "garden", b: "taxes", w: 2, why: "seed budget" }],
    };
    const { handler, env, svc, config } = makeApp(vars);
    assert.deepEqual((await svc.getPinnedShortcuts()).shortcuts, config.pinnedShortcuts);
    assert.equal((await svc.getPinnedShortcuts()).is_default, true);
    assert.equal(pickIconMeta("books", "reports", "artifact", config.iconAliases).tone, "violet");
    assert.equal(pickIconMeta(null, "garden", "project", config.iconAliases).tone, "rose");
    assert.equal(pickIconMeta("constructor", "toString", "artifact").tone, "indigo", "prototype keys never match an icon");

    await svc.upsertProject({ slug: "garden", name: "Garden" }, AGENT);
    await svc.upsertProject({ slug: "taxes", name: "Taxes" }, AGENT);
    await svc.upsertProject({ slug: "misc", name: "Misc" }, AGENT);
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>R</title></head><body>r</body></html>`;
    await publishArtifact(env, "reports", { html, title: "Weekly Reports (auto)" }, { actor: "claude" });

    const home = await (await asOwner(handler, env, "/")).text();
    assert.match(home, /aria-label="Pinned shortcuts"/);
    assert.match(home, /href="\/artifacts\/reports"/);
    assert.match(home, /href="\/projects\/garden"/);
    assert.ok(!home.includes("not-published-yet"), "default pins for unpublished artifacts stay hidden");
    assert.match(await (await asOwner(handler, env, "/artifacts")).text(), /data-slug="reports" data-label="Reports"/);

    const world = await svc.getOverworldData(null, { artifacts: await listArtifacts(env) });
    const bySlug = Object.fromEntries(world.projects.map((p) => [p.slug, p]));
    assert.equal(bySlug.garden.realm, "heartland");
    assert.equal(bySlug.misc.realm, "forge");
    assert.deepEqual(world.links, [{ a: "garden", b: "taxes", w: 2, why: "seed budget" }]);

    // Once the owner pins something from the dashboard, their saved list replaces the configured default.
    const pin = await uiPost(handler, env, "/ui/api/pins", { kind: "project", slug: "taxes", pinned: true });
    assert.equal(pin.status, 200);
    assert.equal((await svc.getPinnedShortcuts()).is_default, false);
    const anon = await handler(new Request(`${ORIGIN}/ui/api/pins`, { method: "POST", body: "{}" }), env);
    assert.equal(anon.status, 401);
  });

  it("validates primary and secondary repo metadata consistently", async () => {
    const { svc } = makeApp();
    const slug = "garden";
    await svc.upsertProject({ slug, name: "Garden" }, AGENT);
    for (const fields of [{ repo_slug: "invalid" }, { local_paths: { laptop: 42 } }, { repo_default_branch: " " }, { last_known_sha: "no" }]) {
      const link = { repo_slug: "example/sensors", ...fields };
      await assert.rejects(svc.upsertProject({ slug, ...link }, AGENT), { code: "invalid_input" });
      await assert.rejects(svc.upsertProject({ slug, link }, AGENT), { code: "invalid_input" });
    }
    assert.deepEqual((await svc.getProject(slug)).repos, []);
  });

  it("tracks handoffs against their own repository across edits, promotion and unlink", async () => {
    const { svc, handler, env } = makeApp();
    const slug = "garden";
    const repo_slug = "example/sensors";
    const link = (fields) => svc.upsertProject({ slug, link: { repo_slug, ...fields } }, AGENT);
    const note = { project_slug: slug, kind: "handoff", title: "Wiring", body: "Check moisture" };
    await svc.upsertProject({ slug, name: "Garden", repo_slug: "example/garden", last_known_sha: "111aaaa" }, AGENT);
    await svc.saveContext({ ...note, title: "Plants" }, AGENT);
    await assert.rejects(svc.saveContext({ ...note, repo_slug }, AGENT), /not linked/);
    const added = await uiPost(handler, env, "/ui/api/projects", {
      slug, link: { repo_slug, last_known_sha: "222bbbb", local_paths: { laptop: "/sensors" }, repo_default_branch: "dev" },
    });
    assert.equal(added.status, 200);
    const { context_item } = await svc.saveContext({ ...note, repo_slug }, AGENT);
    assert.equal(context_item.revision_sha, "222bbbb");
    await link({ repo_slug: "Example/Sensors", last_known_sha: "333cccc" });
    await svc.upsertProject({ slug, summary: "Grow food" }, AGENT);
    const brief = await svc.getBrief({});
    assert.equal(brief.projects[0].repo_count, 2);
    assert.equal(brief.projects[0].stale_context_count, 1);
    assert.equal((await svc.search("sensors")).projects[0].slug, slug);
    assert.equal((await svc.search("Wiring")).context_items[0].is_stale, true);
    const page = await asOwner(handler, env, "/projects/garden");
    assert.match(await page.text(), /example\/sensors/);
    const promotion = await svc.upsertProject({ slug, repo_slug }, AGENT);
    assert.equal(promotion.project.last_known_sha, "333cccc");
    assert.equal(promotion.project.repo_default_branch, "dev");
    assert.deepEqual(promotion.project.local_paths, { laptop: "/sensors" });
    assert.deepEqual((await svc.getProject(slug)).repos.map(r => r.role), ["primary", "component"]);
    assert.deepEqual((await svc.listContext({ stale_only: true })).map(c => c.title), ["Wiring"]);
    await assert.rejects(link({ remove: true }), /primary/);
    await svc.revertAudit(promotion.audit_id, AGENT);
    const unlink = await link({ remove: true });
    assert.equal((await svc.getProject(slug)).repos.length, 1);
    assert.equal((await svc.listContext({ stale_only: true })).length, 0);
    await svc.revertAudit(unlink.audit_id, AGENT);
    assert.equal((await svc.listContext({ stale_only: true }))[0].repo_slug, repo_slug);
    const changed = await svc.upsertProject({ slug, repo_slug: "example/other" }, AGENT);
    assert.equal(changed.project.last_known_sha, "");
    assert.deepEqual(changed.project.local_paths, {});
    assert.equal((await svc.getProject(slug)).repos.length, 2);
  });

  it("runs the core loop end to end: projects, context, board, tasks, memory, rules, audit, REST", async () => {
    const { handler, env, svc } = makeApp({ OWNER_NAME: "Sam" });
    await svc.upsertProject({ slug: "garden", name: "Garden", repo_slug: "example/garden", last_known_sha: "abc1234" }, AGENT);
    const ctxItem = await svc.saveContext(
      { project_slug: "garden", kind: "handoff", title: "Beds dug", body: "North bed ready for seedlings.", revision_sha: "abc1234" },
      AGENT,
    );
    assert.match(ctxItem.context_item.id, /^ctx_/);
    const ask = await svc.postMessage({ kind: "ask", recipient: "chatgpt", subject: "Order seeds?", body: "Tomatoes and basil.", project_slug: "garden" }, AGENT);
    await svc.ackMessage({ id: ask.message.id, state: "acked" }, { actor: "chatgpt", via: "rest", isHuman: false });
    const task = await svc.upsertTask({ title: "Buy compost", project_slug: "garden", due_at: "2026-12-20", priority: "high" }, AGENT);
    await svc.remember({ path: "profile/style/tone", title: "Tone", content: "Short and direct.", salience: "pinned" }, AGENT);

    // Agents can only propose standing rules; the owner approves from the dashboard.
    const proposal = await svc.upsertRule({ slug: "confirm-sends", category: "safety", title: "Confirm sends", body: "Ask before sending anything." }, AGENT);
    const ruleId = proposal.rule?.id ?? proposal.id;
    await assert.rejects(() => svc.approveRule(ruleId, AGENT), /Only Sam \(via HQ dashboard\)/);
    const approved = await uiPost(handler, env, "/ui/api/rules/approve", { id: ruleId });
    assert.equal(approved.status, 200);

    const brief = await svc.getBrief({});
    assert.ok(brief.projects.some((p) => p.slug === "garden"));
    assert.ok(brief.upcoming_tasks.some((t) => t.id === task.task.id));
    assert.ok(brief.pinned_memories.some((m) => m.path === "profile/style/tone"));
    assert.ok(brief.standing_rules.some((r) => r.slug === "confirm-sends"));

    const detail = await svc.getProject("garden");
    assert.equal(detail.context_items[0].title, "Beds dug");
    assert.equal(detail.tasks[0].title, "Buy compost");

    // Every write is audited and revertible.
    const edited = await svc.upsertTask({ id: task.task.id, title: "Buy compost and mulch" }, AGENT);
    await svc.revertAudit(edited.audit_id, AGENT, "typo");
    assert.equal((await svc.listTasks({ project_slug: "garden" }))[0].title, "Buy compost");

    // REST: scoped bearer tokens, read vs write.
    const ro = await svc.createApiClient({ label: "Reader", actor_name: "reader", scopes: ["hq:read"] }, HUMAN);
    const rw = await svc.createApiClient({ label: "Writer", actor_name: "writer", scopes: ["hq:read", "hq:write"] }, HUMAN);
    const get = (p, token) => handler(new Request(`${ORIGIN}${p}`, { headers: { Authorization: `Bearer ${token}` } }), env);
    assert.equal((await handler(new Request(`${ORIGIN}/api/v1/brief`), env)).status, 401);
    const restBrief = await (await get("/api/v1/brief", ro.token)).json();
    assert.match(restBrief.notice, /Confirm with Sam before/);
    const denied = await handler(
      new Request(`${ORIGIN}/api/v1/tasks`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ro.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "nope" }),
      }),
      env,
    );
    assert.equal(denied.status, 403);
    const created = await handler(
      new Request(`${ORIGIN}/api/v1/tasks`, {
        method: "POST",
        headers: { Authorization: `Bearer ${rw.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Prune the roses", project_slug: "garden" }),
      }),
      env,
    );
    assert.ok(created.status === 200 || created.status === 201, `task create status ${created.status}`);
    const loopsRes = await (await get("/api/v1/loops", ro.token)).json();
    assert.match(loopsRes.meta_diagram.mermaid, /Human Gate: Sam/);

    const page = await asOwner(handler, env, "/projects/garden");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Beds dug/);
  });

  it("ships a locked-down, placeholder-only wrangler.example.jsonc", () => {
    const raw = fs.readFileSync(path.resolve("wrangler.example.jsonc"), "utf8");
    const cfg = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
    assert.equal(cfg.main, "src/worker.js");
    assert.equal(cfg.workers_dev, false);
    assert.equal(cfg.preview_urls, false);
    assert.ok(cfg.compatibility_flags.includes("global_fetch_strictly_public"));
    assert.match(cfg.vars.ACCESS_TEAM, /^REPLACE_WITH_/);
    assert.match(cfg.vars.ACCESS_AUD, /^REPLACE_WITH_/);
    assert.match(cfg.vars.ALLOWED_EMAILS, /^REPLACE_WITH_/);
    assert.match(cfg.d1_databases[0].database_id, /^REPLACE_WITH_/);
    for (const ns of cfg.kv_namespaces) assert.match(ns.id, /^REPLACE_WITH_/);
    assert.deepEqual(cfg.kv_namespaces.map((n) => n.binding).sort(), ["HQ_KV", "OAUTH_KV"]);
    assert.equal(cfg.d1_databases[0].binding, "DB");
    assert.equal(cfg.r2_buckets[0].binding, "HQ_R2");
    assert.equal(cfg.services, undefined, "the template binds no other Workers");
    assert.deepEqual(Object.keys(cfg.vars).sort(), ["ACCESS_AUD", "ACCESS_TEAM", "ALLOWED_EMAILS", "PUBLIC_URL"]);
    // Placeholders must fail closed, never boot an open dashboard.
    const env = createBaseTestEnv({ ...cfg.vars });
    assert.equal(resolveHqConfig(env).title, "HQ");
  });

  it("fails closed while the template's Access placeholders are still in place", async () => {
    const raw = fs.readFileSync(path.resolve("wrangler.example.jsonc"), "utf8");
    const cfg = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
    const handler = createHqHandler({ fetchImpl: createMockJwksFetch([key.publicJwk]), now: () => TEST_NOW_MS });
    const env = { ...cfg.vars, DB: createTestD1(), HQ_KV: createMemoryKv() };
    const jwt = await signAccessJwt(key);
    for (const p of ["/", "/projects", "/artifacts", "/audit"]) {
      const res = await handler(new Request(`${ORIGIN}${p}`, { headers: { "Cf-Access-Jwt-Assertion": jwt } }), env);
      assert.equal(res.status, 503, `${p} must refuse to serve with placeholder Access config`);
    }
  });
});
