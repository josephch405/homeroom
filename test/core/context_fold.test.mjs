// Migration 0008: project context lives in `memories`, with the hq_save_context / hq_get_project
// contract unchanged. Covers the upgrade of a database that already has context, the legacy mirror
// triggers, the rollback script, and the wall between memory tools and context rows.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createHqService } from "../../src/core/service.js";
import { createTestD1, TEST_NOW_MS } from "../helpers.mjs";

const AGENT = { actor: "claude", via: "mcp", isHuman: false };
const HUMAN = { actor: "owner@example.test", via: "ui", isHuman: true };
const T0 = "2026-12-01T10:00:00.000Z";

function service(db, nowMs = TEST_NOW_MS) {
  let ms = nowMs;
  const svc = createHqService(db, { now: () => new Date(ms).toISOString() });
  return { svc, tick: (delta = 1000) => (ms += delta) };
}

function legacyInsert(db, row) {
  const r = {
    project_slug: null, compact_summary: "", source: "legacy", revision_sha: "", fresh_until: null,
    lifecycle: "active", superseded_by: null, tags_json: "[]", created_by: "old-agent", updated_by: "old-agent",
    created_at: T0, updated_at: T0, ...row,
  };
  db.exec(
    `INSERT INTO context_items (id, project_slug, kind, title, compact_summary, body, source, revision_sha, fresh_until,
       lifecycle, superseded_by, tags_json, created_by, updated_by, created_at, updated_at)
     VALUES (${[r.id, r.project_slug, r.kind, r.title, r.compact_summary, r.body, r.source, r.revision_sha, r.fresh_until,
       r.lifecycle, r.superseded_by, r.tags_json, r.created_by, r.updated_by, r.created_at, r.updated_at]
       .map((v) => (v === null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`))
       .join(", ")})`,
  );
}

describe("Project context folded into memories (migration 0008)", () => {
  it("upgrades a database that already has context without changing what callers see", async () => {
    const db = createTestD1({ through: "0007" });
    db.exec(`INSERT INTO projects (slug, name, summary, status, channel, repo_slug, repo_default_branch, local_paths_json,
               source_of_truth, last_known_sha, sha_checked_at, owner_client, updated_by, created_at, updated_at)
             VALUES ('garden', 'Garden', '', 'active', '', 'example/garden', 'main', '{}', '', 'abc1234', '${T0}', '', 'seed', '${T0}', '${T0}')`);
    legacyInsert(db, { id: "ctx_AbC-dEf_GhI01234", project_slug: "garden", kind: "handoff", title: "Beds dug", body: "North bed is ready.", compact_summary: "North bed ready", revision_sha: "abc1234", tags_json: '["soil"]' });
    legacyInsert(db, { id: "ctx_oldDecision00001", project_slug: "garden", kind: "decision", title: "Old plan", body: "Raised beds.", lifecycle: "superseded", superseded_by: "ctx_AbC-dEf_GhI01234" });
    legacyInsert(db, { id: "ctx_sharedFact000001", kind: "fact", title: "Frost date", body: "Last frost is mid April.", fresh_until: "2027-06-01T00:00:00Z" });
    // An ordinary memory and a rule that must come through untouched.
    db.exec(`INSERT INTO memories (id, key, category, title, content, salience, tags_json, source, confidence, expires_at, lifecycle,
               superseded_by, last_verified_at, created_by, updated_by, created_at, updated_at, path, approval_status, enforcement, priority, scope, overridable)
             VALUES ('mem_tone000000000001', 'tone', 'preference', 'Tone', 'Short and direct.', 'pinned', '[]', 'seed', 1.0, NULL, 'active',
               NULL, '${T0}', 'seed', 'seed', '${T0}', '${T0}', 'profile/style/tone', 'approved', 'soft_preference', 10, 'global', 1)`);
    const before = db.query("SELECT * FROM context_items ORDER BY id");

    db.migrateToLatest();
    assert.equal(db.query("SELECT value FROM meta WHERE key = 'schema_version'")[0].value, "8");

    // Same rows, same columns, same values through the context view.
    assert.deepEqual(db.query("SELECT * FROM project_context ORDER BY id"), before);
    assert.deepEqual(db.query("SELECT * FROM context_items ORDER BY id"), before, "the legacy table is left as it was");

    const { svc } = service(db);
    const detail = await svc.getProject("garden");
    assert.deepEqual(detail.context_items.map((c) => c.id), ["ctx_AbC-dEf_GhI01234"]);
    const item = detail.context_items[0];
    assert.equal(item.kind, "handoff");
    assert.equal(item.body, "North bed is ready.");
    assert.equal(item.compact_summary, "North bed ready");
    assert.deepEqual(item.tags, ["soil"]);
    assert.equal(item.revision_sha, "abc1234");
    assert.equal(item.created_by, "old-agent");
    assert.equal(item.is_stale, false);
    const all = await svc.getProject("garden", { includeArchived: true });
    assert.equal(all.context_items.find((c) => c.id === "ctx_oldDecision00001").superseded_by, "ctx_AbC-dEf_GhI01234");
    assert.deepEqual((await svc.listContext({ kind: "fact" })).map((c) => [c.id, c.project_slug, c.fresh_until]), [
      ["ctx_sharedFact000001", null, "2027-06-01T00:00:00Z"],
    ]);

    // Where they landed in the tree.
    const rows = db.query("SELECT id, path, category, scope, key, salience, approval_status, enforcement FROM memories WHERE context_kind IS NOT NULL ORDER BY id");
    assert.deepEqual(rows.map((r) => r.path), [
      "projects/garden/handoff/ctx_abc-def_ghi01234",
      "projects/garden/decision/ctx_olddecision00001",
      "context/fact/ctx_sharedfact000001",
    ]);
    assert.ok(rows.every((r) => r.category === "context" && r.key === null && r.salience === "normal" && r.approval_status === "approved" && r.enforcement === "informational"));
    assert.deepEqual(rows.map((r) => r.scope), ["project:garden", "project:garden", "global"]);

    // The ordinary memory is exactly as it was, and the memory view has only the pre-0008 columns.
    const notes = db.query("SELECT * FROM memory_notes");
    assert.equal(notes.length, 1);
    assert.equal(notes[0].id, "mem_tone000000000001");
    assert.equal(Object.keys(notes[0]).length, 23);
    assert.ok(!("context_kind" in notes[0]) && !("project_slug" in notes[0]));
  });

  it("keeps the hq_save_context contract: create, update, supersede, archive, audit and revert", async () => {
    const db = createTestD1();
    const { svc, tick } = service(db);
    await svc.upsertProject({ slug: "garden", name: "Garden", last_known_sha: "abc1234" }, AGENT);

    const created = await svc.saveContext({ project_slug: "garden", kind: "handoff", title: "Beds dug", body: "North bed ready.", tags: ["soil"] }, AGENT);
    const id = created.context_item.id;
    assert.match(id, /^ctx_/);
    assert.equal(created.context_item.revision_sha, "abc1234", "defaults to the project's last known commit");
    assert.equal(db.query("SELECT COUNT(*) AS n FROM context_items")[0].n, 0, "new context never touches the legacy table");
    assert.equal(db.query("SELECT path FROM memories WHERE id = ?", id)[0].path, `projects/garden/handoff/${id.toLowerCase()}`);

    tick();
    const edited = await svc.saveContext({ id, body: "North and south beds ready.", kind: "fact" }, AGENT);
    assert.equal(edited.context_item.title, "Beds dug");
    assert.equal(edited.context_item.kind, "fact");
    assert.equal(edited.context_item.created_at, created.context_item.created_at);
    assert.equal(db.query("SELECT path FROM memories WHERE id = ?", id)[0].path, `projects/garden/fact/${id.toLowerCase()}`, "the tree path follows the kind");

    tick();
    await svc.revertAudit(edited.audit_id, AGENT, "wrong bed");
    const reverted = (await svc.getProject("garden")).context_items[0];
    assert.equal(reverted.body, "North bed ready.");
    assert.equal(reverted.kind, "handoff");

    tick();
    const next = await svc.saveContext({ project_slug: "garden", kind: "handoff", title: "Seedlings in", body: "Tomatoes planted.", supersedes_id: id }, AGENT);
    const active = (await svc.getProject("garden")).context_items;
    assert.deepEqual(active.map((c) => c.id), [next.context_item.id]);
    const old = (await svc.listContext({ project_slug: "garden", lifecycle: "superseded" }))[0];
    assert.equal(old.id, id);
    assert.equal(old.superseded_by, next.context_item.id);

    // Reverting the create removes the row; reverting the supersede brings the old one back.
    const audit = await svc.listAudit({ limit: 20 });
    const supersedeEntry = audit.find((a) => a.action === "supersede" && a.entity_id === id);
    const createEntry = audit.find((a) => a.action === "create" && a.entity_id === next.context_item.id);
    tick();
    await svc.revertAudit(createEntry.id, AGENT, "undo");
    tick();
    await svc.revertAudit(supersedeEntry.id, AGENT, "undo");
    const restored = (await svc.getProject("garden")).context_items;
    assert.deepEqual(restored.map((c) => [c.id, c.lifecycle, c.superseded_by]), [[id, "active", null]]);
    assert.equal(db.query("SELECT COUNT(*) AS n FROM memories WHERE id = ?", next.context_item.id)[0].n, 0);

    tick();
    await svc.saveContext({ id, lifecycle: "archived" }, AGENT);
    assert.deepEqual((await svc.getProject("garden")).context_items, []);
    assert.equal((await svc.getProject("garden", { includeArchived: true })).context_items[0].lifecycle, "archived");

    // Claims on context still resolve their title and project from the folded row.
    const claim = await svc.claimWork({ target_type: "context", target_id: id }, AGENT);
    assert.equal(claim.claim.title, "Beds dug");
    assert.equal(claim.claim.project_slug, "garden");
    await assert.rejects(() => svc.saveContext({ id: "ctx_doesNotExist0000", body: "x" }, AGENT), (e) => e.code === "not_found");
  });

  it("keeps memory tools and context apart", async () => {
    const db = createTestD1();
    const { svc } = service(db);
    await svc.upsertProject({ slug: "garden", name: "Garden" }, AGENT);
    const ctxRes = await svc.saveContext({ project_slug: "garden", kind: "decision", title: "Trellis choice", body: "Use cedar trellis for the beans." }, AGENT);
    const id = ctxRes.context_item.id;
    const ctxPath = `projects/garden/decision/${id.toLowerCase()}`;
    await svc.remember({ path: "topics/garden/tools", title: "Tools", content: "The cedar shed holds the tools." }, AGENT);

    // Recall, rules and the brief only ever see ordinary memories.
    assert.deepEqual((await svc.recallMemories({ query: "cedar" })).map((m) => m.path), ["topics/garden/tools"]);
    assert.deepEqual((await svc.recallMemories({ path_prefix: "projects" })).length, 0);
    assert.deepEqual(await svc.listRules({ lifecycle: "all" }), []);
    const brief = await svc.getBrief({});
    assert.equal(brief.memories_total, 1);
    assert.deepEqual(brief.memory_tree_index.map((r) => r.path), ["topics"]);

    // Search returns each thing once, under its own heading.
    const found = await svc.search("cedar");
    assert.deepEqual(found.context_items.map((c) => c.id), [id]);
    assert.deepEqual(found.memories.map((m) => m.path), ["topics/garden/tools"]);

    // Memory tools cannot reach a context row by id or by its tree path.
    await assert.rejects(() => svc.remember({ id, content: "hijack" }, AGENT), (e) => e.code === "not_found");
    await assert.rejects(() => svc.forgetMemory({ id }, AGENT), (e) => e.status === 404);
    await assert.rejects(() => svc.forgetMemory({ path: ctxPath }, AGENT), (e) => e.status === 404);
    const sameSpot = await svc.remember({ path: ctxPath, content: "an ordinary note that happens to share the path" }, AGENT);
    assert.notEqual(sameSpot.memory.id, id);
    assert.equal((await svc.getProject("garden")).context_items[0].body, "Use cedar trellis for the beans.");
    await svc.forgetMemory({ id: sameSpot.memory.id, hard: true }, HUMAN).catch(() => svc.forgetMemory({ id: sameSpot.memory.id }, HUMAN));

    // The tree shows context only when asked: by flag, or by browsing its root.
    const plain = await svc.getMemoryTree();
    assert.deepEqual(plain.roots.map((r) => r.path), ["topics"]);
    assert.equal(JSON.stringify(plain).includes(id), false);
    const unified = await svc.getMemoryTree({ include_context: true });
    assert.deepEqual(unified.roots.map((r) => r.path).sort(), ["projects", "topics"]);
    const zoom = await svc.getMemoryTree({ path_prefix: "projects/garden" });
    assert.equal(zoom.total, 1);
    const leaf = zoom.tree.children[0].items[0];
    assert.deepEqual([leaf.id, leaf.category, leaf.context_kind, leaf.project_slug, leaf.title], [id, "context", "decision", "garden", "Trellis choice"]);
  });

  it("mirrors writes from an older Worker into memories, and the rollback script copies newer context back", async () => {
    const db = createTestD1();
    const { svc, tick } = service(db);
    await svc.upsertProject({ slug: "garden", name: "Garden" }, AGENT);

    // An older Worker version (mid-deploy, or after a code rollback) still writes the legacy table.
    legacyInsert(db, { id: "ctx_legacyWrite00001", project_slug: "garden", kind: "backlog", title: "Mulch", body: "Order mulch." });
    assert.deepEqual((await svc.getProject("garden")).context_items.map((c) => [c.id, c.title]), [["ctx_legacyWrite00001", "Mulch"]]);
    // ... including its upsert-on-conflict path and plain updates ...
    db.exec(`INSERT INTO context_items (id, project_slug, kind, title, compact_summary, body, source, revision_sha, fresh_until,
               lifecycle, superseded_by, tags_json, created_by, updated_by, created_at, updated_at)
             VALUES ('ctx_legacyWrite00001', 'garden', 'backlog', 'Mulch (2 bags)', '', 'Order two bags.', 'legacy', '', NULL,
               'active', NULL, '[]', 'old-agent', 'old-agent', '${T0}', '2026-12-02T10:00:00.000Z')
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = excluded.updated_at`);
    let item = (await svc.getProject("garden")).context_items[0];
    assert.deepEqual([item.title, item.body, item.updated_at], ["Mulch (2 bags)", "Order two bags.", "2026-12-02T10:00:00.000Z"]);
    db.exec("UPDATE context_items SET lifecycle = 'archived' WHERE id = 'ctx_legacyWrite00001'");
    assert.deepEqual((await svc.getProject("garden")).context_items, []);
    // Deletes are deliberately NOT mirrored: emptying the legacy table can never remove live context.
    db.exec("DELETE FROM context_items");
    assert.equal(db.query("SELECT lifecycle FROM project_context WHERE id = 'ctx_legacyWrite00001'")[0].lifecycle, "archived");

    // The mirror can never overwrite an ordinary memory, even with a matching id.
    await svc.remember({ path: "topics/garden/tools", content: "Shed." }, AGENT);
    const memId = db.query("SELECT id FROM memory_notes")[0].id;
    legacyInsert(db, { id: memId, kind: "fact", title: "collision", body: "x" });
    assert.equal(db.query("SELECT content FROM memories WHERE id = ?", memId)[0].content, "Shed.", "mirror upsert refuses to overwrite a memory");
    assert.equal(db.query("SELECT COUNT(*) AS n FROM project_context WHERE id = ?", memId)[0].n, 0);
    db.exec("DELETE FROM context_items");
    assert.equal(db.query("SELECT COUNT(*) AS n FROM memory_notes WHERE id = ?", memId)[0].n, 1);

    // Rolling back for good: context written by the new version is copied into the legacy table.
    tick();
    const fresh = await svc.saveContext({ project_slug: "garden", kind: "handoff", title: "Watered", body: "All beds watered." }, AGENT);
    assert.equal(db.query("SELECT COUNT(*) AS n FROM context_items")[0].n, 0);
    const script = fs.readFileSync(path.resolve("scripts/rollback-context-fold.sql"), "utf8");
    db.exec(script);
    db.exec(script); // idempotent
    const legacy = db.query("SELECT * FROM context_items ORDER BY id");
    assert.deepEqual(legacy, db.query("SELECT * FROM project_context ORDER BY id"), "the legacy table has everything the new version has");
    assert.ok(legacy.some((r) => r.id === fresh.context_item.id));
    assert.deepEqual(
      (await svc.getProject("garden")).context_items.map((c) => c.id),
      [fresh.context_item.id],
      "running the script changes nothing for the new version",
    );
  });
});
