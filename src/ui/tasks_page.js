// Work -> Tasks page (/tasks): scannable, calm, Linear + Things 3 inspired task workspace
// with ownership/time-horizon grouping, instant filtering, optimistic triage + Undo,
// keyboard navigation, and a responsive slide-over detail drawer.
//
// Pure Web/ESM module (zero personal strings; Homeroom core compatible).

import { escapeHtml as esc } from "../security.js";
import { DEFAULT_SITE } from "./site.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_MS = 86_400_000;

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function parseYmdUtcMs(raw) {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return null;
  const y = Number(raw.slice(0, 4));
  const m = Number(raw.slice(5, 7));
  const d = Number(raw.slice(8, 10));
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, m - 1, d);
}

export function formatShortYmd(raw, refYear = null) {
  const ms = parseYmdUtcMs(raw);
  if (ms === null) return "";
  const dt = new Date(ms);
  const label = `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
  return refYear && dt.getUTCFullYear() !== refYear ? `${label}, ${dt.getUTCFullYear()}` : label;
}

export function classifyTaskDue(dueAt, todayYmd) {
  const dueMs = parseYmdUtcMs(dueAt);
  const todayMs = parseYmdUtcMs(todayYmd);
  if (dueMs === null || todayMs === null) {
    return { daysDelta: null, dueLabel: "", dueTone: "", horizon: "anytime" };
  }
  const days = Math.round((dueMs - todayMs) / DAY_MS);
  const dueDate = new Date(dueMs);
  const todayYear = new Date(todayMs).getUTCFullYear();
  const shortDate = formatShortYmd(dueAt, todayYear);
  const wd = WEEKDAYS[dueDate.getUTCDay()];

  if (days < 0) {
    return { daysDelta: days, dueLabel: `${shortDate} · ${-days}d late`, dueTone: "bad", horizon: "overdue" };
  }
  if (days === 0) {
    return { daysDelta: 0, dueLabel: "Today", dueTone: "warn", horizon: "week" };
  }
  if (days === 1) {
    return { daysDelta: 1, dueLabel: "Tomorrow", dueTone: "warn", horizon: "week" };
  }
  if (days <= 3) {
    return { daysDelta: days, dueLabel: `${wd} ${shortDate} · ${days}d`, dueTone: "warn", horizon: "week" };
  }
  if (days <= 7) {
    return { daysDelta: days, dueLabel: `${wd} ${shortDate} · ${days}d`, dueTone: "", horizon: "week" };
  }
  if (days <= 30) {
    return { daysDelta: days, dueLabel: `${shortDate} · ${days}d`, dueTone: "", horizon: "month" };
  }
  return { daysDelta: days, dueLabel: shortDate, dueTone: "muted", horizon: "later" };
}

export function formatWaitingAge(waitingSince, nowMs) {
  if (!waitingSince || !Number.isFinite(nowMs)) return "";
  const ms = Date.parse(waitingSince);
  if (!Number.isFinite(ms)) return "";
  const diffDays = Math.max(0, Math.floor((nowMs - ms) / DAY_MS));
  if (diffDays === 0) return "today";
  if (diffDays < 14) return `${diffDays}d`;
  return `${Math.floor(diffDays / 7)}w`;
}

function formatInlineText(rawText) {
  // Split around safe http(s) URLs first on raw text, escaping every segment so HTML injection is impossible.
  const urlRe = /https?:\/\/[^\s<>"'`)\]]+/g;
  let out = "";
  let last = 0;
  let match;
  while ((match = urlRe.exec(rawText)) !== null) {
    out += styleEscapedSegment(esc(rawText.slice(last, match.index)));
    let url = match[0];
    let trailing = "";
    while (url.length > 10 && /[.,;:!?)]$/.test(url)) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    const label = shortenUrlLabel(url);
    out += `<a class="td-link" href="${esc(url)}" target="_blank" rel="noreferrer">${esc(label)}</a>${styleEscapedSegment(esc(trailing))}`;
    last = match.index + match[0].length;
  }
  out += styleEscapedSegment(esc(rawText.slice(last)));
  return out;
}

function shortenUrlLabel(url) {
  try {
    const u = new URL(url);
    const host = u.host.replace(/^www\./, "");
    const path = u.pathname === "/" ? "" : u.pathname;
    const combined = host + path;
    return combined.length > 44 ? `${combined.slice(0, 42)}…` : combined;
  } catch {
    return url.length > 44 ? `${url.slice(0, 42)}…` : url;
  }
}

