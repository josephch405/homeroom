import { navLinks } from "./navigation.js";
// Authenticated landing page (/).
// The HQ Command Center: life areas first, then pinned glance widgets, with operations folded underneath.

import { escapeHtml as esc } from "../security.js";
import { VERSION } from "../version.js";
import { renderAreas } from "./areas.js";
import { FAVICON_LINK_TAG } from "./favicon.js";
import { DEFAULT_SITE } from "./site.js";

export function renderHubPage({
  site = DEFAULT_SITE,
  email,
  brief = null,
  pinnedShortcuts = [],
  areas = [],
}) {
  const hasSensitive = pinnedShortcuts.some((item) => item?.glance?.sensitive);

  const dockSection = pinnedShortcuts.length
    ? `
  <section class="dock-wrap" id="hq-dock-wrap"${hasSensitive ? ` data-hide-amounts="1"` : ""} aria-label="Pinned shortcuts">
    <div class="dock-head">
      <span class="kicker">Pinned</span>
      <div class="dock-head-actions">
        ${
          hasSensitive
            ? `<button type="button" class="dock-eye" id="hq-eye-toggle" aria-pressed="true" title="Reveal or hide dollar amounts (hidden by default)">Show $</button>`
            : ""
        }
        <a class="dock-manage" href="/artifacts">Manage pins →</a>
      </div>
    </div>
    <div class="dock">
      ${pinnedShortcuts
        .map((item) => {
          const g = item.glance || null;
          const val = g?.value || "Open";
          const mlabel = g?.label || item.sub_label || "";
          const delta = g?.delta || "";
          const dtone = g?.tone || "neutral";
          const maskCls = g?.sensitive ? " mask-amt" : "";
          return `
      <div class="dock-tile">
        <div class="dock-top">
          <a class="dock-id" href="${esc(item.href)}" title="Open ${esc(item.label)}">
            <span class="dock-ico tone-${esc(item.tone || "indigo")}">${item.icon_svg}</span>
            <span class="dock-label">${esc(item.label)}</span>
          </a>
          ${
            item.project_href
              ? `<a class="dock-proj" href="${esc(item.project_href)}" title="Open ${esc(item.project_slug)} project">/${esc(item.project_slug)}</a>`
              : ""
          }
        </div>
        <a class="dock-main" href="${esc(item.href)}" title="Open ${esc(item.label)}">
          <div class="dock-val${maskCls}">${esc(val)}</div>
          <div class="dock-meta">
            ${mlabel ? `<span class="dock-mlabel">${esc(mlabel)}</span>` : ""}
            ${delta ? `<span class="dock-delta dtone-${esc(dtone)}${maskCls}">${esc(delta)}</span>` : ""}
          </div>
        </a>
      </div>`;
        })
        .join("")}
    </div>
  </section>`
    : "";

  const claimsBanner =
    brief && Array.isArray(brief.active_claims) && brief.active_claims.length
      ? `
  <section class="panel">
    <div class="panel-head"><span class="kicker">Active Agent Claims (${brief.active_claims.length})</span><a href="/projects">Projects →</a></div>
    ${brief.active_claims
      .slice(0, 6)
      .map(
        (c) => `<div class="item">
          <span class="pill ok">${esc(c.owner_actor)}</span>
          <span class="pill">${esc(c.target_type)}:${esc(c.target_id)}</span>
          <strong>${esc(c.title)}</strong>
          ${c.project_slug ? `<a class="meta" href="/projects/${esc(c.project_slug)}">/${esc(c.project_slug)}</a>` : ""}
          <span class="meta">· ${esc(String(c.minutes_remaining))}m left${c.note ? ` · ${esc(c.note.slice(0, 90))}` : ""}</span>
        </div>`,
      )
      .join("")}
  </section>`
      : "";

  const pendingRulesBanner =
    brief && Number(brief.pending_rule_proposals) > 0
      ? `
  <section class="panel" style="border-color: color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 8%, var(--surface));">
    <div class="panel-head">
      <span><span class="pill warn">${brief.pending_rule_proposals} pending</span> <strong>Standing-rule proposal${brief.pending_rule_proposals === 1 ? "" : "s"} awaiting your approval</strong></span>
      <a href="/memory">Review in Memory →</a>
    </div>
  </section>`
      : "";

  const loopsSum = brief?.loops_summary || null;
  const loopsAttentionCount = loopsSum?.attention_count ?? (loopsSum
    ? Number(loopsSum.failing_count || 0) +
      Number(loopsSum.stale_count || 0) +
      Number(loopsSum.unreported_count || 0) +
      Number(loopsSum.due_for_review_count || 0) +
      Number(loopsSum.past_end_count || 0)
    : 0);
  const loopsAlertBanner =
    loopsAttentionCount > 0
      ? `
  <section class="panel" style="border-color: color-mix(in srgb, ${loopsSum.failing_count > 0 ? "var(--bad)" : "var(--warn)"} 45%, transparent); background: color-mix(in srgb, ${loopsSum.failing_count > 0 ? "var(--bad)" : "var(--warn)"} 8%, var(--surface));">
    <div class="panel-head">
      <span>
        <span class="pill ${loopsSum.failing_count > 0 ? "bad" : "warn"}">${loopsAttentionCount} loop${loopsAttentionCount === 1 ? "" : "s"} need attention</span>
        <strong>${[
          loopsSum.failing_count ? `${loopsSum.failing_count} failing` : "",
          loopsSum.stale_count ? `${loopsSum.stale_count} stale` : "",
          loopsSum.unreported_count ? `${loopsSum.unreported_count} never reported` : "",
          loopsSum.due_for_review_count ? `${loopsSum.due_for_review_count} due for review` : "",
          loopsSum.coverage_count ? `${loopsSum.coverage_count} with overdue reports` : "",
          loopsSum.past_end_count ? `${loopsSum.past_end_count} past sunset` : "",
        ].filter(Boolean).join(" · ")}</strong>
        ${loopsSum.attention_ids?.length ? `<span class="meta"> (${esc(loopsSum.attention_ids.slice(0, 3).join(", "))})</span>` : ""}
      </span>
      <a href="/loops?status=attention">Inspect /loops →</a>
    </div>
  </section>`
      : "";

  const urgent = brief?.inbox.filter(m => m.priority === "urgent") ?? [];
  const urgentPanel = urgent.length
    ? `
  <section class="panel">
    <div class="panel-head"><span class="kicker">Urgent messages</span><a href="/inbox">Open board →</a></div>
    ${urgent.map(m => `<div class="item"><strong>${esc(m.subject)}</strong> <span class="meta">${esc(m.sender_actor)}</span></div>`).join("")}
  </section>`
    : "";
  const claimsCount = brief?.active_claims?.length ?? 0;
  const systemLine = [
    loopsAttentionCount ? `${loopsAttentionCount} loop${loopsAttentionCount === 1 ? " needs" : "s need"} attention` : "",
    claimsCount ? `${claimsCount} agent claim${claimsCount === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(" · ") || "all quiet";
  // Without areas the operations are the page, so they start open.
  const hqSection = brief
    ? `
  <details class="system"${areas.length ? "" : " open"}>
    <summary><span class="kicker">System</span> <span class="${loopsSum?.failing_count > 0 ? "sys-bad" : "muted"}">${systemLine}</span></summary>
    ${loopsAlertBanner}
    ${claimsBanner}
    <div class="panel">
      <div class="panel-head"><span class="kicker">Upcoming Deadlines</span><a href="/tasks">All tasks →</a></div>
      ${
        brief.upcoming_tasks.length
          ? brief.upcoming_tasks
              .slice(0, 4)
              .map(
                (t) => `<div class="item"><span class="meta">${esc(t.due_at || "unscheduled")}</span> <strong>${esc(t.title)}</strong></div>`,
              )
              .join("")
          : `<p class="muted">No open tasks.</p>`
      }
    </div>
  </details>`
    : "";

  const privacyScript = `
<script>
(function(){
  function eye(wrapId, btnId, field, storageKey, noun) {
    var wrap = document.getElementById(wrapId);
    var btn = document.getElementById(btnId);
    if (!wrap || !btn) return;
    function apply(hidden) {
      wrap.dataset[field] = hidden ? '1' : '0';
      btn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
      btn.textContent = (hidden ? 'Show ' : 'Hide ') + noun;
    }
    var revealed = false;
    try { revealed = sessionStorage.getItem(storageKey) === '1'; } catch (e) {}
    apply(!revealed);
    btn.addEventListener('click', function () {
      var nextHidden = wrap.dataset[field] !== '1';
      try { sessionStorage.setItem(storageKey, nextHidden ? '0' : '1'); } catch (e) {}
      apply(nextHidden);
    });
  }
  eye('hq-dock-wrap', 'hq-eye-toggle', 'hideAmounts', 'hq_show_amounts', '$');
  eye('hq-areas', 'hq-private-toggle', 'hidePrivate', 'hq_show_private', 'private');
})();
</script>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(site.title)}</title>
${FAVICON_LINK_TAG}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Outfit:wght@300;400;500&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap">
<style>
:root {
  --bg: #080A0F; --surface: #0D1017; --surface-2: #121722; --line: rgba(255,255,255,0.08); --line-strong: rgba(255,255,255,0.16);
  --fg: #E8EAEE; --fg-2: #9AA1AD; --fg-3: #646B78; --accent: #8B8FF5; --good: #34C38F; --warn: #E5A63B; --bad: #F06A6A;
  --font-display: 'Outfit', 'Plus Jakarta Sans', system-ui, sans-serif;
  --font-body: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, Menlo, monospace;
  color-scheme: dark;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #F6F6F3; --surface: #FFFFFF; --surface-2: #F0F1F5; --line: rgba(12,16,24,0.08); --line-strong: rgba(12,16,24,0.18);
    --fg: #12151C; --fg-2: #5A616D; --fg-3: #8A909A; --accent: #4F52D9; --good: #13885E; --warn: #B07410; --bad: #C43A3A;
    color-scheme: light;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font-family: var(--font-body); font-size: 15px; line-height: 1.5; }
.wrap { max-width: 920px; margin: 0 auto; padding: 28px 20px 64px; display: flex; flex-direction: column; gap: 32px; }
header { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-bottom: 1px solid var(--line); padding-bottom: 14px; flex-wrap: wrap; }
.brand { font-family: var(--font-display); font-size: 14px; font-weight: 500; letter-spacing: 0.28em; text-transform: uppercase; color: var(--fg); text-decoration: none; }
nav.top { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; font-size: 13px; }
nav.top a { color: var(--fg-2); text-decoration: none; padding: 4px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px; }
nav.top a.active, nav.top a:hover { color: var(--fg); background: var(--surface-2); }
nav.top .nav-sep { width: 1px; height: 14px; background: var(--line-strong); margin: 0 2px; }
nav.top a.gear { padding: 5px 7px; color: var(--fg-3); }
nav.top a.gear:hover, nav.top a.gear.active { color: var(--fg); }
@media (max-width: 640px) { nav.top { gap: 2px; } nav.top a { padding: 4px 5px; } nav.top .nav-sep { display: none; } }
.meta { font-family: var(--font-mono); font-size: 12px; color: var(--fg-3); }
.dock-wrap { display: flex; flex-direction: column; gap: 10px; }
.dock-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.dock-head-actions { display: flex; align-items: center; gap: 10px; }
.dock-eye {
  font: 500 12px/1 var(--font-body); color: var(--fg-2); background: var(--surface);
  border: 1px solid var(--line-strong); border-radius: 999px; padding: 6px 11px; cursor: pointer;
}
.dock-eye:hover { color: var(--fg); border-color: var(--accent); }
.dock-manage { font-size: 12px; color: var(--fg-3); text-decoration: none; }
.dock-manage:hover { color: var(--accent); }
.dock { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
.dock-tile {
  display: flex; flex-direction: column; gap: 10px;
  padding: 13px 14px; border-radius: 13px; background: var(--surface); border: 1px solid var(--line);
  transition: border-color 150ms ease, transform 150ms ease;
}
.dock-tile:hover { border-color: var(--line-strong); transform: translateY(-1px); }
.dock-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.dock-id { display: flex; align-items: center; gap: 9px; min-width: 0; flex: 1; color: inherit; text-decoration: none; }
.dock-ico {
  width: 30px; height: 30px; border-radius: 8px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--line);
}
.dock-ico svg { width: 16px; height: 16px; }
.tone-emerald { color: #34C38F; background: rgba(52,195,143,0.12); border-color: rgba(52,195,143,0.24); }
.tone-mint { color: #5CC58E; background: rgba(92,197,142,0.12); border-color: rgba(92,197,142,0.24); }
.tone-gold { color: #E5A63B; background: rgba(229,166,59,0.12); border-color: rgba(229,166,59,0.24); }
.tone-rose { color: #E08DA6; background: rgba(224,141,166,0.12); border-color: rgba(224,141,166,0.24); }
.tone-sky { color: #5BB5F0; background: rgba(91,181,240,0.12); border-color: rgba(91,181,240,0.24); }
.tone-indigo { color: #8B8FF5; background: rgba(139,143,245,0.12); border-color: rgba(139,143,245,0.24); }
.tone-violet { color: #C09BFF; background: rgba(192,155,255,0.12); border-color: rgba(192,155,255,0.24); }
.tone-coral { color: #F08A5D; background: rgba(240,138,93,0.12); border-color: rgba(240,138,93,0.24); }
.tone-slate { color: var(--fg-2); background: var(--surface-2); border-color: var(--line); }
.dock-label { font-size: 14px; font-weight: 600; color: var(--fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dock-proj {
  font-family: var(--font-mono); font-size: 11px; color: var(--fg-3); text-decoration: none;
  padding: 2px 7px; border-radius: 999px; border: 1px solid var(--line); flex-shrink: 0;
}
.dock-proj:hover { color: var(--fg); border-color: var(--line-strong); background: var(--surface-2); }
.dock-main { display: flex; flex-direction: column; gap: 3px; color: inherit; text-decoration: none; min-width: 0; }
.dock-val {
  font-family: var(--font-mono); font-size: 23px; font-weight: 600; line-height: 1.15; letter-spacing: -0.02em;
  color: var(--fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dock-meta { display: flex; align-items: baseline; gap: 7px; flex-wrap: wrap; font-size: 12px; line-height: 1.3; }
.dock-mlabel { color: var(--fg-3); }
.dock-delta { font-family: var(--font-mono); font-size: 11.5px; color: var(--fg-2); }
.dtone-good { color: var(--good); }
.dtone-warn { color: var(--warn); }
.dtone-bad { color: var(--bad); }
.mask-amt { transition: filter 160ms ease; }
.dock-wrap[data-hide-amounts="1"] .mask-amt { filter: blur(7px); user-select: none; }
@media (max-width: 520px) {
  .dock { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
  .dock-tile { padding: 11px; gap: 8px; }
  .dock-val { font-size: 19px; }
  .dock-proj { display: none; }
}
.areas { display: flex; flex-direction: column; gap: 28px; padding-top: 20px; }
.areas h1, .areas h2, .areas h3, .areas p { margin: 0; }
.areas-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
.areas-head h1 { font: 300 clamp(30px, 5vw, 42px)/1.12 var(--font-display); letter-spacing: -0.015em; text-wrap: balance; }
.areas-head p { margin-top: 8px; color: var(--fg-2); }
.areas-head .dock-eye { flex-shrink: 0; margin-top: 12px; }
.areas-ask h2 { font-size: 13px; font-weight: 400; color: var(--fg-2); }
.areas-ask > div { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 2px 20px; }
.areas-ask a { font: 400 20px/1.3 var(--font-display); color: var(--fg); text-decoration: none; }
.areas-ask a:hover { color: var(--accent); }
.areas-ask span { font-size: 13px; color: var(--fg-2); }
.area {
  display: grid; grid-template: "name text source" auto "status text source" 1fr / 190px minmax(0, 1fr) 140px;
  gap: 4px 24px; padding: 20px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere;
}
.area h3 { grid-area: name; font-size: 16px; font-weight: 500; }
.area h3 a { color: inherit; text-underline-offset: 4px; text-decoration-color: var(--line-strong); }
.area h3 a:hover { color: var(--accent); }
.area-status { grid-area: status; align-self: start; display: flex; align-items: center; gap: 8px; font-size: 13px; }
.area-status svg { flex-shrink: 0; width: 24px; height: auto; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; }
.area-status.good { color: var(--good); }
.area-status.calm { color: var(--accent); }
.area-status.warn { color: var(--warn); }
.area-status.none { color: var(--fg-2); }
.area-status.none svg { stroke-dasharray: 0.1 5.6; }
.area-text { grid-area: text; font-size: 16px; }
.area-text small { display: block; margin-top: 2px; font-size: 14px; color: var(--fg-2); }
.area-source { grid-area: source; padding-top: 3px; font-size: 13px; color: var(--fg-2); text-align: right; }
.area-source span { display: block; }
.area-source i { display: none; }
.area-private { display: contents; }
.area-hidden { display: none; color: var(--fg-2); }
.areas[data-hide-private="1"] .area-private { display: none; }
.areas[data-hide-private="1"] .area-hidden { display: block; }
.system { border-top: 1px solid var(--line); padding-top: 16px; }
.system > summary { cursor: pointer; display: flex; align-items: baseline; gap: 10px; font-size: 13px; list-style: none; }
.system > summary::-webkit-details-marker { display: none; }
.system > summary::after { content: ""; margin-left: auto; width: 7px; height: 7px; border: solid var(--fg-2); border-width: 0 1.5px 1.5px 0; transform: translateY(-3px) rotate(45deg); }
.system[open] > summary::after { transform: rotate(-135deg); }
.system > .panel { margin-top: 12px; }
.sys-bad { color: var(--bad); }
@media (max-width: 640px) {
  header > .meta { display: none; }
  .area { grid-template: "name status" auto "text text" auto "source source" auto / minmax(0, 1fr) auto; gap: 6px 16px; padding: 18px 0; }
  .area-source { padding-top: 0; text-align: left; }
  .area-source span, .area-source i { display: inline; }
}
.panel { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 18px 20px; display: flex; flex-direction: column; gap: 10px; }
.panel-head { display: flex; justify-content: space-between; align-items: center; }
.panel-head a { color: var(--accent); text-decoration: none; font-size: 13px; }
.item { font-size: 13px; padding: 6px 0; border-top: 1px solid var(--line); }
.item:first-of-type { border-top: none; }
.muted { color: var(--fg-2); margin: 0; font-size: 13px; }
.kicker { font-size: 13px; color: var(--fg-2); }
.pill {
  align-self: flex-start; font-family: var(--font-mono); font-size: 11px; padding: 3px 10px;
  border-radius: 999px; border: 1px solid var(--line-strong); color: var(--fg-2);
}
.pill.ok { color: var(--good); border-color: color-mix(in srgb, var(--good) 40%, transparent); }
.pill.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); }
.pill.bad { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 40%, transparent); }
footer { border-top: 1px solid var(--line); padding-top: 16px; font-size: 12px; color: var(--fg-3); display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <a class="brand" href="/">${esc(site.title)}</a>
    ${navLinks("/")}
    <div class="meta">${esc(email)}</div>
  </header>
  ${brief ? `${pendingRulesBanner}${urgentPanel}` : ""}
  ${renderAreas(areas)}
  ${dockSection}
  ${hqSection}
  <footer>
    <span>HQ v${VERSION}</span>
    <span>${esc(site.privateNotice)}.</span>
  </footer>
</div>
${privacyScript}
</body>
</html>`;
}
