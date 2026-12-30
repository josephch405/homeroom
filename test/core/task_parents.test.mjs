// Subtasks (one level) and the backlog.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHqService } from "../../src/core/service.js";
import { createTestD1, TEST_NOW_MS } from "../helpers.mjs";

const AGENT = { actor: "claude", via: "mcp", isHuman: false };

function setup() {
  const svc = createHqService(createTestD1(), { now: () => new Date(TEST_NOW_MS).toISOString() });
  return { svc, save: async (input) => (await svc.upsertTask(input, AGENT)).task };
}

describe("Subtasks and backlog", () => {
  it("nests one level, keeps the parent through other edits, and detaches", async () => {
    const { save } = setup();
    const trip = await save({ title: "Plan trip" });
    const kid = await save({ title: "Book train", parent_id: trip.id });
    assert.equal(kid.parent_id, trip.id);
    assert.equal((await save({ id: kid.id, status: "done" })).parent_id, trip.id);

    const other = await save({ title: "Garden" });
    const bad = { code: "invalid_parent" };
    await assert.rejects(save({ title: "Too deep", parent_id: kid.id }), bad);
    await assert.rejects(save({ id: other.id, parent_id: other.id }), bad);
    await assert.rejects(save({ id: trip.id, parent_id: other.id }), bad);
    await assert.rejects(save({ title: "Lost", parent_id: "tsk_missing" }), { code: "not_found" });

    assert.equal((await save({ id: kid.id, parent_id: "" })).parent_id, null);
  });

  it("brings the parent back when an edit is reverted", async () => {
    const { svc, save } = setup();
    const trip = await save({ title: "Plan trip" });
    const kid = await save({ title: "Book train", parent_id: trip.id });
    const { audit_id } = await svc.upsertTask({ id: kid.id, parent_id: "" }, AGENT);
    await svc.revertAudit(audit_id, { actor: "Sam", via: "ui", isHuman: true });
    assert.equal((await svc.listTasks({ ids: [kid.id] }))[0].parent_id, trip.id);

    // Not when the tasks were nested the other way round since.
    const again = await svc.upsertTask({ id: kid.id, parent_id: "" }, AGENT);
    await save({ id: trip.id, parent_id: kid.id });
    await assert.rejects(svc.revertAudit(again.audit_id, { actor: "Sam", via: "ui", isHuman: true }), { code: "invalid_parent" });
  });

  it("keeps the backlog out of active lists and the brief until it is opened", async () => {
    const { svc, save } = setup();
    const idea = await save({ title: "Learn piano", status: "backlog", snoozed_until: "2027-06-01" });
    const titles = async (status) => (await svc.listTasks({ status })).map((t) => t.title);
    assert.deepEqual(await titles("active"), []);
    assert.deepEqual((await svc.getBrief()).upcoming_tasks, []);
    assert.deepEqual(await titles("backlog"), ["Learn piano"]);
    await save({ id: idea.id, status: "open", snoozed_until: "" });
    assert.deepEqual(await titles("active"), ["Learn piano"]);
  });
});
