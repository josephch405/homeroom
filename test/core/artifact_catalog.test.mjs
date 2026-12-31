import assert from "node:assert/strict";
import { test } from "node:test";
import { getArtifactData, getArtifactHtml, getArtifactMeta, listArtifacts, publishArtifact } from "../../src/artifacts.js";
import { createHqService } from "../../src/core/service.js";
import { createMemoryKv, createTestD1 } from "../helpers.mjs";

const html = '<!DOCTYPE html><meta charset="utf-8"><title>Report</title>';
const actor = "publisher";

test("distinct concurrent publishes need only payload puts and keep both catalog entries", async () => {
  const DB = createTestD1();
  const kv = createMemoryKv();
  const puts = [];
  const env = { DB, HQ_KV: { ...kv, async put(key, value) { puts.push(key); await kv.put(key, value); } } };
  const options = { actor, auditSvc: createHqService(DB), now: () => "2026-01-01T10:00:00Z" };
  const [a, b] = await Promise.all([
    publishArtifact(env, "alpha", { html, data: { n: 1 } }, options),
    publishArtifact(env, "beta", { html }, options),
  ]);
  assert.deepEqual(puts.sort(), ["artifact:alpha:data", "artifact:alpha:html", "artifact:beta:html"]);
  assert.deepEqual(await listArtifacts(env), [a.artifact, b.artifact]);
  assert.deepEqual(await getArtifactMeta(env, "alpha"), a.artifact);
  assert.equal(await getArtifactHtml(env, "beta"), html);
  assert.deepEqual(await getArtifactData(env, "alpha"), { n: 1 });
  const rows = DB.query("SELECT id, after_json FROM audit_log ORDER BY entity_id");
  assert.deepEqual(rows.map(r => r.id), [a.audit_id, b.audit_id]);
  assert.deepEqual(rows.map(r => JSON.parse(r.after_json)), [a.artifact, b.artifact]);
});

test("an upgrade leaves old artifacts readable and moves only the republished slug to D1", async () => {
  const DB = createTestD1({ through: "0013" });
  const old = {
    slug: "old", title: "Old title", created_at: "2025-01-01", updated_at: "2025-02-01",
    has_html: true, html_bytes: html.length, html_sha256: "previous-digest", project_slug: "demo",
  };
  const other = { slug: "other", title: "Other", updated_at: "2025-01-01" };
  const index = JSON.stringify({ old, other });
  const HQ_KV = createMemoryKv({
    "artifact:_index": index, "artifact:old:meta": JSON.stringify(old), "artifact:old:html": html,
    "artifact:other:meta": JSON.stringify(other),
  });
  const env = { DB, HQ_KV };
  await assert.rejects(publishArtifact(env, "old", { data: { n: 0 } }, { actor }), /no such table/);
  assert.equal(await HQ_KV.get("artifact:old:data"), null);
  DB.migrateToLatest();
  assert.deepEqual(await listArtifacts(env), [old, other]);
  assert.deepEqual(await getArtifactMeta(env, "old"), old);
  assert.deepEqual(DB.query("SELECT slug FROM artifact_catalog"), []);
  const { artifact, audit_id } = await publishArtifact(env, "old", {
    title: "New title", data: { glance: { value: "7" } },
  }, { actor, auditSvc: createHqService(DB) });
  assert.equal(artifact.title, "New title");
  for (const key of ["created_at", "project_slug", "has_html", "html_bytes", "html_sha256"]) {
    assert.equal(artifact[key], old[key]);
  }
  assert.equal(artifact.glance.value, "7");
  assert.deepEqual(await listArtifacts(env), [artifact, other]);
  assert.deepEqual(await getArtifactMeta(env, "old"), artifact);
  assert.deepEqual(await getArtifactMeta(env, "other"), other);
  assert.equal(await getArtifactHtml(env, "old"), html);
  assert.deepEqual(DB.query("SELECT slug FROM artifact_catalog"), [{ slug: "old" }]);
  assert.equal(DB.query("SELECT before_json FROM audit_log WHERE id = ?", audit_id)[0].before_json, JSON.stringify(old));
  assert.equal(await HQ_KV.get("artifact:_index"), index);
  assert.equal(await HQ_KV.get("artifact:old:meta"), JSON.stringify(old));
  const next = await publishArtifact(env, "old", { html }, { actor });
  assert.equal(next.artifact.title, "New title");
  assert.deepEqual(next.artifact.glance, artifact.glance);
  assert.equal(next.artifact.data_sha256, artifact.data_sha256);
  assert.deepEqual(await listArtifacts(env), [next.artifact, other]);
});

test("failed payload writes never advance the catalog or audit", async () => {
  const env = { DB: createTestD1(), HQ_KV: createMemoryKv() };
  const options = { actor, auditSvc: createHqService(env.DB) };
  const prior = await publishArtifact(env, "demo", { html }, options);
  env.HQ_KV.put = async () => { throw new Error("KV unavailable"); };
  await assert.rejects(publishArtifact(env, "demo", { data: { foo: 1 } }, options), /KV unavailable/);
  assert.deepEqual(await listArtifacts(env), [prior.artifact]);
  assert.deepEqual(env.DB.query("SELECT id FROM audit_log"), [{ id: prior.audit_id }]);
});

test("catalog changes roll back with a failed audit insert and retry cleanly", async () => {
  const env = { DB: createTestD1(), HQ_KV: createMemoryKv() };
  const options = { actor, auditSvc: createHqService(env.DB) };
  env.DB.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit failed'); END");
  await assert.rejects(publishArtifact(env, "demo", { html }, options), /audit failed/);
  assert.deepEqual(await listArtifacts(env), []);
  assert.deepEqual(env.DB.query("SELECT id FROM audit_log"), []);
  env.DB.exec("DROP TRIGGER fail_insert");
  const result = await publishArtifact(env, "demo", { html }, options);
  assert.deepEqual(await listArtifacts(env), [result.artifact]);
});
