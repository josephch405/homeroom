import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";

import { renderTasksPage } from "../../src/ui/hq_pages.js";
import { siteFromConfig } from "../../src/ui/site.js";
import { classifyTaskDue, formatTaskDetailsHtml, formatWaitingAge } from "../../src/ui/tasks_page.js";

describe("Work -> Tasks UI (core generic)", () => {
  it("classifies due dates into calm human horizons", () => {
    const today = "2026-12-24";
    assert.deepEqual(classifyTaskDue("2026-12-21", today), {
      daysDelta: -3,
      dueLabel: "Dec 21 · 3d late",
      dueTone: "bad",
      horizon: "overdue",
    });
    assert.equal(classifyTaskDue("2026-12-24", today).dueLabel, "Today");
    assert.equal(classifyTaskDue("2026-12-24", today).horizon, "week");
    assert.equal(classifyTaskDue("2026-12-25", today).dueLabel, "Tomorrow");
    assert.equal(classifyTaskDue("2026-12-26", today).dueTone, "warn");
    assert.equal(classifyTaskDue("2026-12-31", today).horizon, "week");
    assert.equal(classifyTaskDue("2027-01-10", today).horizon, "month");
    assert.equal(classifyTaskDue("2027-04-24", today).horizon, "later");
    assert.equal(classifyTaskDue("2027-04-24", today).dueLabel, "Apr 24, 2027");
    assert.equal(classifyTaskDue(null, today).horizon, "anytime");
    assert.equal(classifyTaskDue(null, today).dueLabel, "");
  });

  it("formats long plain-text details into readable lists, tags, links, and escapes XSS", () => {
    const raw = [
      "NEXT STEPS:",
      "1. [BY JAN 6] Confirm renewal at https://example.com/plan?x=1&y=2.",
      "2. [DONE Dec 21] Check `ctx_abc12345` & <script>alert(1)</script>.",
      "",
      "- Bullet item referencing tsk_xyz98765 and javascript:alert(2)",
    ].join("\n");
    const html = formatTaskDetailsHtml(raw);
    assert.match(html, /<div class="td-subhead">NEXT STEPS:<\/div>/);
    assert.match(html, /<ol class="td-list td-olist">/);
    assert.match(html, /<span class="td-tag td-tag-warn">BY JAN 6<\/span>/);
    assert.match(html, /<span class="td-tag td-tag-ok">DONE Dec 21<\/span>/);
    assert.match(html, /href="https:\/\/example\.com\/plan\?x=1&amp;y=2"/);
    assert.match(html, /<code class="td-id">tsk_xyz98765<\/code>/);
    assert.ok(!html.includes("<script>alert(1)</script>"), "raw script tag must be escaped");
    assert.ok(!html.includes('href="javascript:'), "javascript: URL must never be linkified");
  });

  it("formats waiting age concisely", () => {
    const nowMs = Date.parse("2026-12-24T12:00:00Z");
    assert.equal(formatWaitingAge("2026-12-24T02:00:00Z", nowMs), "today");
    assert.equal(formatWaitingAge("2026-12-21T12:00:00Z", nowMs), "3d");
    assert.equal(formatWaitingAge("2026-12-01T12:00:00Z", nowMs), "3w");
  });

  it("renders scannable Mine lens by default, keeps details in slide-over JSON, and emits valid client JS", () => {
    const site = siteFromConfig({ title: "Sam HQ", ownerName: "Sam", ownerHandle: "sam" });
    const tasks = [
      {
        id: "tsk_overdue1",
        project_slug: "alpha",
        title: "Overdue personal item",
        details: "Long checklist body that should stay inside the drawer </script><script>x()</script>",
        due_at: "2026-12-20",
        owner: "sam",
        priority: "high",
        status: "open",
        waiting_on: "",
        waiting_since: null,
        snoozed_until: null,
        is_snoozed: false,
        updated_at: "2026-12-24T00:00:00Z",
        updated_by: "Sam",
      },
      {
        id: "tsk_week1",
        project_slug: "alpha",
        title: "Due soon item",
        details: "",
        due_at: "2026-12-26",
        owner: "sam",
        priority: "normal",
        status: "open",
        waiting_on: "",
        waiting_since: null,
        snoozed_until: null,
        is_snoozed: false,
        updated_at: "2026-12-24T00:00:00Z",
        updated_by: "Sam",
      },
      {
        id: "tsk_agent1",
        project_slug: "ops",
        title: "Delegated agent ticket",
        details: "Agent owned details",
        due_at: "2026-12-28",
        owner: "claude",
        priority: "normal",
        status: "open",
        waiting_on: "",
        waiting_since: null,
        snoozed_until: null,
        is_snoozed: false,
        updated_at: "2026-12-24T00:00:00Z",
        updated_by: "Claude",
      },
      {
        id: "tsk_done1",
        project_slug: "alpha",
        title: "Already finished item",
        details: "",
        due_at: "2026-12-18",
        owner: "sam",
        priority: "normal",
        status: "done",
        waiting_on: "",
        waiting_since: null,
        snoozed_until: null,
        is_snoozed: false,
        updated_at: "2026-12-19T00:00:00Z",
        updated_by: "Sam",
      },
    ];

    const html = renderTasksPage({
      site,
      email: "sam@example.com",
      tasks,
      projects: [{ slug: "alpha", name: "Alpha" }],
      loopsAttentionCount: 2,
      nowIso: "2026-12-24T12:00:00Z",
    });

    // Subtab attention badge, Board subtab under Work, and lens counts
    assert.match(html, /href="\/loops"[^>]*>Loops<span class="st-badge">2<\/span>/);
    assert.match(html, /href="\/inbox"[^>]*data-section="Board"[^>]*>Board<\/a>/);
    assert.match(html, /data-view="mine"[^>]*>Mine <span class="tk-cnt">2<\/span>/);
    assert.match(html, /data-view="delegated"[^>]*>Delegated <span class="tk-cnt">1<\/span>/);
    assert.match(html, /data-view="done"[^>]*>Done <span class="tk-cnt">1<\/span>/);

    // Server-rendered Mine view groups overdue + week, excludes done & delegated rows, hides long details
    const groupsMatch = html.match(/<div class="tk-groups" id="tk-groups">([\s\S]*?)<\/div>\s*<div class="tk-kbd-bar"/);
    assert.ok(groupsMatch, "expected #tk-groups container");
    const groupsHtml = groupsMatch[1];
    assert.match(groupsHtml, /Overdue/);
    assert.match(groupsHtml, /Next 7 Days/);
    assert.match(groupsHtml, /Overdue personal item/);
    assert.match(groupsHtml, /Due soon item/);
    assert.ok(!groupsHtml.includes("Already finished item"), "done task must stay out of default Mine view");
    assert.ok(!groupsHtml.includes("Delegated agent ticket"), "delegated task must stay out of default Mine view");
    assert.ok(!groupsHtml.includes("Long checklist body"), "long details must not be dumped inline in list rows");

    // Drawer + safe JSON escaping
    assert.match(html, /id="tk-drawer"/);
    assert.ok(!html.includes("</script><script>x()</script>"), "JSON script payload must escape </script>");

    // Verify embedded client JS parses cleanly with zero syntax errors
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 2, "expected shared + tasks inline scripts");
    for (const src of scripts) {
      assert.doesNotThrow(() => new vm.Script(src), "inline script must have valid JS syntax");
    }

    // Delegated lens groups by owner
    const delHtml = renderTasksPage({
      site,
      email: "sam@example.com",
      tasks,
      nowIso: "2026-12-24T12:00:00Z",
      initialView: "delegated",
    });
    const delGroups = delHtml.match(/<div class="tk-groups" id="tk-groups">([\s\S]*?)<\/div>\s*<div class="tk-kbd-bar"/)[1];
    assert.match(delGroups, /Delegated agent ticket/);
    assert.match(delGroups, /data-group="owner:claude"/);
  });
});