function styleEscapedSegment(escaped) {
  return escaped
    .replace(/`([^`\n]{1,90})`/g, `<code class="td-code">$1</code>`)
    .replace(/\[([^\[\]\n]{2,42})\]/g, (_, inner) => {
      const upper = inner.toUpperCase();
      const cls = upper.startsWith("DONE")
        ? "td-tag td-tag-ok"
        : upper.startsWith("BY ") || upper.startsWith("URGENT") || upper.startsWith("CRITICAL") || upper.startsWith("FLAG") || upper.startsWith("P0") || upper.startsWith("P1")
          ? "td-tag td-tag-warn"
          : "td-tag";
      return `<span class="${cls}">${inner}</span>`;
    })
    .replace(/\b((?:ctx|tsk|msg|mem|aud)_[A-Za-z0-9_-]{6,})\b/g, `<code class="td-id">$1</code>`);
}

export function formatTaskDetailsHtml(rawDetails) {
  const text = String(rawDetails ?? "").trim();
  if (!text) return "";
  const blocks = text.split(/\r?\n\s*\r?\n/);
  const parts = [];

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (!lines.length) continue;

    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      const isBullet = /^[-•*]\s+/.test(line);
      const isNum = /^\d+\.\s+/.test(line);

      if (isBullet) {
        const items = [];
        while (i < lines.length && /^[-•*]\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInlineText(lines[i].trim().replace(/^[-•*]\s+/, ""))}</li>`);
          i += 1;
        }
        parts.push(`<ul class="td-list">${items.join("")}</ul>`);
        continue;
      }

      if (isNum) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInlineText(lines[i].trim().replace(/^\d+\.\s+/, ""))}</li>`);
          i += 1;
        }
        parts.push(`<ol class="td-list td-olist">${items.join("")}</ol>`);
        continue;
      }

      if (line.endsWith(":") && line.length <= 76 && i + 1 < lines.length) {
        parts.push(`<div class="td-subhead">${formatInlineText(line)}</div>`);
        i += 1;
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        !/^[-•*]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim())
      ) {
        const cur = lines[i].trim();
        if (para.length > 0 && cur.endsWith(":") && cur.length <= 76 && i + 1 < lines.length) break;
        para.push(formatInlineText(cur));
        i += 1;
      }
      if (para.length) parts.push(`<p class="td-p">${para.join("<br>")}</p>`);
    }
  }
  return parts.join("");
}

export const TASKS_PAGE_CSS = `
.tk-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.tk-head-l { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.tk-summary { font-family: var(--font-mono); font-size: 12px; color: var(--fg-3); }
.tk-composer { background: var(--surface); border: 1px solid var(--line-strong); border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.tk-composer[hidden] { display: none; }
.tk-composer-top { display: flex; gap: 8px; align-items: center; }
.tk-composer-top input[name="title"] { flex: 1; font-size: 14px; font-weight: 500; padding: 9px 12px; }
.tk-composer-grid { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); }
.tk-controls { display: flex; flex-direction: column; gap: 10px; }
.tk-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.tk-lenses {
  display: inline-flex; align-items: center; gap: 2px; padding: 3px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px; flex-wrap: wrap;
}
.tk-lens {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 7px;
  border: 1px solid transparent; background: transparent; color: var(--fg-2);
  font-size: 12.5px; font-weight: 500; cursor: pointer; transition: background 120ms ease, color 120ms ease;
}
.tk-lens:hover { color: var(--fg); background: var(--surface-2); }
.tk-lens.active { color: var(--fg); background: var(--surface-2); border-color: var(--line-strong); }
.tk-cnt { font-family: var(--font-mono); font-size: 11px; color: var(--fg-3); }
.tk-lens.active .tk-cnt { color: var(--fg-2); }
.tk-search-wrap { position: relative; display: flex; align-items: center; min-width: 200px; flex: 0 1 260px; }
.tk-search-wrap input {
  width: 100%; padding: 6px 28px 6px 10px; font-size: 12.5px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
}
.tk-search-wrap input:focus { outline: none; border-color: var(--accent); }
.tk-search-kbd {
  position: absolute; right: 8px; font-family: var(--font-mono); font-size: 10.5px;
  color: var(--fg-3); pointer-events: none; padding: 1px 5px; border-radius: 4px;
  border: 1px solid var(--line); background: var(--surface-2);
}
.tk-projects { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.tk-pchip {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px;
  font-family: var(--font-mono); font-size: 11px; color: var(--fg-2);
  background: transparent; border: 1px solid var(--line); cursor: pointer;
}
.tk-pchip:hover { color: var(--fg); border-color: var(--line-strong); background: var(--surface); }
.tk-pchip.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, transparent); background: color-mix(in srgb, var(--accent) 10%, var(--surface)); }
.tk-groups { display: flex; flex-direction: column; gap: 18px; }
.tk-group { display: flex; flex-direction: column; gap: 7px; }
.tk-group-head {
  display: flex; align-items: center; gap: 8px; padding: 2px 4px; cursor: pointer; user-select: none;
  background: transparent; border: none; color: var(--fg-3); text-align: left; width: fit-content;
}
.tk-group-head:hover { color: var(--fg-2); }
.tk-gdot { width: 7px; height: 7px; border-radius: 50%; background: var(--fg-3); flex-shrink: 0; }
.tk-gdot.bad { background: var(--bad); }
.tk-gdot.warn { background: var(--warn); }
.tk-gdot.ok { background: var(--good); }
.tk-gdot.accent { background: var(--accent); }
.tk-glabel { font-family: var(--font-mono); font-size: 11px; font-weight: 500; letter-spacing: 0.09em; text-transform: uppercase; }
.tk-gcnt { font-family: var(--font-mono); font-size: 11px; opacity: 0.72; }
.tk-gchev { font-size: 10px; opacity: 0.65; transition: transform 140ms ease; }
.tk-group.collapsed .tk-gchev { transform: rotate(-90deg); }
.tk-group.collapsed .tk-list { display: none; }
.tk-list { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.tk-row {
  display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; align-items: center; gap: 10px;
  padding: 10px 14px; border-top: 1px solid var(--line); border-left: 2px solid transparent;
  cursor: pointer; transition: background 110ms ease, opacity 160ms ease;
}
.tk-row:first-child { border-top: none; }
.tk-row:hover { background: color-mix(in srgb, var(--surface-2) 68%, var(--surface)); }
.tk-row.is-focused { background: color-mix(in srgb, var(--accent) 8%, var(--surface)); }
.tk-row.is-selected { background: color-mix(in srgb, var(--accent) 12%, var(--surface)); border-left-color: var(--accent); }
.tk-row.prio-high { border-left-color: color-mix(in srgb, var(--bad) 75%, transparent); }
.tk-row.is-overdue { border-left-color: var(--bad); }
.tk-row.is-waiting:not(.prio-high):not(.is-overdue) { border-left-color: color-mix(in srgb, var(--warn) 65%, transparent); }
.tk-row.is-done { opacity: 0.66; }
.tk-row.is-kid { padding-left: 46px; }
.tk-fold { padding: 0 4px; border: none; background: transparent; color: var(--fg-3); font-size: 12px; line-height: 1; cursor: pointer; flex-shrink: 0; }
.tk-fold[aria-expanded="false"] { transform: rotate(-90deg); }
.tk-progress { display: inline-flex; align-items: center; gap: 6px; }
.tk-progress progress { width: 64px; height: 5px; accent-color: var(--good); }
.tk-row.is-done .tk-title { text-decoration: line-through; color: var(--fg-2); }
.tk-check {
  width: 18px; height: 18px; padding: 0; border-radius: 50%;
  border: 1.5px solid var(--line-strong); background: transparent; color: transparent;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  flex-shrink: 0; transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
}
.tk-check:hover { border-color: var(--good); color: var(--good); background: color-mix(in srgb, var(--good) 12%, transparent); }
.tk-check.checked { border-color: var(--good); background: var(--good); color: #08120E; }
.tk-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.tk-title-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.tk-pdot { width: 6px; height: 6px; border-radius: 50%; background: var(--bad); flex-shrink: 0; }
.tk-title {
  font-size: 13.5px; font-weight: 500; color: var(--fg); line-height: 1.35;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tk-ico { color: var(--fg-3); flex-shrink: 0; display: inline-flex; align-items: center; opacity: 0.78; }
.tk-sub {
  font-size: 12px; color: var(--fg-2); display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tk-wait { color: var(--warn); }
.tk-claim { color: var(--good); font-family: var(--font-mono); font-size: 11px; }
.tk-snooze-note { color: var(--fg-3); font-family: var(--font-mono); font-size: 11px; }
.tk-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.tk-quick {
  opacity: 0; pointer-events: none; transition: opacity 110ms ease;
  padding: 2px 7px; font-family: var(--font-mono); font-size: 10.5px; border-radius: 6px;
  color: var(--fg-2); background: var(--surface-2); border: 1px solid var(--line-strong);
}
.tk-row:hover .tk-quick, .tk-row:focus-within .tk-quick { opacity: 1; pointer-events: auto; }
.tk-quick:hover { color: var(--fg); border-color: var(--accent); }
.tk-proj {
  font-family: var(--font-mono); font-size: 11px; color: var(--fg-3); padding: 1px 7px;
  border-radius: 999px; border: 1px solid var(--line); background: transparent; cursor: pointer;
}
.tk-proj:hover { color: var(--fg); border-color: var(--line-strong); }
.tk-owner {
  font-family: var(--font-mono); font-size: 11px; color: var(--accent); padding: 1px 7px;
  border-radius: 999px; background: color-mix(in srgb, var(--accent) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent);
}
.tk-due { font-family: var(--font-mono); font-size: 11.5px; color: var(--fg-2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.tk-due.bad { color: var(--bad); font-weight: 500; }
.tk-due.warn { color: var(--warn); font-weight: 500; }
.tk-due.muted { color: var(--fg-3); }
.tk-empty { padding: 28px 20px; text-align: center; color: var(--fg-2); background: var(--surface); border: 1px dashed var(--line-strong); border-radius: 12px; }
.tk-kbd-bar { font-family: var(--font-mono); font-size: 11px; color: var(--fg-3); display: flex; gap: 14px; flex-wrap: wrap; align-items: center; }
.tk-kbd-bar kbd {
  font-family: var(--font-mono); font-size: 10.5px; padding: 1px 5px; border-radius: 4px;
  background: var(--surface); border: 1px solid var(--line-strong); color: var(--fg-2);
}
.tk-backdrop {
  position: fixed; inset: 0; background: rgba(4, 6, 10, 0.45); backdrop-filter: blur(2px);
  z-index: 55; opacity: 0; pointer-events: none; transition: opacity 150ms ease;
}
.tk-backdrop.open { opacity: 1; pointer-events: auto; }
.tk-drawer {
  position: fixed; top: 0; right: 0; bottom: 0; width: min(520px, 100vw);
  background: var(--surface); border-left: 1px solid var(--line-strong);
  box-shadow: -16px 0 48px rgba(0, 0, 0, 0.45); z-index: 60;
  display: flex; flex-direction: column;
  transform: translateX(100%); transition: transform 170ms cubic-bezier(0.16, 1, 0.3, 1);
}
.tk-drawer.open { transform: translateX(0); }
.tk-drawer-head {
  display: flex; justify-content: space-between; align-items: center; gap: 8px;
  padding: 13px 18px; border-bottom: 1px solid var(--line); flex-shrink: 0; flex-wrap: wrap;
}
.tk-drawer-body { padding: 18px 20px 32px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 16px; }
.tk-drawer-title { margin: 0; font-family: var(--font-display); font-size: 19px; font-weight: 500; line-height: 1.3; color: var(--fg); }
.tk-triage { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.tk-triage button { font-size: 11.5px; padding: 4px 10px; }
.tk-props {
  display: grid; grid-template-columns: 98px minmax(0, 1fr); gap: 7px 12px;
  padding: 12px 14px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--line);
  font-size: 12.5px;
}
.tk-prop-k { font-family: var(--font-mono); font-size: 11px; color: var(--fg-3); text-transform: uppercase; letter-spacing: 0.06em; padding-top: 1px; }
.tk-prop-v { color: var(--fg); min-width: 0; word-break: break-word; }
.tk-notes-box { display: flex; flex-direction: column; gap: 8px; }
.tk-notes { font-size: 13.5px; line-height: 1.65; color: var(--fg); display: flex; flex-direction: column; gap: 10px; }
.td-p { margin: 0; }
.td-subhead { font-family: var(--font-mono); font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--fg-2); margin-top: 4px; }
.td-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.td-list li { padding-left: 2px; }
.td-tag {
  display: inline-block; font-family: var(--font-mono); font-size: 10.5px; font-weight: 500;
  padding: 1px 6px; border-radius: 5px; background: var(--surface-2); border: 1px solid var(--line-strong);
  color: var(--fg-2); vertical-align: 1px;
}
.td-tag-ok { color: var(--good); border-color: color-mix(in srgb, var(--good) 40%, transparent); background: color-mix(in srgb, var(--good) 10%, transparent); }
.td-tag-warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); }
.td-code, .td-id { font-family: var(--font-mono); font-size: 11.5px; padding: 1px 5px; border-radius: 4px; background: var(--surface-2); border: 1px solid var(--line); }
.td-id { color: var(--fg-2); }
.td-link { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; word-break: break-all; }
.tk-drawer-foot { margin-top: auto; padding-top: 12px; border-top: 1px solid var(--line); font-family: var(--font-mono); font-size: 11px; color: var(--fg-3); display: flex; flex-direction: column; gap: 3px; }
.tk-undo-toast {
  position: fixed; bottom: 20px; right: 20px; z-index: 80;
  display: none; align-items: center; gap: 10px; padding: 10px 14px;
  border-radius: 10px; background: var(--surface-2); border: 1px solid var(--line-strong);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4); font-size: 13px; color: var(--fg);
}
.tk-undo-toast.show { display: flex; }
@media (max-width: 720px) {
  .tk-row { grid-template-columns: 28px minmax(0, 1fr); align-items: start; padding: 12px; }
  .tk-title { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .tk-right { grid-column: 2; justify-content: flex-start; flex-wrap: wrap; margin-top: 4px; }
  .tk-quick { display: none; }
  .tk-search-wrap { flex: 1 1 100%; }
}
@media (pointer: coarse) {
  .tk-kbd-bar, .tk-search-kbd { display: none; }
  .tk-check { width: 22px; height: 22px; }
}
`;

const CHECK_SVG = `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`;
const NOTE_SVG = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><line x1="2.5" y1="4.5" x2="13.5" y2="4.5"/><line x1="2.5" y1="8" x2="11.5" y2="8"/><line x1="2.5" y1="11.5" x2="8.5" y2="11.5"/></svg>`;
const RECUR_SVG = `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 5.5A5 5 0 0 0 3.7 4.7"/><polyline points="12.5 2.5 12.5 5.5 9.5 5.5"/><path d="M3.5 10.5A5 5 0 0 0 12.3 11.3"/><polyline points="3.5 13.5 3.5 10.5 6.5 10.5"/></svg>`;

function isClosedTask(t) {
  return t.status === "done" || t.status === "cancelled";
}

function isBacklogTask(t) {
  return t.status === "backlog";
}

function isWaitingTask(t) {
  return !isClosedTask(t) && !isBacklogTask(t) && (t.status === "waiting" || Boolean((t.waiting_on || "").trim()));
}

function isSnoozedTask(t) {
  return !isClosedTask(t) && !isBacklogTask(t) && Boolean(t.is_snoozed);
}

function countLenses(tasks, ownerHandle) {
  const counts = { mine: 0, waiting: 0, delegated: 0, active: 0, backlog: 0, snoozed: 0, done: 0 };
  for (const t of tasks) {
    if (isClosedTask(t)) {
      counts.done += 1;
      continue;
    }
    if (isBacklogTask(t)) {
      counts.backlog += 1;
      continue;
    }
    if (isSnoozedTask(t)) {
      counts.snoozed += 1;
      continue;
    }
    counts.active += 1;
    if ((t.owner || "").toLowerCase() === ownerHandle) counts.mine += 1;
    else counts.delegated += 1;
    if (isWaitingTask(t)) counts.waiting += 1;
  }
  return counts;
}

function filterTasksByLens(tasks, view, ownerHandle, projectFilter) {
  return tasks.filter((t) => {
    if (projectFilter === "__none__" && t.project_slug) return false;
    if (projectFilter && projectFilter !== "__none__" && t.project_slug !== projectFilter) return false;
    if (view === "done") return isClosedTask(t);
    if (view === "backlog") return isBacklogTask(t);
    if (view === "snoozed") return isSnoozedTask(t);
    if (isClosedTask(t) || isBacklogTask(t) || isSnoozedTask(t)) return false;
    if (view === "mine") return (t.owner || "").toLowerCase() === ownerHandle;
    if (view === "waiting") return isWaitingTask(t);
    if (view === "delegated") return (t.owner || "").toLowerCase() !== ownerHandle;
    return true;
  });
}

function renderServerRow(t, { ownerHandle, todayYmd, nowMs }) {
  const closed = isClosedTask(t);
  const waiting = isWaitingTask(t);
  const due = closed ? { dueLabel: formatShortYmd(t.due_at), dueTone: "muted", horizon: "done" } : classifyTaskDue(t.due_at, todayYmd);
  const isOwner = (t.owner || "").toLowerCase() === ownerHandle;
  const rowCls = [
    "tk-row",
    !closed && t.priority === "high" ? "prio-high" : "",
    !closed && due.horizon === "overdue" ? "is-overdue" : "",
    waiting ? "is-waiting" : "",
    closed ? "is-done" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const subBits = [];
  if (waiting && t.waiting_on) {
    const age = formatWaitingAge(t.waiting_since, nowMs);
    subBits.push(`<span class="tk-wait">Waiting on ${esc(t.waiting_on)}${age ? ` · ${esc(age)}` : ""}</span>`);
  } else if (waiting) {
    subBits.push(`<span class="tk-wait">Waiting</span>`);
  }
  if (t.active_claim) {
    subBits.push(`<span class="tk-claim">Claimed by ${esc(t.active_claim.owner_actor)}</span>`);
  }
  if (t.is_snoozed && t.snoozed_until) {
    subBits.push(`<span class="tk-snooze-note">Snoozed until ${esc(formatShortYmd(t.snoozed_until) || t.snoozed_until)}</span>`);
  }

  return `
    <div class="${rowCls}" data-task-id="${esc(t.id)}" role="button" tabindex="0">
      <button type="button" class="tk-check${closed ? " checked" : ""}" data-action="toggle-done" data-id="${esc(t.id)}" aria-label="${closed ? "Reopen task" : "Mark task done"}" title="${closed ? "Reopen" : "Mark done"}">${CHECK_SVG}</button>
      <div class="tk-main">
        <div class="tk-title-line">
          ${!closed && t.priority === "high" ? `<span class="tk-pdot" title="High priority"></span>` : ""}
          <span class="tk-title">${esc(t.title)}</span>
          ${t.details ? `<span class="tk-ico" title="Has details">${NOTE_SVG}</span>` : ""}
          ${t.recurrence_note ? `<span class="tk-ico" title="Recurring: ${esc(t.recurrence_note)}">${RECUR_SVG}</span>` : ""}
        </div>
        ${subBits.length ? `<div class="tk-sub">${subBits.join("")}</div>` : ""}
      </div>
      <div class="tk-right">
        ${!closed && !isBacklogTask(t) ? `<button type="button" class="tk-quick" data-action="snooze-3d" data-id="${esc(t.id)}" title="Snooze 3 days">+3d</button>` : ""}
        ${t.project_slug ? `<button type="button" class="tk-proj" data-action="filter-project" data-project="${esc(t.project_slug)}">/${esc(t.project_slug)}</button>` : ""}
        ${!isOwner && t.owner ? `<span class="tk-owner">${esc(t.owner)}</span>` : ""}
        ${due.dueLabel ? `<span class="tk-due ${esc(due.dueTone)}">${esc(due.dueLabel)}</span>` : ""}
      </div>
    </div>`;
}

function buildServerGroups(items, view, { ownerHandle, todayYmd, nowMs }) {
  if (!items.length) {
    return `<div class="tk-empty">No tasks in this view. Press <kbd>n</kbd> or click <strong>+ New task</strong> to add one.</div>`;
  }
  if (view === "done") {
    const sorted = [...items].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    return `<section class="tk-group" data-group="done">
      <button type="button" class="tk-group-head" data-toggle-group="done"><span class="tk-gchev">▾</span><span class="tk-gdot ok"></span><span class="tk-glabel">Completed &amp; Cancelled</span><span class="tk-gcnt">${sorted.length}</span></button>
      <div class="tk-list">${sorted.map((t) => renderServerRow(t, { ownerHandle, todayYmd, nowMs })).join("")}</div>
    </section>`;
  }
  if (view === "delegated") {
    const byOwner = new Map();
    for (const t of items) {
      const k = (t.owner || "unassigned").toLowerCase();
      if (!byOwner.has(k)) byOwner.set(k, []);
      byOwner.get(k).push(t);
    }
    return [...byOwner.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(
        ([owner, list]) => `<section class="tk-group" data-group="owner:${esc(owner)}">
        <button type="button" class="tk-group-head" data-toggle-group="owner:${esc(owner)}"><span class="tk-gchev">▾</span><span class="tk-gdot accent"></span><span class="tk-glabel">${esc(owner)}</span><span class="tk-gcnt">${list.length}</span></button>
        <div class="tk-list">${list.map((t) => renderServerRow(t, { ownerHandle, todayYmd, nowMs })).join("")}</div>
      </section>`,
      )
      .join("");
  }
  if (view === "waiting" || view === "snoozed" || view === "backlog") {
    const label = view === "waiting" ? "Waiting on others" : view === "snoozed" ? "Snoozed" : "Backlog";
    const tone = view === "waiting" ? "warn" : "";
    return `<section class="tk-group" data-group="${view}">
      <button type="button" class="tk-group-head" data-toggle-group="${view}"><span class="tk-gchev">▾</span><span class="tk-gdot ${tone}"></span><span class="tk-glabel">${label}</span><span class="tk-gcnt">${items.length}</span></button>
      <div class="tk-list">${items.map((t) => renderServerRow(t, { ownerHandle, todayYmd, nowMs })).join("")}</div>
    </section>`;
  }

  const buckets = [
    { key: "overdue", label: "Overdue", tone: "bad", items: [] },
    { key: "week", label: "Next 7 Days", tone: "warn", items: [] },
    { key: "month", label: "This Month", tone: "", items: [] },
    { key: "later", label: "Later", tone: "", items: [] },
    { key: "anytime", label: "Anytime", tone: "", items: [] },
  ];
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  for (const t of items) {
    const { horizon } = classifyTaskDue(t.due_at, todayYmd);
    byKey.get(horizon).items.push(t);
  }
  return buckets
    .filter((b) => b.items.length > 0)
    .map(
      (b) => `<section class="tk-group" data-group="${b.key}">
      <button type="button" class="tk-group-head" data-toggle-group="${b.key}"><span class="tk-gchev">▾</span><span class="tk-gdot ${b.tone}"></span><span class="tk-glabel">${b.label}</span><span class="tk-gcnt">${b.items.length}</span></button>
      <div class="tk-list">${b.items.map((t) => renderServerRow(t, { ownerHandle, todayYmd, nowMs })).join("")}</div>
    </section>`,
    )
    .join("");
}

function buildTasksClientScript() {
  return `<script>
(function(){
  const rawEl = document.getElementById('hq-tasks-data');
  if (!rawEl) return;
  let BOOT;
  try { BOOT = JSON.parse(rawEl.textContent || '{}'); } catch { return; }

  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const DAY_MS = 86400000;
  const CHECK_SVG = '${CHECK_SVG}';
  const NOTE_SVG = '${NOTE_SVG}';
  const RECUR_SVG = '${RECUR_SVG}';

  const state = {
    tasks: Array.isArray(BOOT.tasks) ? BOOT.tasks : [],
    projects: Array.isArray(BOOT.projects) ? BOOT.projects : [],
    ownerHandle: (BOOT.ownerHandle || 'owner').toLowerCase(),
    todayYmd: BOOT.todayYmd || new Date().toISOString().slice(0, 10),
    nowMs: Date.parse(BOOT.nowIso || new Date().toISOString()) || Date.now(),
    view: BOOT.initialView || 'mine',
    project: BOOT.initialProject || '',
    query: BOOT.initialQuery || '',
    selectedId: null,
    focusedId: null,
    editMode: false,
    collapsed: new Set(),
  };

  try {
    const saved = JSON.parse(sessionStorage.getItem('hq_tasks_collapsed') || '[]');
    if (Array.isArray(saved)) saved.forEach((k) => state.collapsed.add(k));
  } catch {}

  const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const isClosed = (t) => t.status === 'done' || t.status === 'cancelled';
  const isBacklog = (t) => t.status === 'backlog';
  const isWaiting = (t) => !isClosed(t) && !isBacklog(t) && (t.status === 'waiting' || Boolean((t.waiting_on || '').trim()));
  const isSnoozed = (t) => !isClosed(t) && !isBacklog(t) && Boolean(t.is_snoozed);

  function parseYmd(raw) {
    if (typeof raw !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}/.test(raw)) return null;
    const y = Number(raw.slice(0, 4)), m = Number(raw.slice(5, 7)), d = Number(raw.slice(8, 10));
    return y && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? Date.UTC(y, m - 1, d) : null;
  }

  function addDaysYmd(ymd, n) {
    const ms = parseYmd(ymd) ?? Date.now();
    return new Date(ms + n * DAY_MS).toISOString().slice(0, 10);
  }

  function fmtShort(raw, refYear) {
    const ms = parseYmd(raw);
    if (ms === null) return '';
    const dt = new Date(ms);
    const lbl = MONTHS[dt.getUTCMonth()] + ' ' + dt.getUTCDate();
    return refYear && dt.getUTCFullYear() !== refYear ? lbl + ', ' + dt.getUTCFullYear() : lbl;
  }

  function classifyDue(dueAt) {
    const dueMs = parseYmd(dueAt), todayMs = parseYmd(state.todayYmd);
    if (dueMs === null || todayMs === null) return { daysDelta: null, dueLabel: '', dueTone: '', horizon: 'anytime' };
    const days = Math.round((dueMs - todayMs) / DAY_MS);
    const dt = new Date(dueMs);
    const shortDate = fmtShort(dueAt, new Date(todayMs).getUTCFullYear());
    const wd = WEEKDAYS[dt.getUTCDay()];
    if (days < 0) return { daysDelta: days, dueLabel: shortDate + ' · ' + (-days) + 'd late', dueTone: 'bad', horizon: 'overdue' };
    if (days === 0) return { daysDelta: 0, dueLabel: 'Today', dueTone: 'warn', horizon: 'week' };
    if (days === 1) return { daysDelta: 1, dueLabel: 'Tomorrow', dueTone: 'warn', horizon: 'week' };
    if (days <= 3) return { daysDelta: days, dueLabel: wd + ' ' + shortDate + ' · ' + days + 'd', dueTone: 'warn', horizon: 'week' };
    if (days <= 7) return { daysDelta: days, dueLabel: wd + ' ' + shortDate + ' · ' + days + 'd', dueTone: '', horizon: 'week' };
    if (days <= 30) return { daysDelta: days, dueLabel: shortDate + ' · ' + days + 'd', dueTone: '', horizon: 'month' };
    return { daysDelta: days, dueLabel: shortDate, dueTone: 'muted', horizon: 'later' };
  }

  function waitingAge(since) {
    if (!since) return '';
    const ms = Date.parse(since);
    if (!Number.isFinite(ms)) return '';
    const d = Math.max(0, Math.floor((state.nowMs - ms) / DAY_MS));
    return d === 0 ? 'today' : d < 14 ? d + 'd' : Math.floor(d / 7) + 'w';
  }

  function shortenUrl(u) {
    try {
      const p = new URL(u);
      const s = p.host.replace(/^www\\./, '') + (p.pathname === '/' ? '' : p.pathname);
      return s.length > 44 ? s.slice(0, 42) + '…' : s;
    } catch { return u.length > 44 ? u.slice(0, 42) + '…' : u; }
  }

  function styleSeg(escaped) {
    return escaped
      .replace(/\`([^\`\\n]{1,90})\`/g, '<code class="td-code">$1</code>')
      .replace(/\\[([^\\[\\]\\n]{2,42})\\]/g, (_, inner) => {
        const up = inner.toUpperCase();
        const cls = up.startsWith('DONE') ? 'td-tag td-tag-ok'
          : (up.startsWith('BY ') || up.startsWith('URGENT') || up.startsWith('CRITICAL') || up.startsWith('FLAG') || up.startsWith('P0') || up.startsWith('P1'))
            ? 'td-tag td-tag-warn' : 'td-tag';
        return '<span class="' + cls + '">' + inner + '</span>';
      })
      .replace(/\\b((?:ctx|tsk|msg|mem|aud)_[A-Za-z0-9_-]{6,})\\b/g, '<code class="td-id">$1</code>');
  }

  function fmtInline(raw) {
    const re = /https?:\\/\\/[^\\s<>"'\`)\\]]+/g;
    let out = '', last = 0, m;
    while ((m = re.exec(raw)) !== null) {
      out += styleSeg(escHtml(raw.slice(last, m.index)));
      let url = m[0], trail = '';
      while (url.length > 10 && /[.,;:!?)]$/.test(url)) { trail = url.slice(-1) + trail; url = url.slice(0, -1); }
      out += '<a class="td-link" href="' + escHtml(url) + '" target="_blank" rel="noreferrer">' + escHtml(shortenUrl(url)) + '</a>' + styleSeg(escHtml(trail));
      last = m.index + m[0].length;
    }
    return out + styleSeg(escHtml(raw.slice(last)));
  }

  function fmtDetails(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const blocks = text.split(/\\r?\\n\\s*\\r?\\n/);
    const parts = [];
    for (const blk of blocks) {
      const lines = blk.split(/\\r?\\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
      let i = 0;
      while (i < lines.length) {
        const line = lines[i].trim();
        if (/^[-•*]\\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^[-•*]\\s+/.test(lines[i].trim())) {
            items.push('<li>' + fmtInline(lines[i].trim().replace(/^[-•*]\\s+/, '')) + '</li>');
            i++;
          }
          parts.push('<ul class="td-list">' + items.join('') + '</ul>');
          continue;
        }
        if (/^\\d+\\.\\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\\d+\\.\\s+/.test(lines[i].trim())) {
            items.push('<li>' + fmtInline(lines[i].trim().replace(/^\\d+\\.\\s+/, '')) + '</li>');
            i++;
          }
          parts.push('<ol class="td-list td-olist">' + items.join('') + '</ol>');
          continue;
        }
        if (line.endsWith(':') && line.length <= 76 && i + 1 < lines.length) {
          parts.push('<div class="td-subhead">' + fmtInline(line) + '</div>');
          i++;
          continue;
        }
        const para = [];
        while (i < lines.length && !/^[-•*]\\s+/.test(lines[i].trim()) && !/^\\d+\\.\\s+/.test(lines[i].trim())) {
          const cur = lines[i].trim();
          if (para.length > 0 && cur.endsWith(':') && cur.length <= 76 && i + 1 < lines.length) break;
          para.push(fmtInline(cur));
          i++;
        }
        if (para.length) parts.push('<p class="td-p">' + para.join('<br>') + '</p>');
      }
    }
    return parts.join('');
  }

  function sortActive(a, b) {
    const ad = a.due_at || '', bd = b.due_at || '';
    if (Boolean(ad) !== Boolean(bd)) return ad ? -1 : 1;
    if (ad && bd && ad !== bd) return ad.localeCompare(bd);
    const pr = { high: 0, normal: 1, low: 2 };
    const pa = pr[a.priority] ?? 1, pb = pr[b.priority] ?? 1;
    if (pa !== pb) return pa - pb;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  }

  function getCounts() {
    const c = { mine: 0, waiting: 0, delegated: 0, active: 0, backlog: 0, snoozed: 0, done: 0 };
    for (const t of state.tasks) {
      if (isClosed(t)) { c.done++; continue; }
      if (isBacklog(t)) { c.backlog++; continue; }
      if (isSnoozed(t)) { c.snoozed++; continue; }
      c.active++;
      if ((t.owner || '').toLowerCase() === state.ownerHandle) c.mine++; else c.delegated++;
      if (isWaiting(t)) c.waiting++;
    }
    return c;
  }

  function getVisibleTasks() {
    const q = state.query.trim().toLowerCase();
    const list = state.tasks.filter((t) => {
      if (state.project === '__none__' && t.project_slug) return false;
      if (state.project && state.project !== '__none__' && t.project_slug !== state.project) return false;
      if (state.view === 'done') { if (!isClosed(t)) return false; }
      else if (state.view === 'backlog') { if (!isBacklog(t)) return false; }
      else if (state.view === 'snoozed') { if (!isSnoozed(t)) return false; }
      else {
        if (isClosed(t) || isBacklog(t) || isSnoozed(t)) return false;
        if (state.view === 'mine' && (t.owner || '').toLowerCase() !== state.ownerHandle) return false;
        if (state.view === 'waiting' && !isWaiting(t)) return false;
        if (state.view === 'delegated' && (t.owner || '').toLowerCase() === state.ownerHandle) return false;
      }
      if (q) {
        const hay = [t.title, t.details, t.project_slug, t.owner, t.waiting_on, t.source].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return state.view === 'done'
      ? list.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
      : list.sort(sortActive);
  }

  // Subtasks go under their parent when both are in view. A family sits where its most urgent member would.
  function families(list) {
    const byId = new Map(list.map((t) => [t.id, t]));
    const fams = new Map();
    list.forEach((t) => {
      const p = byId.get(t.parent_id);
      const head = p && !p.parent_id ? p : t;
      if (!fams.has(head.id)) fams.set(head.id, { t: head, kids: [], due: t.due_at });
      if (head !== t) fams.get(head.id).kids.push(t);
    });
    return [...fams.values()];
  }

  const isFolded = (id) => state.collapsed.has('sub:' + id);
  const rowsOf = (f) => isFolded(f.t.id) ? [f.t] : [f.t, ...f.kids];

  function sections(visible) {
    if (state.view === 'done') return [['done', 'Completed & Cancelled', 'ok', families(visible)]];
    if (state.view === 'waiting') return [['waiting', 'Waiting on others', 'warn', families(visible)]];
    if (state.view === 'backlog') return [['backlog', 'Backlog', '', families(visible)]];
    if (state.view === 'snoozed') return [['snoozed', 'Snoozed', '', families(visible)]];
    if (state.view === 'delegated') {
      const byOwner = new Map();
      visible.forEach((t) => { const k = (t.owner || 'unassigned').toLowerCase(); if (!byOwner.has(k)) byOwner.set(k, []); byOwner.get(k).push(t); });
      return [...byOwner.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .map(([owner, list]) => ['owner:' + owner, owner, 'accent', families(list)]);
    }
    const map = { overdue: [], week: [], month: [], later: [], anytime: [] };
    families(visible).forEach((f) => map[classifyDue(f.due).horizon].push(f));
    return [
      ['overdue', 'Overdue', 'bad', map.overdue],
      ['week', 'Next 7 Days', 'warn', map.week],
      ['month', 'This Month', '', map.month],
      ['later', 'Later', '', map.later],
      ['anytime', 'Anytime', '', map.anytime],
    ].filter((x) => x[3].length);
  }

  function getOrderedIds(visible) {
    return sections(visible).flatMap((x) => x[3]).flatMap(rowsOf).map((t) => t.id);
  }

  const subtasksOf = (id) => state.tasks.filter((x) => x.parent_id === id && x.status !== 'cancelled');

  function renderRow(t, fam) {
    const isKid = Boolean(fam) && fam.t !== t;
    const closed = isClosed(t);
    const waiting = isWaiting(t);
    const due = closed ? { dueLabel: fmtShort(t.due_at), dueTone: 'muted', horizon: 'done' } : classifyDue(t.due_at);
    const isOwner = (t.owner || '').toLowerCase() === state.ownerHandle;
    const cls = [
      'tk-row',
      !closed && t.priority === 'high' ? 'prio-high' : '',
      !closed && due.horizon === 'overdue' ? 'is-overdue' : '',
      waiting ? 'is-waiting' : '',
      closed ? 'is-done' : '',
      isKid ? 'is-kid' : '',
      state.selectedId === t.id ? 'is-selected' : '',
      state.focusedId === t.id ? 'is-focused' : '',
    ].filter(Boolean).join(' ');

    const subs = [];
    const all = subtasksOf(t.id);
    if (all.length) {
      const done = all.filter(isClosed).length;
      subs.push('<span class="tk-progress"><progress max="' + all.length + '" value="' + done + '"></progress>' + done + ' of ' + all.length + ' done</span>');
    }
    const parent = !isKid && t.parent_id ? state.tasks.find((x) => x.id === t.parent_id) : null;
    if (parent) subs.push('<span class="tk-parent">in ' + escHtml(parent.title) + '</span>');
    if (waiting && t.waiting_on) {
      const age = waitingAge(t.waiting_since);
      subs.push('<span class="tk-wait">Waiting on ' + escHtml(t.waiting_on) + (age ? ' · ' + escHtml(age) : '') + '</span>');
    } else if (waiting) {
      subs.push('<span class="tk-wait">Waiting</span>');
    }
    if (t.active_claim) subs.push('<span class="tk-claim">Claimed by ' + escHtml(t.active_claim.owner_actor) + '</span>');
    if (t.is_snoozed && t.snoozed_until) subs.push('<span class="tk-snooze-note">Snoozed until ' + escHtml(fmtShort(t.snoozed_until) || t.snoozed_until) + '</span>');

    return '<div class="' + cls + '" data-task-id="' + escHtml(t.id) + '" role="button" tabindex="0">'
      + '<button type="button" class="tk-check' + (closed ? ' checked' : '') + '" data-action="toggle-done" data-id="' + escHtml(t.id) + '" aria-label="' + (closed ? 'Reopen task' : 'Mark task done') + '" title="' + (closed ? 'Reopen' : 'Mark done') + '">' + CHECK_SVG + '</button>'
      + '<div class="tk-main">'
      + '<div class="tk-title-line">'
      + (fam && !isKid && fam.kids.length ? '<button type="button" class="tk-fold" data-action="fold" data-id="' + escHtml(t.id) + '" aria-expanded="' + !isFolded(t.id) + '" aria-label="Subtasks">▾</button>' : '')
      + (!closed && t.priority === 'high' ? '<span class="tk-pdot" title="High priority"></span>' : '')
      + '<span class="tk-title">' + escHtml(t.title) + '</span>'
      + (t.details ? '<span class="tk-ico" title="Has details">' + NOTE_SVG + '</span>' : '')
      + (t.recurrence_note ? '<span class="tk-ico" title="Recurring: ' + escHtml(t.recurrence_note) + '">' + RECUR_SVG + '</span>' : '')
      + '</div>'
      + (subs.length ? '<div class="tk-sub">' + subs.join('') + '</div>' : '')
      + '</div>'
      + '<div class="tk-right">'
      + (isBacklog(t) ? '<button type="button" class="tk-quick" data-action="queue" data-id="' + escHtml(t.id) + '">Move to queue</button>' : '')
      + (!closed && !isBacklog(t) ? '<button type="button" class="tk-quick" data-action="snooze-3d" data-id="' + escHtml(t.id) + '" title="Snooze 3 days">+3d</button>' : '')
      + (t.project_slug ? '<button type="button" class="tk-proj" data-action="filter-project" data-project="' + escHtml(t.project_slug) + '">/' + escHtml(t.project_slug) + '</button>' : '')
      + (!isOwner && t.owner ? '<span class="tk-owner">' + escHtml(t.owner) + '</span>' : '')
      + (due.dueLabel ? '<span class="tk-due ' + escHtml(due.dueTone) + '">' + escHtml(due.dueLabel) + '</span>' : '')
      + '</div></div>';
  }

  function renderGroups(visible) {
    const host = document.getElementById('tk-groups');
    if (!host) return;
    if (!visible.length) {
      const msg = state.query || state.project
        ? 'No tasks match your current filters. <button type="button" class="btn" id="tk-clear-filters" style="margin-left:8px">Clear filters</button>'
        : 'All clear here. Press <kbd>n</kbd> or click <strong>+ New task</strong> to add one.';
      host.innerHTML = '<div class="tk-empty">' + msg + '</div>';
      const clr = document.getElementById('tk-clear-filters');
      if (clr) clr.addEventListener('click', () => { state.project = ''; state.query = ''; const si = document.getElementById('tk-search'); if (si) si.value = ''; syncUrl(); renderAll(); });
      return;
    }
    const section = (key, label, tone, list) => {
      const col = state.collapsed.has(key) ? ' collapsed' : '';
      return '<section class="tk-group' + col + '" data-group="' + escHtml(key) + '">'
        + '<button type="button" class="tk-group-head" data-toggle-group="' + escHtml(key) + '"><span class="tk-gchev">▾</span><span class="tk-gdot ' + tone + '"></span><span class="tk-glabel">' + escHtml(label) + '</span><span class="tk-gcnt">' + list.reduce((n, f) => n + 1 + f.kids.length, 0) + '</span></button>'
        + '<div class="tk-list">' + list.flatMap((f) => rowsOf(f).map((t) => renderRow(t, f))).join('') + '</div></section>';
    };
    host.innerHTML = sections(visible).map((x) => section(...x)).join('');
  }

  function renderControls() {
    const c = getCounts();
    const sumEl = document.getElementById('tk-summary');
    if (sumEl) {
      const bits = [c.mine + ' mine'];
      if (c.waiting) bits.push(c.waiting + ' waiting');
      if (c.delegated) bits.push(c.delegated + ' delegated');
      if (c.snoozed) bits.push(c.snoozed + ' snoozed');
      sumEl.textContent = bits.join(' · ');
    }
    const lensesEl = document.getElementById('tk-lenses');
    if (lensesEl) {
      const defs = [
        ['mine', 'Mine', c.mine],
        ['waiting', 'Waiting', c.waiting],
        ['delegated', 'Delegated', c.delegated],
        ['active', 'All active', c.active],
        ['backlog', 'Backlog', c.backlog],
        ...(c.snoozed > 0 || state.view === 'snoozed' ? [['snoozed', 'Snoozed', c.snoozed]] : []),
        ['done', 'Done', c.done],
      ];
      lensesEl.innerHTML = defs.map(([k, lbl, n]) =>
        '<button type="button" class="tk-lens' + (state.view === k ? ' active' : '') + '" data-view="' + k + '">'
        + escHtml(lbl) + ' <span class="tk-cnt">' + n + '</span></button>'
      ).join('');
    }
    const projEl = document.getElementById('tk-projects');
    if (projEl) {
      const pool = state.tasks.filter((t) => state.view === 'done' ? isClosed(t) : state.view === 'backlog' ? isBacklog(t) : !isClosed(t) && !isBacklog(t));
      const pCounts = new Map();
      let noProj = 0;
      pool.forEach((t) => { if (t.project_slug) pCounts.set(t.project_slug, (pCounts.get(t.project_slug) || 0) + 1); else noProj++; });
      const chips = ['<button type="button" class="tk-pchip' + (!state.project ? ' active' : '') + '" data-project="">All projects</button>'];
      [...pCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).forEach(([slug, n]) => {
        chips.push('<button type="button" class="tk-pchip' + (state.project === slug ? ' active' : '') + '" data-project="' + escHtml(slug) + '">/' + escHtml(slug) + ' <span>' + n + '</span></button>');
      });
      if (noProj > 0) {
        chips.push('<button type="button" class="tk-pchip' + (state.project === '__none__' ? ' active' : '') + '" data-project="__none__">general <span>' + noProj + '</span></button>');
      }
      projEl.innerHTML = chips.join('');
    }
  }

  function renderDrawer() {
    const drawer = document.getElementById('tk-drawer');
    const backdrop = document.getElementById('tk-backdrop');
    if (!drawer || !backdrop) return;
    const t = state.selectedId ? state.tasks.find((x) => x.id === state.selectedId) : null;
    if (!t) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
      backdrop.classList.remove('open');
      return;
    }
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    backdrop.classList.add('open');

    const closed = isClosed(t);
    const due = closed ? { dueLabel: fmtShort(t.due_at), dueTone: 'muted' } : classifyDue(t.due_at);
    const statusTone = closed ? 'ok' : (isWaiting(t) ? 'warn' : '');
    const waitAge = waitingAge(t.waiting_since);

    const head = '<div class="tk-drawer-head">'
      + '<div class="actions">'
      + '<span class="pill ' + statusTone + '">' + escHtml(t.status) + '</span>'
      + (t.priority === 'high' ? '<span class="pill bad">high</span>' : t.priority === 'low' ? '<span class="pill">low</span>' : '')
      + '</div>'
      + '<div class="actions">'
      + '<button type="button" class="' + (closed ? '' : 'primary') + '" data-drawer-act="toggle-done">' + (closed ? 'Reopen' : 'Mark Done') + '</button>'
      + '<button type="button" data-drawer-act="toggle-edit">' + (state.editMode ? 'Cancel' : 'Edit') + '</button>'
      + '<button type="button" data-drawer-act="prev" title="Previous task (k)">↑</button>'
      + '<button type="button" data-drawer-act="next" title="Next task (j)">↓</button>'
      + '<button type="button" data-drawer-act="close" title="Close (Esc)">✕</button>'
      + '</div></div>';

    if (state.editMode) {
      const projList = t.project_slug && !state.projects.some((p) => p.slug === t.project_slug)
        ? [{ slug: t.project_slug, name: t.project_slug }, ...state.projects]
        : state.projects;
      const projOpts = ['<option value="">(general / none)</option>']
        .concat(projList.map((p) => '<option value="' + escHtml(p.slug) + '"' + (t.project_slug === p.slug ? ' selected' : '') + '>/' + escHtml(p.slug) + ' — ' + escHtml(p.name) + '</option>'))
        .join('');
      const canNest = !state.tasks.some((x) => x.parent_id === t.id);
      const parentOpts = '<option value="">' + (canNest ? '(none)' : '(has subtasks of its own)') + '</option>'
        + state.tasks.filter((p) => p.id === t.parent_id || (canNest && p.id !== t.id && !p.parent_id && !isClosed(p)))
          .sort((a, b) => a.title.localeCompare(b.title))
          .map((p) => '<option value="' + escHtml(p.id) + '"' + (p.id === t.parent_id ? ' selected' : '') + '>' + escHtml(p.title) + '</option>').join('');
      drawer.innerHTML = head + '<div class="tk-drawer-body">'
        + '<form class="hq-form" id="tk-edit-form">'
        + '<label>Title *<input name="title" required value="' + escHtml(t.title) + '"></label>'
        + '<div class="form-row">'
        + '<label>Status<select name="status">'
        + ['backlog','open','waiting','done','cancelled'].map((s) => '<option value="' + s + '"' + (t.status === s ? ' selected' : '') + '>' + s + '</option>').join('')
        + '</select></label>'
        + '<label>Priority<select name="priority">'
        + ['high','normal','low'].map((p) => '<option value="' + p + '"' + (t.priority === p ? ' selected' : '') + '>' + p + '</option>').join('')
        + '</select></label>'
        + '</div>'
        + '<div class="form-row">'
        + '<label>Due Date<input name="due_at" value="' + escHtml(t.due_at || '') + '" placeholder="YYYY-MM-DD"></label>'
        + '<label>Owner<input name="owner" value="' + escHtml(t.owner || state.ownerHandle) + '"></label>'
        + '</div>'
        + '<div class="form-row">'
        + '<label>Project<select name="project_slug">' + projOpts + '</select></label>'
        + '<label>Snooze Until<input name="snoozed_until" value="' + escHtml(t.snoozed_until || '') + '" placeholder="YYYY-MM-DD"></label>'
        + '</div>'
        + '<label>Parent Task<select name="parent_id">' + parentOpts + '</select></label>'
        + '<label>Waiting On<input name="waiting_on" value="' + escHtml(t.waiting_on || '') + '" placeholder="Person, vendor, or event"></label>'
        + '<label>Recurrence<input name="recurrence_note" value="' + escHtml(t.recurrence_note || '') + '" placeholder="Optional recurrence note"></label>'
        + '<label>Details &amp; Checklist<textarea name="details" style="min-height:220px">' + escHtml(t.details || '') + '</textarea></label>'
        + '<div class="actions"><button type="submit" class="primary">Save changes</button><button type="button" data-drawer-act="toggle-edit">Cancel</button></div>'
        + '</form></div>';
      const ef = document.getElementById('tk-edit-form');
      if (ef) ef.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ef);
        const payload = { id: t.id };
        for (const [k, v] of fd.entries()) payload[k] = String(v);
        const res = await patchTask(t.id, payload, 'Task updated');
        if (res) { state.editMode = false; renderAll(); }
      });
      return;
    }

    const propRows = [
      ['Due', t.due_at ? '<span class="mono ' + escHtml(due.dueTone) + '">' + escHtml(due.dueLabel || t.due_at) + '</span> <span class="mono muted">(' + escHtml(t.due_at) + (t.timezone ? ' · ' + escHtml(t.timezone) : '') + ')</span>' : '<span class="muted">Unscheduled</span>'],
      ['Owner', '<span class="mono">' + escHtml(t.owner || state.ownerHandle) + '</span>'],
      ['Project', t.project_slug ? '<a href="/projects/' + escHtml(t.project_slug) + '">/' + escHtml(t.project_slug) + '</a>' : '<span class="muted">General</span>'],
    ];
    const link = (x) => '<a href="#' + escHtml(x.id) + '" data-drawer-act="open" data-id="' + escHtml(x.id) + '">' + escHtml(x.title) + '</a>';
    const parent = t.parent_id ? state.tasks.find((x) => x.id === t.parent_id) : null;
    if (parent) propRows.push(['Parent', link(parent)]);
    const kids = subtasksOf(t.id);
    if (kids.length) propRows.push(['Subtasks', kids.map((k) => '<div>' + (isClosed(k) ? '✓ ' : '○ ') + link(k) + (isBacklog(k) ? ' <span class="muted">backlog</span>' : '') + '</div>').join('')]);
    if (t.waiting_on || t.status === 'waiting') {
      propRows.push(['Waiting on', '<span class="tk-wait">' + escHtml(t.waiting_on || 'waiting') + (waitAge ? ' · ' + escHtml(waitAge) : '') + '</span>']);
    }
    if (t.snoozed_until) {
      propRows.push(['Snoozed', '<span class="mono">' + escHtml(t.snoozed_until) + '</span>']);
    }
    if (t.recurrence_note) {
      propRows.push(['Repeats', escHtml(t.recurrence_note)]);
    }
    if (t.active_claim) {
      propRows.push(['Claimed', '<span class="pill ok">' + escHtml(t.active_claim.owner_actor) + '</span>']);
    }

    const triageBtns = [
      !closed ? '<button type="button" data-drawer-act="move" data-status="' + (isBacklog(t) ? 'open">Move to queue' : 'backlog">Move to backlog') + '</button>' : '',
      !closed && !isBacklog(t) ? '<button type="button" data-drawer-act="snooze" data-days="3">Snooze +3d</button>' : '',
      !closed && !isBacklog(t) ? '<button type="button" data-drawer-act="snooze" data-days="7">Snooze +1w</button>' : '',
      t.snoozed_until ? '<button type="button" data-drawer-act="unsnooze">Unsnooze</button>' : '',
      !closed && !isBacklog(t) ? '<button type="button" data-drawer-act="set-waiting">' + (isWaiting(t) ? 'Update waiting…' : 'Mark waiting…') + '</button>' : '',
      isWaiting(t) ? '<button type="button" data-drawer-act="clear-waiting">Clear waiting</button>' : '',
      !closed ? '<button type="button" data-drawer-act="cycle-prio">Priority: ' + escHtml(t.priority) + '</button>' : '',
    ].filter(Boolean).join('');

    const notesHtml = t.details
      ? '<div class="tk-notes">' + fmtDetails(t.details) + '</div>'
      : '<p class="muted" style="margin:0">No details yet — click <strong>Edit</strong> to add notes or a checklist.</p>';

    drawer.innerHTML = head + '<div class="tk-drawer-body">'
      + '<h2 class="tk-drawer-title">' + escHtml(t.title) + '</h2>'
      + (triageBtns ? '<div class="tk-triage">' + triageBtns + '</div>' : '')
      + '<div class="tk-props">' + propRows.map(([k, v]) => '<div class="tk-prop-k">' + k + '</div><div class="tk-prop-v">' + v + '</div>').join('') + '</div>'
      + '<div class="tk-notes-box"><div class="kicker">Notes &amp; Details</div>' + notesHtml + '</div>'
      + '<div class="tk-drawer-foot">'
      + '<span>id: ' + escHtml(t.id) + ' · updated ' + escHtml((t.updated_at || '').slice(0, 10)) + ' by ' + escHtml(t.updated_by || '') + '</span>'
      + (t.source ? '<span>source: ' + escHtml(t.source) + '</span>' : '')
      + '</div></div>';
  }

  let undoTimer = null;
  function showUndoToast(msg, onUndo, isErr) {
    const el = document.getElementById('tk-undo-toast');
    if (!el) return;
    el.style.borderColor = isErr ? 'var(--bad)' : 'var(--good)';
    el.innerHTML = '<span>' + escHtml(msg) + '</span>' + (onUndo ? '<button type="button" id="tk-undo-btn" class="primary" style="padding:3px 9px;font-size:11.5px">Undo</button>' : '');
    el.classList.add('show');
    clearTimeout(undoTimer);
    if (onUndo) {
      const ub = document.getElementById('tk-undo-btn');
      if (ub) ub.addEventListener('click', () => { el.classList.remove('show'); onUndo(); });
    }
    undoTimer = setTimeout(() => el.classList.remove('show'), 4500);
  }

  async function patchTask(id, patch, okMsg, undoPatch) {
    const idx = state.tasks.findIndex((x) => x.id === id);
    const prev = idx >= 0 ? { ...state.tasks[idx] } : null;
    if (idx >= 0) {
      state.tasks[idx] = {
        ...state.tasks[idx],
        ...patch,
        is_snoozed: patch.snoozed_until !== undefined ? Boolean(patch.snoozed_until && patch.snoozed_until > state.todayYmd) : state.tasks[idx].is_snoozed,
      };
      renderAll();
    }
    try {
      const res = await fetch('/ui/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hq-ui' },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || data.error || ('Error ' + res.status));
      if (data.task && idx >= 0) {
        state.tasks[idx] = { ...data.task, active_claim: prev?.active_claim ?? null };
      }
      renderAll();
      if (okMsg) {
        showUndoToast(okMsg, undoPatch && prev ? () => patchTask(id, undoPatch, 'Undone') : null, false);
      }
      return data.task || true;
    } catch (err) {
      if (prev && idx >= 0) state.tasks[idx] = prev;
      renderAll();
      showUndoToast(err.message || 'Save failed', null, true);
      return null;
    }
  }

  function openTask(id) {
    state.selectedId = id;
    state.focusedId = id;
    state.editMode = false;
    try { history.replaceState(null, '', location.pathname + location.search + '#' + encodeURIComponent(id)); } catch {}
    renderAll();
  }

  function closeDrawer() {
    state.selectedId = null;
    state.editMode = false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch {}
    renderAll();
  }

  function stepFocus(delta) {
    const ids = getOrderedIds(getVisibleTasks());
    if (!ids.length) return;
    const cur = state.selectedId || state.focusedId;
    const idx = cur ? ids.indexOf(cur) : -1;
    const nextIdx = idx < 0 ? (delta > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, idx + delta));
    const nextId = ids[nextIdx];
    state.focusedId = nextId;
    if (state.selectedId) { state.selectedId = nextId; state.editMode = false; }
    renderAll();
    const escId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(nextId) : nextId.replace(/"/g, '\\\\"');
    const row = document.querySelector('.tk-row[data-task-id="' + escId + '"]');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function toggleDone(id) {
    const t = state.tasks.find((x) => x.id === id);
    if (!t) return;
    const closed = isClosed(t);
    const prevStatus = t.status;
    const nextStatus = closed ? 'open' : 'done';
    const visibleBefore = getOrderedIds(getVisibleTasks());
    if (state.selectedId === id && !closed && state.view !== 'done') {
      const i = visibleBefore.indexOf(id);
      const nextId = visibleBefore[i + 1] || visibleBefore[i - 1] || null;
      state.selectedId = nextId;
      state.focusedId = nextId;
    }
    patchTask(id, { status: nextStatus }, closed ? 'Task reopened' : 'Marked done', { status: prevStatus });
  }

  function moveTo(id, status) {
    const t = state.tasks.find((x) => x.id === id);
    if (t) patchTask(id, { status }, status === 'backlog' ? 'Moved to backlog' : 'Moved to queue', { status: t.status });
  }

  function toggleCollapsed(k) {
    if (state.collapsed.has(k)) state.collapsed.delete(k); else state.collapsed.add(k);
    try { sessionStorage.setItem('hq_tasks_collapsed', JSON.stringify([...state.collapsed])); } catch {}
    renderGroups(getVisibleTasks());
  }

  function syncUrl() {
    const qs = new URLSearchParams();
    if (state.view && state.view !== (BOOT.defaultView || 'mine')) qs.set('view', state.view);
    if (state.project) qs.set('project', state.project);
    if (state.query.trim()) qs.set('q', state.query.trim());
    const url = qs.toString() ? '/tasks?' + qs.toString() : '/tasks';
    try { history.replaceState(null, '', url + (state.selectedId ? '#' + encodeURIComponent(state.selectedId) : '')); } catch {}
  }

  function renderAll() {
    renderControls();
    renderGroups(getVisibleTasks());
    renderDrawer();
  }

  document.getElementById('tk-lenses')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view]');
    if (!btn) return;
    state.view = btn.dataset.view;
    syncUrl();
    renderAll();
  });

  document.getElementById('tk-projects')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-project]');
    if (!btn) return;
    state.project = btn.dataset.project;
    syncUrl();
    renderAll();
  });

  const searchInput = document.getElementById('tk-search');
  searchInput?.addEventListener('input', () => {
    state.query = searchInput.value;
    syncUrl();
    renderAll();
  });

  document.getElementById('tk-groups')?.addEventListener('click', (e) => {
    const gh = e.target.closest('button[data-toggle-group]');
    if (gh) {
      toggleCollapsed(gh.dataset.toggleGroup);
      return;
    }
    const act = e.target.closest('[data-action]');
    if (act) {
      e.stopPropagation();
      const a = act.dataset.action;
      if (a === 'toggle-done') toggleDone(act.dataset.id);
      else if (a === 'fold') toggleCollapsed('sub:' + act.dataset.id);
      else if (a === 'queue') moveTo(act.dataset.id, 'open');
      else if (a === 'snooze-3d') {
        const until = addDaysYmd(state.todayYmd, 3);
        const cur = state.tasks.find((x) => x.id === act.dataset.id);
        patchTask(act.dataset.id, { snoozed_until: until }, 'Snoozed until ' + fmtShort(until), { snoozed_until: cur?.snoozed_until || '' });
      } else if (a === 'filter-project') {
        state.project = state.project === act.dataset.project ? '' : act.dataset.project;
        syncUrl();
        renderAll();
      }
      return;
    }
    const row = e.target.closest('.tk-row[data-task-id]');
    if (row) openTask(row.dataset.taskId);
  });

  document.getElementById('tk-groups')?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('button')) return;
    const row = e.target.closest('.tk-row[data-task-id]');
    if (row) { e.preventDefault(); openTask(row.dataset.taskId); }
  });

  document.getElementById('tk-backdrop')?.addEventListener('click', closeDrawer);
  document.getElementById('tk-drawer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-drawer-act]');
    if (!btn) return;
    const act = btn.dataset.drawerAct;
    const id = state.selectedId;
    const t = id ? state.tasks.find((x) => x.id === id) : null;
    if (act === 'close') { closeDrawer(); return; }
    if (act === 'open') { e.preventDefault(); openTask(btn.dataset.id); return; }
    if (act === 'prev') { stepFocus(-1); return; }
    if (act === 'next') { stepFocus(1); return; }
    if (act === 'toggle-edit') { state.editMode = !state.editMode; renderDrawer(); return; }
    if (!t) return;
    if (act === 'toggle-done') toggleDone(id);
    else if (act === 'move') moveTo(id, btn.dataset.status);
    else if (act === 'snooze') {
      const until = addDaysYmd(state.todayYmd, Number(btn.dataset.days) || 3);
      patchTask(id, { snoozed_until: until }, 'Snoozed until ' + fmtShort(until), { snoozed_until: t.snoozed_until || '' });
    } else if (act === 'unsnooze') {
      patchTask(id, { snoozed_until: '' }, 'Unsnoozed', { snoozed_until: t.snoozed_until || '' });
    } else if (act === 'set-waiting') {
      const who = prompt('Waiting on who or what?', t.waiting_on || '');
      if (who === null) return;
      const clean = who.trim();
      patchTask(id, { status: 'waiting', waiting_on: clean }, clean ? 'Waiting on ' + clean : 'Marked waiting', { status: t.status, waiting_on: t.waiting_on || '' });
    } else if (act === 'clear-waiting') {
      patchTask(id, { status: 'open', waiting_on: '' }, 'Cleared waiting', { status: t.status, waiting_on: t.waiting_on || '' });
    } else if (act === 'cycle-prio') {
      const next = t.priority === 'high' ? 'normal' : t.priority === 'normal' ? 'low' : 'high';
      patchTask(id, { priority: next }, 'Priority: ' + next, { priority: t.priority });
    }
  });

  const composer = document.getElementById('tk-composer');
  const openBtn = document.getElementById('tk-new-btn');
  function setComposerOpen(open) {
    if (!composer) return;
    composer.hidden = !open;
    if (open) composer.querySelector('input[name="title"]')?.focus();
  }
  openBtn?.addEventListener('click', () => setComposerOpen(composer?.hidden));
  document.getElementById('tk-cancel-new')?.addEventListener('click', () => setComposerOpen(false));

  document.getElementById('tk-new-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const payload = formToJson(form);
    if (!payload.title) return;
    const res = await fetch('/ui/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hq-ui' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showUndoToast(data.message || data.error || ('Error ' + res.status), null, true); return; }
    if (data.task) {
      state.tasks.unshift(data.task);
      form.reset();
      setComposerOpen(false);
      showUndoToast('Task added', null, false);
      renderAll();
    }
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
    if (e.key === 'Escape') {
      if (state.editMode) { state.editMode = false; renderDrawer(); return; }
      if (state.selectedId) { closeDrawer(); return; }
      if (composer && !composer.hidden) { setComposerOpen(false); return; }
      if (typing && e.target) e.target.blur();
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); stepFocus(1); }
    else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); stepFocus(-1); }
    else if (e.key === 'Enter' && state.focusedId) { e.preventDefault(); if (state.selectedId === state.focusedId) closeDrawer(); else openTask(state.focusedId); }
    else if ((e.key === 'e' || e.key === 'x') && (state.selectedId || state.focusedId)) { e.preventDefault(); toggleDone(state.selectedId || state.focusedId); }
    else if (e.key === 's' && (state.selectedId || state.focusedId)) {
      e.preventDefault();
      const id = state.selectedId || state.focusedId;
      const until = addDaysYmd(state.todayYmd, 3);
      const cur = state.tasks.find((x) => x.id === id);
      patchTask(id, { snoozed_until: until }, 'Snoozed until ' + fmtShort(until), { snoozed_until: cur?.snoozed_until || '' });
    } else if (e.key === 'n') { e.preventDefault(); setComposerOpen(true); }
    else if (e.key === '/') { e.preventDefault(); searchInput?.focus(); searchInput?.select(); }
  });

  const hashId = location.hash ? decodeURIComponent(location.hash.slice(1)) : '';
  if (hashId && state.tasks.some((t) => t.id === hashId)) {
    state.selectedId = hashId;
    state.focusedId = hashId;
  }
  renderAll();
})();
</script>`;
}

export function renderTasksView({
  site = DEFAULT_SITE,
  email,
  tasks = [],
  projects = [],
  loopsAttentionCount = 0,
  nowIso = new Date().toISOString(),
  initialView = "",
  initialProject = "",
  initialQuery = "",
  renderLayout,
  renderSubtabs,
  workSubtabs: providedWorkSubtabs = "",
}) {
  const ownerHandle = (site.ownerHandle || "owner").toLowerCase();
  const todayYmd = String(nowIso).slice(0, 10);
  const nowMs = Date.parse(nowIso) || Date.now();
  const counts = countLenses(tasks, ownerHandle);
  const defaultView = counts.mine > 0 ? "mine" : "active";
  const validViews = new Set(["mine", "waiting", "delegated", "active", "backlog", "snoozed", "done"]);
  const resolvedView = validViews.has(initialView) ? initialView : defaultView;

  const visible = filterTasksByLens(tasks, resolvedView, ownerHandle, initialProject);
  const groupsHtml = buildServerGroups(visible, resolvedView, { ownerHandle, todayYmd, nowMs });

  const summaryBits = [`${counts.mine} mine`];
  if (counts.waiting) summaryBits.push(`${counts.waiting} waiting`);
  if (counts.delegated) summaryBits.push(`${counts.delegated} delegated`);
  if (counts.snoozed) summaryBits.push(`${counts.snoozed} snoozed`);

  const lensDefs = [
    ["mine", "Mine", counts.mine],
    ["waiting", "Waiting", counts.waiting],
    ["delegated", "Delegated", counts.delegated],
    ["active", "All active", counts.active],
    ["backlog", "Backlog", counts.backlog],
    ...(counts.snoozed > 0 || resolvedView === "snoozed" ? [["snoozed", "Snoozed", counts.snoozed]] : []),
    ["done", "Done", counts.done],
  ];
  const lensesHtml = lensDefs
    .map(
      ([k, lbl, n]) =>
        `<button type="button" class="tk-lens${resolvedView === k ? " active" : ""}" data-view="${k}">${esc(lbl)} <span class="tk-cnt">${n}</span></button>`,
    )
    .join("");

  const projOptions = projects
    .map((p) => `<option value="${esc(p.slug)}">/${esc(p.slug)} — ${esc(p.name)}</option>`)
    .join("");

  const workSubtabs =
    providedWorkSubtabs ||
    renderSubtabs(
      [
        { href: "/tasks", label: "Tasks" },
        { href: "/loops", label: "Loops", badge: loopsAttentionCount > 0 ? String(loopsAttentionCount) : "" },
        { href: "/inbox", label: "Board" },
      ],
      "/tasks",
    );

  const bootPayload = {
    tasks,
    projects: projects.map((p) => ({ slug: p.slug, name: p.name })),
    ownerHandle,
    todayYmd,
    nowIso,
    defaultView,
    initialView: resolvedView,
    initialProject,
    initialQuery,
  };

  return renderLayout({
    site,
    title: "Tasks & Deadlines",
    active: "/work",
    email,
    extraCss: TASKS_PAGE_CSS,
    body: `
      ${workSubtabs}
      <div class="tk-head">
        <div class="tk-head-l">
          <h1>Tasks</h1>
          <span class="tk-summary" id="tk-summary">${esc(summaryBits.join(" · "))}</span>
        </div>
        <div class="actions">
          <button type="button" class="primary" id="tk-new-btn">+ New task</button>
        </div>
      </div>

      <section class="tk-composer" id="tk-composer" hidden aria-label="Add task">
        <form class="hq-form" id="tk-new-form">
          <div class="tk-composer-top">
            <input name="title" required placeholder="Task or deadline title…">
            <button type="submit" class="primary">Add</button>
            <button type="button" id="tk-cancel-new">Cancel</button>
          </div>
          <div class="tk-composer-grid">
            <label>Due Date<input name="due_at" placeholder="YYYY-MM-DD"></label>
            <label>Project
              <select name="project_slug">
                <option value="">(general)</option>
                ${projOptions}
              </select>
            </label>
            <label>Priority
              <select name="priority">
                <option value="normal" selected>normal</option>
                <option value="high">high</option>
                <option value="low">low</option>
              </select>
            </label>
            <label>Owner<input name="owner" value="${esc(ownerHandle)}" placeholder="${esc(ownerHandle)}"></label>
            <label>Waiting On<input name="waiting_on" placeholder="Optional person / event"></label>
            <label>Snooze Until<input name="snoozed_until" placeholder="YYYY-MM-DD"></label>
          </div>
          <label>Details &amp; Checklist<textarea name="details" placeholder="Notes, checklists, links…"></textarea></label>
        </form>
      </section>

      <div class="tk-controls">
        <div class="tk-bar">
          <div class="tk-lenses" id="tk-lenses" role="tablist" aria-label="Task views">${lensesHtml}</div>
          <div class="tk-search-wrap">
            <input type="search" id="tk-search" value="${esc(initialQuery)}" placeholder="Filter tasks…" aria-label="Filter tasks">
            <span class="tk-search-kbd">/</span>
          </div>
        </div>
        <div class="tk-projects" id="tk-projects" aria-label="Project filters"></div>
      </div>

      <div class="tk-groups" id="tk-groups">${groupsHtml}</div>

      <div class="tk-kbd-bar" aria-hidden="true">
        <span><kbd>j</kbd>/<kbd>k</kbd> move</span>
        <span><kbd>Enter</kbd> details</span>
        <span><kbd>e</kbd> done</span>
        <span><kbd>s</kbd> snooze +3d</span>
        <span><kbd>n</kbd> new</span>
        <span><kbd>/</kbd> filter</span>
      </div>

      <div class="tk-backdrop" id="tk-backdrop"></div>
      <aside class="tk-drawer" id="tk-drawer" aria-hidden="true" aria-label="Task details"></aside>
      <div class="tk-undo-toast" id="tk-undo-toast" role="status" aria-live="polite"></div>

      <script type="application/json" id="hq-tasks-data">${safeJsonForScript(bootPayload)}</script>
      ${buildTasksClientScript()}`,
  });
}
