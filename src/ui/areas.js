// Life areas on the Overview: how each part of the owner's life is going, above the operational panels.
//
// An area is an ordinary memory at areas/<name>, so agents write it with hq_remember and the audit log
// keeps its history. No areas, no section. The README ("Life areas") documents the fields.

import { escapeHtml as esc } from "../security.js";
import { fmtShortDueDate, prettyTitle } from "./pins.js";

// `line` is the status as a small drawn line: rising, level, a planned gap, dipping, or too faint to tell.
const STATUS = {
  progressing: { label: "Progressing", tone: "good", line: "M2 12C9 12 11 8 15 7S22 2 30 2" },
  "on-track": { label: "On track", tone: "good", line: "M2 7H30" },
  paused: { label: "Paused on purpose", tone: "calm", line: "M2 7H11M21 7H30" },
  attention: { label: "Needs attention", tone: "warn", line: "M2 2C9 2 11 6 15 7S22 12 30 12" },
};
const NO_READ = { label: "No recent read", tone: "none", line: "M2 7H30" };
const DEFAULT_GOOD_DAYS = 14;

const tagValue = (m, name) => m.tags.find((t) => t.startsWith(`${name}:`))?.slice(name.length + 1) ?? "";

/** Task ids the areas point at, so the page can load just those. */
export function areaDecisionIds(memories) {
  return memories.map((m) => tagValue(m, "decision")).filter(Boolean);
}

/** The last day an area's read still counts as current (YYYY-MM-DD). */
function goodUntil(m) {
  // expires_at is free text, and one from before the last update is left over from the previous read.
  const [day] = /^\d{4}-\d{2}-\d{2}/.exec(m.expires_at ?? "") ?? [""];
  if (day >= m.last_verified_at.slice(0, 10)) return day;
  return new Date(Date.parse(m.last_verified_at) + DEFAULT_GOOD_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export function buildAreas({ memories = [], decisions = [], artifacts = [], nowIso }) {
  return memories
    .filter((m) => m.path.split("/").length === 2) // areas/home is an area; areas/home/boiler is a note about it
    .map((m) => {
      const [direction = "", latest = ""] = m.content.split("\n").map((s) => s.trim()).filter(Boolean);
      const status = STATUS[m.tags.find((t) => Object.hasOwn(STATUS, t))] ?? null;
      const until = goodUntil(m);
      const stale = until < nowIso.slice(0, 10);
      const dashboard = artifacts.find((a) => a.has_html && a.slug === tagValue(m, "dashboard"));
      const confirmed = fmtShortDueDate(m.last_verified_at);
      const pausedUntil = status === STATUS.paused && m.expires_at?.startsWith(until);
      return {
        name: m.title || prettyTitle(m.path.split("/")[1]),
        href: dashboard ? dashboard.html_url || `/artifacts/${dashboard.slug}` : "",
        status: (!stale && status) || NO_READ,
        statusLabel: stale || !status ? NO_READ.label : pausedUntil ? `Paused until ${fmtShortDueDate(until)}` : status.label,
        direction,
        latest,
        source: m.source,
        asOf: !stale ? confirmed : `${status ? `${status.label.toLowerCase()} ` : ""}as of ${confirmed}`,
        isPrivate: m.tags.includes("private"),
        decision: decisions.find((t) => t.id === tagValue(m, "decision")) ?? null,
      };
    });
}

/** The page in one sentence, from the statuses alone. */
function headline(areas) {
  const named = (status) => areas.filter((a) => a.status === status).map((a) => a.name);
  const attention = named(STATUS.attention);
  const unread = named(NO_READ);
  if (unread.length === areas.length) return ["No recent read on anything.", ""];
  return [
    attention.length ? `${attention.join(", ")} need${attention.length === 1 ? "s" : ""} attention.` : "Nothing needs attention.",
    unread.length ? `No recent read on ${unread.join(", ")}.` : "",
  ];
}

const hideable = (area, html, cls = "") =>
  area.isPrivate ? `<div class="area-private">${html}</div><p class="area-hidden ${cls}">Private</p>` : html;

export function renderAreas(areas) {
  if (!areas.length) return "";
  const [lead, aside] = headline(areas);
  const waiting = areas.filter((a) => a.decision);
  const hasPrivate = areas.some((a) => a.isPrivate);
  return `
  <section class="areas" id="hq-areas"${hasPrivate ? ` data-hide-private="1"` : ""} aria-label="Life areas">
    <div class="areas-head">
      <div>
        <h1>${esc(lead)}</h1>
        ${aside ? `<p>${esc(aside)}</p>` : ""}
      </div>
      ${hasPrivate ? `<button type="button" class="dock-eye" id="hq-private-toggle" aria-pressed="true" title="Reveal or hide private areas (hidden by default)">Show private</button>` : ""}
    </div>
    ${waiting.length ? `
    <div class="panel areas-ask">
      <h2>Needs you</h2>
      ${waiting.map((a) => `
      <div>${hideable(a, `<a href="/tasks#${esc(a.decision.id)}">${esc(a.decision.title)}</a>`)}
        <span>${esc(a.name)}${a.decision.due_at ? `, by ${esc(fmtShortDueDate(a.decision.due_at))}` : ""}</span>
      </div>`).join("")}
    </div>` : ""}
    <div>
      ${areas.map((a) => `
      <article class="area">
        <h3>${a.href ? `<a href="${esc(a.href)}">${esc(a.name)}</a>` : esc(a.name)}</h3>
        <p class="area-status ${a.status.tone}"><svg viewBox="0 0 32 14" width="32" height="14" aria-hidden="true"><path d="${a.status.line}"/></svg>${esc(a.statusLabel)}</p>
        ${hideable(a, `<p class="area-text">${esc(a.direction)}${a.latest ? `<small>${esc(a.latest)}</small>` : ""}</p>
        <p class="area-source"><span>${esc(a.source)}</span><i>, </i><span>${esc(a.asOf)}</span></p>`, "area-text")}
      </article>`).join("")}
    </div>
  </section>`;
}
