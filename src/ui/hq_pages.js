import { navLinks } from "./navigation.js";
// Server-rendered HQ dashboard pages matching hub.js's dark/light palette and strict CSP.
// All mutations go through same-origin POST /ui/api/* with X-Requested-With: hq-ui CSRF header.

import { PROJECT_SUMMARY_GUIDE, PROJECT_SUMMARY_LIMIT, SECONDARY_REPO_ROLES } from "../core/project_fields.js";
import { buildMetaLoopDiagram } from "../core/loops.js";
import { escapeHtml as esc } from "../security.js";
import { VERSION } from "../version.js";
import { FAVICON_LINK_TAG } from "./favicon.js";
import { renderLoopCycleSvg, renderMetaLoopDiagramSvg } from "./loop_diagrams.js";
import { DEFAULT_SITE } from "./site.js";
import { renderTasksView } from "./tasks_page.js";

const SHARED_CSS = `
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
body { margin: 0; background: var(--bg); color: var(--fg); font-family: var(--font-body); font-size: 14px; line-height: 1.5; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.wrap { max-width: 1040px; margin: 0 auto; padding: 28px 20px 64px; display: flex; flex-direction: column; gap: 24px; }
header { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-bottom: 1px solid var(--line); padding-bottom: 14px; flex-wrap: wrap; }
.brand { font-family: var(--font-display); font-size: 14px; font-weight: 500; letter-spacing: 0.28em; text-transform: uppercase; color: var(--fg); }
nav.top { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; font-size: 13px; }
nav.top a { color: var(--fg-2); padding: 4px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px; }
nav.top a.active, nav.top a:hover { color: var(--fg); background: var(--surface-2); text-decoration: none; }
nav.top .nav-sep { width: 1px; height: 14px; background: var(--line-strong); margin: 0 2px; }
nav.top a.gear { padding: 5px 7px; color: var(--fg-3); }
nav.top a.gear:hover, nav.top a.gear.active { color: var(--fg); }
nav.subtabs { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; border-bottom: 1px solid var(--line); padding-bottom: 10px; margin-top: -8px; }
nav.subtabs a { font-size: 13px; font-weight: 500; color: var(--fg-2); padding: 5px 11px; border-radius: 8px; border: 1px solid transparent; display: inline-flex; align-items: center; gap: 6px; text-decoration: none; }
nav.subtabs a:hover { color: var(--fg); background: var(--surface-2); text-decoration: none; }
nav.subtabs a.active { color: var(--fg); background: var(--surface); border-color: var(--line-strong); }
nav.subtabs .st-badge { font-family: var(--font-mono); font-size: 10.5px; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); }
.meta { font-family: var(--font-mono); font-size: 12px; color: var(--fg-3); }
.panel { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; }
.grid-2 { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
.grid-4 { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
h1 { margin: 0; font-family: var(--font-display); font-weight: 400; font-size: 24px; }
h2 { margin: 0; font-family: var(--font-display); font-weight: 400; font-size: 18px; }
h3 { margin: 0; font-size: 15px; font-weight: 600; }
.stat { padding: 14px 16px; border-radius: 10px; background: var(--surface); border: 1px solid var(--line); }
.stat .num { font-family: var(--font-mono); font-size: 24px; margin-top: 4px; }
.kicker { font-family: var(--font-mono); font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--fg-3); }
.pill { display: inline-block; font-family: var(--font-mono); font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line-strong); color: var(--fg-2); }
.pill.ok { color: var(--good); border-color: color-mix(in srgb, var(--good) 40%, transparent); }
.pill.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); }
.pill.bad { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 40%, transparent); }
.row { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); flex-wrap: wrap; }
.row:first-of-type { border-top: none; padding-top: 4px; }
.muted { color: var(--fg-2); }
.mono { font-family: var(--font-mono); font-size: 12px; }
pre { margin: 6px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--line); overflow-x: auto; font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; word-break: break-word; }
form.hq-form { display: grid; gap: 10px; }
.form-row { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--fg-2); }
fieldset.scope-group { border: none; padding: 0; margin: 2px 0 0; display: flex; flex-direction: column; gap: 8px; }
fieldset.scope-group legend { font-size: 12px; color: var(--fg-2); padding: 0; margin-bottom: 2px; }
.scope-list { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
label.scope-opt {
  flex-direction: row; align-items: flex-start; gap: 10px;
  padding: 10px 12px; border-radius: 10px; cursor: pointer;
  background: var(--surface-2); border: 1px solid var(--line-strong);
  transition: border-color 140ms ease, background-color 140ms ease;
}
label.scope-opt:hover { border-color: color-mix(in srgb, var(--accent) 55%, var(--line-strong)); }
label.scope-opt:has(input:checked) {
  border-color: color-mix(in srgb, var(--accent) 70%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, var(--surface-2));
}
label.scope-opt input[type="checkbox"] { width: 15px; height: 15px; margin: 2px 0 0; padding: 0; accent-color: var(--accent); flex: 0 0 auto; cursor: pointer; }
.scope-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.scope-name { font-family: var(--font-mono); font-size: 12.5px; font-weight: 500; color: var(--fg); }
.scope-desc { font-size: 12px; line-height: 1.4; color: var(--fg-2); }
.scope-err { font-size: 12px; color: var(--bad); }
.scope-err[hidden] { display: none; }
input, select, textarea { font: inherit; color: var(--fg); background: var(--surface-2); border: 1px solid var(--line-strong); border-radius: 8px; padding: 7px 10px; }
textarea { min-height: 72px; resize: vertical; }
button, .btn { font: inherit; font-size: 12px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--line-strong); background: var(--surface-2); color: var(--fg); cursor: pointer; }
button.primary { background: var(--accent); border-color: var(--accent); color: #FFF; }
button.on { color: var(--good); border-color: color-mix(in srgb, var(--good) 45%, transparent); background: color-mix(in srgb, var(--good) 10%, var(--surface-2)); }
button.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
button.danger { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
button:disabled { opacity: 0.45; cursor: not-allowed; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.banner { padding: 12px 14px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); font-size: 13px; }
.banner.good { border-color: color-mix(in srgb, var(--good) 45%, transparent); background: color-mix(in srgb, var(--good) 10%, transparent); }
.toast { position: fixed; bottom: 20px; right: 20px; padding: 10px 14px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--line-strong); font-size: 13px; display: none; z-index: 50; }
.art-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
.art-card {
  position: relative; display: flex; flex-direction: column; overflow: hidden;
  border-radius: 14px; background: var(--surface); border: 1px solid var(--line);
  transition: border-color 150ms ease, transform 150ms ease;
}
.art-card:hover { border-color: var(--line-strong); transform: translateY(-2px); }
.art-stage {
  position: relative; height: 146px; display: flex; flex-direction: column; justify-content: flex-end;
  padding: 14px 16px; text-decoration: none; color: inherit; overflow: hidden;
  border-bottom: 1px solid var(--line);
}
.art-stage:hover { text-decoration: none; }
.art-stage.tone-emerald { color: #34C38F; background: radial-gradient(circle at 85% 18%, rgba(52,195,143,0.18), transparent 60%), linear-gradient(155deg, rgba(16,28,24,0.9), var(--surface-2)); }
.art-stage.tone-mint { color: #5CC58E; background: radial-gradient(circle at 85% 18%, rgba(92,197,142,0.18), transparent 60%), linear-gradient(155deg, rgba(16,28,26,0.9), var(--surface-2)); }
.art-stage.tone-gold { color: #E5A63B; background: radial-gradient(circle at 82% 20%, rgba(229,166,59,0.2), transparent 62%), linear-gradient(155deg, rgba(30,24,14,0.9), var(--surface-2)); }
.art-stage.tone-rose { color: #E08DA6; background: radial-gradient(circle at 85% 18%, rgba(224,141,166,0.18), transparent 60%), linear-gradient(155deg, rgba(30,18,24,0.9), var(--surface-2)); }
.art-stage.tone-sky { color: #5BB5F0; background: radial-gradient(circle at 85% 18%, rgba(91,181,240,0.18), transparent 60%), linear-gradient(155deg, rgba(16,24,34,0.9), var(--surface-2)); }
.art-stage.tone-indigo { color: #8B8FF5; background: radial-gradient(circle at 85% 18%, rgba(139,143,245,0.18), transparent 60%), linear-gradient(155deg, rgba(18,20,34,0.9), var(--surface-2)); }
.art-stage.tone-violet { color: #C09BFF; background: radial-gradient(circle at 85% 18%, rgba(192,155,255,0.18), transparent 60%), linear-gradient(155deg, rgba(24,18,34,0.9), var(--surface-2)); }
.art-stage.tone-coral { color: #F08A5D; background: radial-gradient(circle at 85% 18%, rgba(240,138,93,0.18), transparent 60%), linear-gradient(155deg, rgba(32,20,16,0.9), var(--surface-2)); }
.art-stage.tone-slate { color: var(--fg-2); background: linear-gradient(155deg, var(--surface-2), var(--surface)); }
@media (prefers-color-scheme: light) {
  .art-stage.tone-emerald { color: #13885E; background: radial-gradient(circle at 85% 18%, rgba(19,136,94,0.14), transparent 60%), linear-gradient(155deg, #EEF7F3, #F8FAF9); }
  .art-stage.tone-mint { color: #188B68; background: radial-gradient(circle at 85% 18%, rgba(24,139,104,0.14), transparent 60%), linear-gradient(155deg, #EEF7F5, #F8FAFA); }
  .art-stage.tone-gold { color: #A67210; background: radial-gradient(circle at 82% 20%, rgba(176,116,16,0.15), transparent 62%), linear-gradient(155deg, #FBF6EA, #FCFBF7); }
  .art-stage.tone-rose { color: #B44D6D; background: radial-gradient(circle at 85% 18%, rgba(180,77,109,0.14), transparent 60%), linear-gradient(155deg, #FAF0F3, #FCF9FA); }
  .art-stage.tone-sky { color: #1C74B8; background: radial-gradient(circle at 85% 18%, rgba(28,116,184,0.14), transparent 60%), linear-gradient(155deg, #EEF5FB, #F8FAFC); }
  .art-stage.tone-indigo { color: #4F52D9; background: radial-gradient(circle at 85% 18%, rgba(79,82,217,0.13), transparent 60%), linear-gradient(155deg, #F0F1FB, #F9F9FC); }
  .art-stage.tone-violet { color: #6E49C9; background: radial-gradient(circle at 85% 18%, rgba(110,73,201,0.13), transparent 60%), linear-gradient(155deg, #F4F0FB, #FAF8FC); }
  .art-stage.tone-coral { color: #B85124; background: radial-gradient(circle at 85% 18%, rgba(184,81,36,0.13), transparent 60%), linear-gradient(155deg, #FBF2EE, #FCF9F8); }
}
.art-cover { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; z-index: 0; }
.art-scrim { position: absolute; inset: 0; background: linear-gradient(to top, rgba(8,10,15,0.86) 0%, rgba(8,10,15,0.22) 55%, rgba(8,10,15,0.08) 100%); z-index: 1; }
.art-wm { position: absolute; top: 14px; left: 16px; width: 28px; height: 28px; opacity: 0.72; z-index: 1; }
.art-wm svg { width: 100%; height: 100%; }
.art-spark { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 58px; opacity: 0.7; z-index: 1; pointer-events: none; }
.art-pulse { position: absolute; left: 0; right: 0; bottom: 8px; width: 100%; height: 42px; opacity: 0.28; z-index: 1; pointer-events: none; }
.art-doc-bars { position: absolute; left: 16px; right: 56px; top: 50px; display: flex; flex-direction: column; gap: 7px; opacity: 0.24; z-index: 1; pointer-events: none; }
.art-doc-bars span { display: block; height: 6px; border-radius: 4px; background: currentColor; }
.art-fg { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 2px; }
.art-val { font-family: var(--font-mono); font-size: 26px; font-weight: 600; line-height: 1.1; letter-spacing: -0.02em; color: var(--fg); }
.art-stage.has-cover .art-val { color: #F5F6F8; text-shadow: 0 1px 10px rgba(0,0,0,0.55); }
.art-sub { font-family: var(--font-mono); font-size: 11.5px; color: var(--fg-2); display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
.art-stage.has-cover .art-sub { color: rgba(240,242,248,0.86); text-shadow: 0 1px 8px rgba(0,0,0,0.55); }
.art-sub .dtone-good { color: var(--good); }
.art-sub .dtone-warn { color: var(--warn); }
.art-sub .dtone-bad { color: var(--bad); }
.art-pin {
  position: absolute; top: 10px; right: 10px; z-index: 4;
  padding: 4px 9px; border-radius: 999px; font-size: 11px; font-weight: 500;
  background: color-mix(in srgb, var(--surface) 82%, transparent); backdrop-filter: blur(8px);
}
.art-foot { padding: 12px 14px 13px; display: flex; flex-direction: column; gap: 6px; }
.art-title { font-size: 15px; font-weight: 600; color: var(--fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-decoration: none; }
.art-title:hover { color: var(--accent); text-decoration: none; }
.art-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--fg-3); }
.art-meta-l { display: flex; align-items: center; gap: 7px; min-width: 0; }
.art-chip { font-family: var(--font-mono); font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--line-strong); color: var(--fg-2); text-decoration: none; }
.art-chip:hover { color: var(--fg); border-color: var(--accent); text-decoration: none; }
.mask-amt { transition: filter 160ms ease; }
.art-grid[data-hide-amounts="1"] .mask-amt { filter: blur(7px); user-select: none; }
.tbl-wrap { overflow-x: auto; margin: 0 -4px; padding: 0 4px; }
table.hq-tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
table.hq-tbl th { text-align: left; font-family: var(--font-mono); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--fg-3); padding: 8px 10px; border-bottom: 1px solid var(--line-strong); white-space: nowrap; }
table.hq-tbl td { padding: 10px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
table.hq-tbl tr:last-child td { border-bottom: none; }
.pill.accent { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.loop-diag-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.loop-svg { width: 100%; min-width: 720px; height: auto; display: block; }
.loop-svg .ls-kicker { font-family: var(--font-mono); font-size: 10px; font-weight: 600; letter-spacing: 0.08em; fill: var(--fg-3); }
.loop-svg .ls-title { font-family: var(--font-body); font-size: 12.5px; font-weight: 600; fill: var(--fg); }
.loop-svg .ls-mono { font-family: var(--font-mono); font-size: 11.5px; font-weight: 500; fill: var(--fg); }
.loop-svg .ls-sub { font-family: var(--font-body); font-size: 11px; fill: var(--fg-2); }
.loop-svg .ls-edge { font-family: var(--font-mono); font-size: 10.5px; fill: var(--fg-2); }
.loop-diag-btn {
  margin-top: 6px; padding: 3px 9px; font-family: var(--font-mono); font-size: 11px;
  color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, var(--surface-2));
  border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent); border-radius: 999px;
}
.loop-diag-btn:hover, .loop-diag-btn[aria-expanded="true"] {
  background: color-mix(in srgb, var(--accent) 16%, var(--surface-2));
  border-color: color-mix(in srgb, var(--accent) 60%, transparent);
}
tr.loop-exp-row[hidden] { display: none; }
tr.loop-exp-row td {
  padding: 14px 16px 16px; background: color-mix(in srgb, var(--surface-2) 65%, var(--surface));
  border-bottom: 1px solid var(--line-strong);
}
.loop-exp-inner { display: flex; flex-direction: column; gap: 10px; }
.loop-diag-box { padding: 12px 14px; border-radius: 10px; background: var(--surface); border: 1px solid var(--line); }
.loop-meta-grid { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; }
.meta-loop-panel { gap: 10px; }
footer { border-top: 1px solid var(--line); padding-top: 14px; font-size: 12px; color: var(--fg-3); display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
`;

const SHARED_SCRIPT = `
<div id="hq-toast" class="toast"></div>
<script>
function showToast(msg, isErr) {
  const el = document.getElementById('hq-toast');
  if (!el) return;
  el.textContent = msg;
  el.style.borderColor = isErr ? 'var(--bad)' : 'var(--good)';
  el.style.display = 'block';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = 'none'; }, 3500);
}
async function hqPost(url, payload, opts) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hq-ui' },
    body: JSON.stringify(payload || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    showToast(data.message || data.error || ('Error ' + res.status), true);
    return null;
  }
  if (opts && opts.onOk) { opts.onOk(data); return data; }
  showToast((opts && opts.msg) || 'Saved');
  setTimeout(() => location.reload(), 250);
  return data;
}
function formToJson(form) {
  const out = {};
  for (const [k, v] of new FormData(form).entries()) {
    if (v !== '') out[k] = v;
  }
  return out;
}
function mintApiClientForm(form) {
  const f = formToJson(form);
  const scopes = Array.from(form.querySelectorAll('input[name="scopes"]:checked')).map((el) => el.value);
  const errEl = document.getElementById('mint-scope-err');
  if (!scopes.length) {
    if (errEl) { errEl.textContent = 'Select at least one scope.'; errEl.hidden = false; }
    showToast('Select at least one scope', true);
    return;
  }
  if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
  hqPost('/ui/api/clients', { label: f.label, actor_name: f.actor_name, scopes }, {
    onOk: (d) => {
      document.getElementById('new-token-val').textContent = d.token;
      const scopeEl = document.getElementById('new-token-scopes');
      if (scopeEl) scopeEl.textContent = 'Scopes: ' + (d.client && Array.isArray(d.client.scopes) ? d.client.scopes.join(', ') : scopes.join(', '));
      const box = document.getElementById('new-token-box');
      if (box) { box.style.display = 'block'; box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      showToast('Token minted — copy it now');
    }
  });
}
function toggleOAuthCap(btn) {
  const payload = { policy_key: btn.dataset.key, label: btn.dataset.label || '' };
  payload[btn.dataset.field] = btn.dataset.next === '1';
  hqPost('/ui/api/oauth-clients/policy', payload, { msg: 'Updated live (no reconnect needed)' });
}
function renameOAuthClient(btn) {
  const cur = btn.dataset.label || '';
  const next = prompt('Rename OAuth client (also updates its audit log actor name):', cur);
  if (next === null) return;
  const trimmed = next.trim();
  if (!trimmed || trimmed === cur) return;
  hqPost('/ui/api/oauth-clients/policy', { policy_key: btn.dataset.key, label: trimmed }, { msg: 'Renamed to ' + trimmed });
}
function revokeOAuthGrant(btn) {
  const label = btn.dataset.label || btn.dataset.grant;
  if (!confirm('Revoke OAuth access for "' + label + '"? It will need to reconnect to use HQ again.')) return;
  hqPost('/ui/api/oauth-clients/revoke', { grant_id: btn.dataset.grant, label }, { msg: 'OAuth grant revoked' });
}
function toggleHomePin(btn) {
  const nextPinned = btn.dataset.pinned !== '1';
  hqPost(
    '/ui/api/pins',
    {
      kind: btn.dataset.kind,
      slug: btn.dataset.slug,
      label: btn.dataset.label || '',
      pinned: nextPinned,
    },
    { msg: nextPinned ? 'Pinned to Overview' : 'Removed from Overview' },
  );
}
function approveRuleBtn(btn) {
  hqPost('/ui/api/rules/approve', { id: btn.dataset.id }, { msg: 'Rule approved' });
}
function rejectRuleBtn(btn) {
  hqPost('/ui/api/rules/reject', { id: btn.dataset.id, reason: 'Rejected in /rules' }, { msg: 'Proposal rejected' });
}
function archiveRuleBtn(btn) {
  hqPost('/ui/api/rules', { id: btn.dataset.id, lifecycle: 'archived' }, { msg: 'Rule archived' });
}
function setLoopStatusBtn(btn) {
  const id = btn.dataset.id;
  const next = btn.dataset.next;
  if (next === 'RETIRED' && !confirm('Retire loop "' + id + '"? (Reversible in /audit or via Resume.)')) return;
  hqPost('/ui/api/loops/status', { id, status: next, reason: 'Dashboard ' + next.toLowerCase() }, { msg: id + ' -> ' + next });
}
function setLoopRowExpanded(id, open) {
  const escId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/"/g, '\\"');
  const exp = document.querySelector('tr.loop-exp-row[data-loop-exp="' + escId + '"]');
  const btn = document.querySelector('button.loop-diag-btn[data-target="' + escId + '"]');
  if (exp) exp.hidden = !open;
  if (btn) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    const runs = btn.dataset.runs || '0';
    btn.textContent = (open ? 'Hide diagram ▴' : 'Diagram & details ▾') + ' (' + runs + ')';
  }
}
function toggleLoopDiagram(btn) {
  const open = btn.getAttribute('aria-expanded') !== 'true';
  setLoopRowExpanded(btn.dataset.target, open);
}
function toggleAllLoopDiagrams(btn) {
  const open = btn.dataset.open !== '1';
  document.querySelectorAll('button.loop-diag-btn').forEach((b) => setLoopRowExpanded(b.dataset.target, open));
  btn.dataset.open = open ? '1' : '0';
  btn.textContent = open ? 'Collapse Diagrams' : 'Expand Diagrams';
}
</script>`;

function renderSubtabs(tabs, activeHref) {
  return `<nav class="subtabs" aria-label="Section tabs">${tabs
    .map(
      (t) =>
        `<a href="${esc(t.href)}"${t.href === "/inbox" ? ' data-section="Board"' : ""} class="${activeHref === t.href ? "active" : ""}">${esc(t.label)}${t.badge ? `<span class="st-badge">${esc(t.badge)}</span>` : ""}</a>`,
    )
    .join("")}</nav>`;
}

function workTabs(active, { loopsBadge = "" } = {}) {
  return renderSubtabs(
    [
      { href: "/tasks", label: "Tasks" },
      { href: "/loops", label: "Loops", ...(loopsBadge ? { badge: loopsBadge } : {}) },
      { href: "/inbox", label: "Board" },
    ],
    active,
  );
}

function adminTabs(active) {
  return renderSubtabs(
    [
      { href: "/audit", label: "Audit Log" },
      { href: "/clients", label: "Clients & Tokens" },
      { href: "/usage", label: "Usage" },
    ],
    active,
  );
}

export function renderHqLayout({ title, active, email, body, site = DEFAULT_SITE, extraCss = "" }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · HQ</title>
${FAVICON_LINK_TAG}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Outfit:wght@300;400;500&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap">
<style>${SHARED_CSS}${extraCss}</style>
</head>
<body>
<div class="wrap">
  <header>
    <a class="brand" href="/">${esc(site.title)}</a>
    ${navLinks(active)}
    <div class="meta">${esc(email)}</div>
  </header>
  ${body}
  <footer>
    <span>HQ v${VERSION} · Cloudflare Zero Trust Access · fail-closed JWT + actor-tagged audit log</span>
    <span>${esc(site.privateNotice)}</span>
  </footer>
</div>
${SHARED_SCRIPT}
</body>
</html>`;
}

export function renderProjectsPage({ site = DEFAULT_SITE, email, projects, pinnedKeys = new Set() }) {
  const rows = projects.map((p) => {
    const pinned = pinnedKeys.has(`project:${p.slug}`);
    const label = (p.name || p.slug).split(" (")[0];
    const extra = p.repo_count - (p.repo_slug ? 1 : 0);
    const info = [
      ["Purpose", p.summary],
      ["Slug", "/" + p.slug],
      ["Repository", extra > 0 ? `${p.repo_slug} +${extra}`.trim() : p.repo_slug],
      ["Commit", p.last_known_sha],
      ["Source of truth", p.source_of_truth],
      ["Channel", p.channel],
    ].filter(([, value]) => value);
    return `
      <article class="project" data-status="${esc(p.status)}">
        <div class="project-title">
          <h2><a href="/projects/${esc(p.slug)}">${esc(p.name || p.slug)}</a></h2>
          <button type="button" class="project-more" aria-label="Details for ${esc(label)}" aria-expanded="false"
            aria-controls="info-${esc(p.slug)}" onclick="const info = document.getElementById(this.getAttribute('aria-controls')); info.hidden = !info.hidden; this.setAttribute('aria-expanded', String(!info.hidden))">Details</button>
        </div>
        <span class="project-status">${esc(p.status)}</span>
        <button type="button" class="project-pin${pinned ? " on" : ""}"
          aria-label="Pin ${esc(label)} to Overview" aria-pressed="${pinned}"
          data-kind="project" data-slug="${esc(p.slug)}" data-label="${esc(label)}"
          data-pinned="${pinned ? "1" : "0"}" onclick="toggleHomePin(this)">${pinned ? "★ Pinned" : "☆ Pin"}</button>
        <dl id="info-${esc(p.slug)}" hidden>${info.map(([key, value]) =>
          `<dt>${key}</dt><dd class="${key === "Purpose" ? "" : "mono"}">${esc(value)}</dd>`).join("")}</dl>
      </article>`;
  }).join("");

  return renderHqLayout({
    site,
    title: "Projects",
    active: "/projects",
    email,
    body: `
      <style>
        .project-tools, .project-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px 12px; }
        .project-tools h1 { margin-right: auto; }
        .project-tools input { min-width: 0; }
        .project-list { gap: 0; padding-block: 0; }
        .project { display: grid; grid-template-columns: minmax(0, 1fr) 92px 86px; align-items: center; gap: 5px 16px; padding: 12px 0; overflow-wrap: anywhere; }
        .project[hidden] { display: none; }
        .project:has(~ .project:not([hidden])) { border-bottom: 1px solid var(--line); }
        .project h2 { font: 600 16px/1.4 var(--font-body); }
        .project h2 a { color: var(--fg); }
        .project h2 a:hover, .project-more:hover { color: var(--accent); }
        .project-status { font-size: 13px; text-transform: capitalize; color: var(--fg-2); }
        .project-status::before { content: ""; display: inline-block; width: 7px; height: 7px; margin: 0 8px 1px 0; border-radius: 50%; background: var(--fg-3); }
        .project[data-status="active"] .project-status::before { background: var(--good); }
        .project[data-status="paused"] .project-status::before { background: var(--warn); }
        .project-pin { grid-area: 1 / 3; }
        .project-more { background: transparent; border: none; padding: 3px 0; color: var(--fg-2); }
        .project-more::after { content: " ▾"; }
        .project-more[aria-expanded="true"]::after { content: " ▴"; }
        .project dl:not([hidden]) { grid-column: 1 / -1; display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; font-size: 12px; margin-bottom: 0; }
        .project dd { margin: 0; color: var(--fg-2); }
        .project-editor { display: block; }
        .project-editor summary { cursor: pointer; font-weight: 600; }
        .project-editor form { margin-top: 16px; }
        @media (max-width: 640px) {
          .project-tools h1 { width: 100%; }
          .project-tools input { flex: 1; }
          .project { grid-template-columns: minmax(0, 1fr) 86px; gap: 8px; }
          .project-pin { grid-column: 2; }
        }
      </style>
      <div class="project-tools">
        <h1>Projects <span class="mono muted" id="project-count" aria-live="polite">${projects.length}</span></h1>
        <input type="search" id="project-search" aria-label="Search projects" placeholder="Search projects">
        <select id="project-status" aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="archived">Archived</option>
        </select>
      </div>
      <section class="panel project-list" aria-label="Project list">
        ${rows}
        <p class="muted" id="project-empty" ${projects.length ? "hidden" : ""}>${projects.length ? "No matching projects." : "No projects indexed yet."}</p>
      </section>
      <script>
        (() => {
          const search = document.getElementById('project-search');
          const status = document.getElementById('project-status');
          const projects = document.querySelectorAll('.project');
          function filterProjects() {
            const query = search.value.trim().toLowerCase();
            let count = 0;
            for (const project of projects) {
              project.hidden = (status.value && project.dataset.status !== status.value)
                || !project.textContent.toLowerCase().includes(query);
              if (!project.hidden) count++;
            }
            document.getElementById('project-count').textContent = count;
            document.getElementById('project-empty').hidden = count > 0;
          }
          search.addEventListener('input', filterProjects);
          status.addEventListener('change', filterProjects);
          filterProjects();
        })();
      </script>
      <details class="panel project-editor" ${projects.length ? "" : "open"}>
        <summary>Add or update a project</summary>
        <form class="hq-form" onsubmit="event.preventDefault(); hqPost('/ui/api/projects', formToJson(this))">
          <div class="form-row">
            <label>Slug *<input name="slug" required placeholder="my-project"></label>
            <label>Name *<input name="name" required placeholder="My Project"></label>
            <label>Status
              <select name="status"><option value="active">active</option><option value="paused">paused</option><option value="archived">archived</option></select>
            </label>
          </div>
          <div class="form-row">
            <label>GitHub Repo<input name="repo_slug" placeholder="your-org/your-repo"></label>
            <label>Source of Truth<input name="source_of_truth" placeholder="your-org/your-repo:PLAN.md"></label>
            <label>Last Known SHA<input name="last_known_sha" placeholder="a26bfdc"></label>
          </div>
          <label>Project purpose<input name="summary" maxlength="${PROJECT_SUMMARY_LIMIT}" aria-describedby="purpose-help">
            <span id="purpose-help">${esc(PROJECT_SUMMARY_GUIDE)}</span>
          </label>
          <div class="actions"><button class="primary" type="submit">Save Project</button></div>
        </form>
      </details>`,
  });
}

export function renderProjectDetailPage({ site = DEFAULT_SITE, email, detail }) {
  const { project: p, repos = [], active_claims = [], context_items, env_manifests, credential_refs, tasks, recent_messages } = detail;

  const repoEditor = (r = {}) => `
    <details>
      <summary>${r.repo_slug ? "Edit link" : "Link a repository"}</summary>
      <form class="hq-form" onsubmit="event.preventDefault(); const link = Object.fromEntries(new FormData(this)); if (!link.last_known_sha) delete link.last_known_sha; hqPost('/ui/api/projects', {slug: this.dataset.slug, link})" data-slug="${esc(p.slug)}">
        <div class="form-row">
          <label>Repository<input name="repo_slug" required placeholder="owner/name" value="${esc(r.repo_slug || "")}" ${r.repo_slug ? "readonly" : ""}></label>
          <label>Role<select name="role">${SECONDARY_REPO_ROLES.map(role =>
            `<option ${role === r.role ? "selected" : ""}>${role}</option>`).join("")}</select></label>
          <label>Branch<input name="repo_default_branch" value="${esc(r.repo_default_branch || "main")}"></label>
          <label>Last known SHA<input name="last_known_sha" placeholder="${esc(r.last_known_sha || "Unknown")}"></label>
        </div>
        <label>Description<input name="description" value="${esc(r.description || "")}"></label>
        <label>Entry point<input name="entrypoint" value="${esc(r.entrypoint || "")}" placeholder="AGENTS.md"></label>
        <div class="actions"><button class="primary">Save link</button>
          ${r.repo_slug ? `<button type="button" onclick="hqPost('/ui/api/projects', {slug:this.form.dataset.slug, repo_slug:this.form.repo_slug.value})">Make primary</button>
          <button type="button" onclick="if(confirm('Unlink this repository from HQ?')) hqPost('/ui/api/projects', {slug:this.form.dataset.slug, link:{repo_slug:this.form.repo_slug.value,remove:true}})">Unlink</button>` : ""}
        </div>
      </form>
    </details>`;
  const claimsPanel = active_claims.length
    ? `
      <section class="panel">
        <h2>Active Agent Claims (${active_claims.length})</h2>
        ${active_claims
          .map(
            (c) => `
        <div class="row">
          <div style="flex:1;min-width:240px">
            <div class="actions" style="margin-bottom:4px">
              <span class="pill ok">${esc(c.owner_actor)}</span>
              <span class="pill">${esc(c.target_type)}:${esc(c.target_id)}</span>
              <span class="mono muted">${esc(String(c.minutes_remaining))}m left (until ${esc(c.expires_at)})</span>
            </div>
            <strong>${esc(c.title)}</strong>
            ${c.note ? `<div class="muted">${esc(c.note)}</div>` : ""}
          </div>
          <div class="actions">
            <button class="danger" onclick="hqPost('/ui/api/claims/release', { id: '${esc(c.id)}', status: 'released', note: 'Released by ${esc(site.ownerShort)} in dashboard' })">Release</button>
          </div>
        </div>`,
          )
          .join("")}
      </section>`
    : "";

  const ctxRows = context_items.length
    ? context_items
        .map(
          (c) => `
      <div class="row">
        <div style="flex:1;min-width:240px">
          <div class="actions" style="margin-bottom:4px">
            <span class="pill">${esc(c.kind)}</span>
            <span class="pill ${c.lifecycle === "active" ? "ok" : "warn"}">${esc(c.lifecycle)}</span>
            ${c.active_claim ? `<span class="pill ok">claimed by ${esc(c.active_claim.owner_actor)}</span>` : ""}
            ${c.is_stale ? `<span class="pill bad">stale: ${esc(c.stale_reason)}</span>` : ""}
            ${c.repo_slug ? `<span class="mono muted">${esc(c.repo_slug)}</span>` : ""}
            ${c.revision_sha ? `<span class="mono muted">sha ${esc(c.revision_sha.slice(0, 7))}</span>` : ""}
          </div>
          <h3>${esc(c.title)}</h3>
          <pre>${esc(c.body)}</pre>
          <div class="mono muted" style="margin-top:4px">by ${esc(c.updated_by)} · ${esc(c.updated_at)} · id ${esc(c.id)}</div>
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">No context items yet.</p>`;

  const envRows = env_manifests.length
    ? env_manifests
        .map(
          (e) => `
      <div class="row">
        <div style="flex:1">
          <span class="pill ok">${esc(e.host)}</span> <span class="mono">${esc(e.working_dir)}</span>
          <pre>${esc(JSON.stringify({ runtimes: e.runtimes, setup_commands: e.setup_commands, env_vars: e.env_vars, notes: e.notes }, null, 2))}</pre>
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">No environment manifests yet.</p>`;

  const credRows = credential_refs.length
    ? credential_refs
        .map(
          (c) => `
      <div class="row">
        <div>
          <strong class="mono">${esc(c.name)}</strong>
          <span class="pill">${esc(c.provider)}</span>
          <span class="pill ${c.lifecycle === "active" ? "ok" : "bad"}">${esc(c.lifecycle)}</span>
          <div class="mono muted" style="margin-top:4px">ref: ${esc(c.ref_pointer)}</div>
          <div class="muted">${esc(c.purpose)}</div>
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">No credential references recorded.</p>`;

  const taskRows = tasks.length
    ? tasks
        .map(
          (t) => `<div class="row"><div><strong>${esc(t.title)}</strong> ${t.active_claim ? `<span class="pill ok">claimed by ${esc(t.active_claim.owner_actor)}</span> ` : ""}<span class="mono muted">${esc(t.due_at || "no due date")} · ${esc(t.owner)}</span></div><span class="pill">${esc(t.status)}</span></div>`,
        )
        .join("")
    : `<p class="muted">No open tasks.</p>`;

  const msgRows = recent_messages.length
    ? recent_messages
        .map(
          (m) => `<div class="row"><div><span class="pill">${esc(m.kind)}</span> <strong>${esc(m.subject)}</strong> <span class="mono muted">from ${esc(m.sender_actor)} → ${esc(m.recipient)}</span></div><span class="pill">${esc(m.state)}</span></div>`,
        )
        .join("")
    : `<p class="muted">No messages for this project.</p>`;

  return renderHqLayout({
    site,
    title: p.name,
    active: "/projects",
    email,
    body: `
      <div>
        <div class="kicker"><a href="/projects">Projects</a> / ${esc(p.slug)}</div>
        <h1>${esc(p.name)}</h1>
        <p class="muted">${esc(p.summary || "")}</p>
        <div class="actions mono muted">
          <span class="pill ${p.status === "active" ? "ok" : "warn"}">${esc(p.status)}</span>
          ${p.repo_slug ? `<span>repo: ${esc(p.repo_slug)} (${esc(p.repo_default_branch)})</span>` : ""}
          ${p.last_known_sha ? `<span>HEAD: ${esc(p.last_known_sha)}</span>` : ""}
          ${p.source_of_truth ? `<span>truth: ${esc(p.source_of_truth)}</span>` : ""}
        </div>
      </div>

      ${claimsPanel}

      <section class="panel">
        <h2>Repositories</h2>
        ${repos.map(r => `<div class="row"><div>
          <a href="https://github.com/${esc(r.repo_slug)}">${esc(r.repo_slug)}</a> <span class="pill">${esc(r.role)}</span>
          <span class="mono muted">${esc(r.repo_default_branch)} ${esc(r.last_known_sha)} ${esc(r.entrypoint)}</span>
          ${esc(r.description)}</div>${r.role === "primary" ? "" : repoEditor(r)}</div>`).join("")}
        ${repoEditor()}
      </section>

      <section class="panel">
        <h2>Context &amp; Handoffs (${context_items.length})</h2>
        ${ctxRows}
      </section>

      <section class="panel">
        <h2>Add Context / Handoff</h2>
        <form class="hq-form" onsubmit="event.preventDefault(); hqPost('/ui/api/context', Object.assign(formToJson(this), { project_slug: '${esc(p.slug)}' }))">
          <div class="form-row">
            <label>Kind
              <select name="kind"><option value="handoff">handoff</option><option value="decision">decision</option><option value="fact">fact</option><option value="pointer">pointer</option><option value="backlog">backlog</option></select>
            </label>
            <label>Title *<input name="title" required placeholder="Weekend 3 ACT status"></label>
            ${repos.length ? `<label>Repository<select name="repo_slug">${repos.map(r => `<option>${esc(r.repo_slug)}</option>`).join("")}</select></label>` : ""}
            <label>Revision SHA<input name="revision_sha" placeholder="Defaults to last known commit"></label>
          </div>
          <label>Body *<textarea name="body" required placeholder="Decisions, verification results, next step..."></textarea></label>
          <div class="actions"><button class="primary" type="submit">Save Context</button></div>
        </form>
      </section>

      <div class="grid-2">
        <section class="panel">
          <h2>Env Manifests (Non-Secret)</h2>
          ${envRows}
        </section>
        <section class="panel">
          <h2>Credential References Only</h2>
          ${credRows}
        </section>
      </div>

      <div class="grid-2">
        <section class="panel"><h2>Tasks</h2>${taskRows}</section>
        <section class="panel"><h2>Recent Messages</h2>${msgRows}</section>
      </div>`,
  });
}

export function renderInboxPage({ site = DEFAULT_SITE, email, messages, filterState }) {
  const filters = ["active", "open", "acked", "resolved", "all"]
    .map((s) => `<a class="btn ${filterState === s ? "pill ok" : ""}" href="/inbox?state=${s}">${s}</a>`)
    .join("");

  const rows = messages.length
    ? messages
        .map(
          (m) => `
      <div class="row">
        <div style="flex:1;min-width:260px">
          <div class="actions" style="margin-bottom:4px">
            <span class="pill ${m.priority === "urgent" ? "bad" : ""}">${esc(m.kind)}${m.priority === "urgent" ? " · URGENT" : ""}</span>
            <span class="pill ${m.state === "resolved" ? "ok" : "warn"}">${esc(m.state)}</span>
            ${m.project_slug ? `<a class="pill" href="/projects/${esc(m.project_slug)}">${esc(m.project_slug)}</a>` : ""}
            <span class="mono muted">${esc(m.sender_actor)} → ${esc(m.recipient)} · ${esc(m.created_at)}</span>
          </div>
          <h3>${esc(m.subject)}</h3>
          <pre>${esc(m.body)}</pre>
          ${m.done_when ? `<div class="muted" style="margin-top:4px"><strong>Done when:</strong> ${esc(m.done_when)}</div>` : ""}
        </div>
        <div class="actions">
          ${m.state === "open" ? `<button onclick="hqPost('/ui/api/messages/ack', { id: '${esc(m.id)}', state: 'acked' })">Ack</button>` : ""}
          ${m.state !== "resolved" ? `<button class="primary" onclick="hqPost('/ui/api/messages/ack', { id: '${esc(m.id)}', state: 'resolved' })">Resolve</button>` : ""}
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">Board is clear for filter "${esc(filterState)}".</p>`;

  return renderHqLayout({
    site,
    title: "Board",
    active: "/inbox",
    email,
    body: `
      ${workTabs("/inbox")}
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <h1>Agent Board</h1>
        <div class="actions">${filters}</div>
      </div>
      <div class="banner">Notes and messages on the board are <strong>info, not orders</strong>. Agents confirm before sends, deletes, purchases, deploys, or pushes to main.</div>
      <section class="panel">
        <h2>Messages (${messages.length})</h2>
        ${rows}
      </section>
      <section class="panel">
        <h2>Post Message</h2>
        <form class="hq-form" onsubmit="event.preventDefault(); hqPost('/ui/api/messages', formToJson(this))">
          <div class="form-row">
            <label>Kind<select name="kind"><option value="ask">ask</option><option value="info">info</option><option value="handoff">handoff</option><option value="reply">reply</option></select></label>
            <label>Recipient<input name="recipient" value="all" placeholder="claude | chatgpt | all"></label>
            <label>Project Slug<input name="project_slug" placeholder="optional"></label>
            <label>Priority<select name="priority"><option value="normal">normal</option><option value="urgent">urgent</option></select></label>
          </div>
          <label>Subject *<input name="subject" required placeholder="Short heading"></label>
          <label>Body *<textarea name="body" required placeholder="Context and details"></textarea></label>
          <label>Done When<input name="done_when" placeholder="Optional completion condition"></label>
          <div class="actions"><button class="primary" type="submit">Post</button></div>
        </form>
      </section>`,
  });
}

export function renderRulesPage({ site = DEFAULT_SITE, email, rules, filterScope = "", filterEnforcement = "all" }) {
  const proposed = rules.filter((r) => r.lifecycle === "proposed");
  const active = rules.filter((r) => r.lifecycle === "active" && !r.is_expired);
  const others = rules.filter((r) => (r.lifecycle !== "proposed" && r.lifecycle !== "active") || r.is_expired);

  const buildRuleUrl = ({ scope = filterScope, enforcement = filterEnforcement } = {}) => {
    const qs = new URLSearchParams();
    if (scope) qs.set("scope", scope);
    if (enforcement && enforcement !== "all") qs.set("enforcement", enforcement);
    return qs.toString() ? `/rules?${qs.toString()}` : "/rules";
  };

  const enfFilters = [
    ["all", "All"],
    ["hard_guardrail", "Hard guardrails"],
    ["soft_preference", "Soft preferences"],
  ]
    .map(([val, label]) => `<a class="btn ${filterEnforcement === val ? "pill ok" : ""}" href="${buildRuleUrl({ enforcement: val })}">${label}</a>`)
    .join("");

  const scopeFilters = [
    ["", "All scopes"],
    ["global", "global"],
    ["project", "project:*"],
    ["client", "client:*"],
    ["channel", "channel:*"],
  ]
    .map(([val, label]) => `<a class="btn ${filterScope === val ? "pill ok" : ""}" href="${buildRuleUrl({ scope: val })}">${label}</a>`)
    .join("");

  const renderRuleRow = (r) => {
    const isExpiredActive = r.lifecycle === "active" && r.is_expired;
    const statusLabel = isExpiredActive ? "expired" : r.lifecycle;
    const statusTone =
      statusLabel === "active"
        ? "ok"
        : statusLabel === "proposed"
          ? "warn"
          : statusLabel === "rejected" || statusLabel === "expired"
            ? "bad"
            : "";
    const enfTone = r.enforcement === "hard_guardrail" ? "warn" : "";
    const enfLabel =
      r.enforcement === "hard_guardrail"
        ? "hard guardrail"
        : r.enforcement === "soft_preference"
          ? "soft preference"
          : r.enforcement;
    const replaces = typeof r.source === "string" && r.source.startsWith("proposal_for:") ? r.source.slice("proposal_for:".length) : "";
    return `
    <div class="row">
      <div style="flex:1;min-width:240px">
        <div class="actions" style="margin-bottom:4px">
          <span class="pill ${statusTone}">${esc(statusLabel)}</span>
          <span class="pill ${enfTone}">${esc(enfLabel)}</span>
          <span class="pill">${esc(r.scope)}</span>
          <span class="pill">P${esc(String(r.priority))}</span>
          <span class="pill">${r.overridable ? "overridable" : "locked"}</span>
          ${r.salience === "pinned" ? `<span class="pill ok">pinned</span>` : ""}
          ${r.expires_at ? `<span class="pill ${r.is_expired ? "bad" : "warn"}">expires ${esc(r.expires_at)}</span>` : ""}
          <a class="pill" href="/memory?path=${encodeURIComponent(r.path)}">${esc(r.path)}</a>
        </div>
        <h3>${esc(r.title)}</h3>
        <div class="muted">${esc(r.body)}</div>
        <div class="mono muted" style="margin-top:4px">
          ${esc(r.slug)} · by ${esc(r.updated_by)} · ${esc((r.updated_at || "").slice(0, 10))}${replaces ? ` · proposes update to ${esc(replaces)}` : ""}
        </div>
      </div>
      <div class="actions">
        ${r.lifecycle === "proposed" ? `<button type="button" class="primary" data-id="${esc(r.id)}" onclick="approveRuleBtn(this)">Approve</button>` : ""}
        ${r.lifecycle === "proposed" ? `<button type="button" class="danger" data-id="${esc(r.id)}" onclick="rejectRuleBtn(this)">Reject</button>` : ""}
        ${r.lifecycle === "active" ? `<button type="button" class="danger" data-id="${esc(r.id)}" onclick="archiveRuleBtn(this)">Archive</button>` : ""}
      </div>
    </div>`;
  };

  const memSubtabs = renderSubtabs(
    [
      { href: "/memory", label: "Tree" },
      { href: "/rules", label: "Rules", badge: proposed.length > 0 ? String(proposed.length) : "" },
      { href: "/context", label: "Project Context" },
    ],
    "/rules",
  );

  return renderHqLayout({
    site,
    title: "Standing Rules",
    active: "/memory",
    email,
    body: `
      ${memSubtabs}
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <h1>Standing Rules &amp; Guardrails</h1>
      </div>
      <div class="banner">Filtered governance view over HQ's unified <strong>memories</strong> tree (<code>category = rule</code> or <code>enforcement = hard_guardrail / soft_preference</code>). Agent writes to rules or guardrails always land in <strong>Pending Proposals</strong> until you approve.</div>
      <section class="panel">
        <div class="actions">${enfFilters} ${scopeFilters}</div>
      </section>
      ${proposed.length ? `<section class="panel"><h2>Pending Agent Proposals (${proposed.length})</h2>${proposed.map(renderRuleRow).join("")}</section>` : ""}
      <section class="panel">
        <h2>Active Guardrails &amp; Preferences (${active.length})</h2>
        ${active.length ? active.map(renderRuleRow).join("") : `<p class="muted">No active standing rules match this filter.</p>`}
      </section>
      <section class="panel">
        <h2>Add / Update Standing Rule (Active Immediately)</h2>
        <form class="hq-form" onsubmit="event.preventDefault(); const f = formToJson(this); f.overridable = f.overridable === '1'; if (f.priority !== undefined) f.priority = Number(f.priority); hqPost('/ui/api/rules', f)">
          <div class="form-row">
            <label>Slug *<input name="slug" required placeholder="confirm-destructive"></label>
            <label>Scope
              <input name="scope" value="global" list="hq-scope-list" placeholder="global | project:my-project | client:claude">
              <datalist id="hq-scope-list">
                <option value="global"></option>
                <option value="project:hq"></option>
                <option value="client:claude"></option>
                <option value="client:chatgpt"></option>
                <option value="client:gemini"></option>
              </datalist>
            </label>
            <label>Enforcement
              <select name="enforcement">
                <option value="hard_guardrail">hard_guardrail (rule)</option>
                <option value="soft_preference">soft_preference</option>
              </select>
            </label>
          </div>
          <div class="form-row">
            <label>Category
              <select name="category">
                <option value="rule">rule</option>
                <option value="preference">preference</option>
                <option value="safety">safety</option>
                <option value="comms">comms</option>
                <option value="device">device</option>
              </select>
            </label>
            <label>Priority (lower = higher precedence)<input name="priority" type="number" value="100"></label>
            <label>Overridable
              <select name="overridable">
                <option value="0">locked (hard guardrail)</option>
                <option value="1">overridable</option>
              </select>
            </label>
            <label>Expires At (optional ISO)<input name="expires_at" placeholder="e.g. 2027-01-07"></label>
          </div>
          <label>Title *<input name="title" required placeholder="Confirm before sends/deletes/deploys/pushes"></label>
          <label>Body *<textarea name="body" required placeholder="Exact standing instruction"></textarea></label>
          <div class="actions"><button class="primary" type="submit">Save Active Rule</button></div>
        </form>
      </section>
      ${others.length ? `<section class="panel"><h2>Rejected / Expired / Superseded / Archived (${others.length})</h2>${others.map(renderRuleRow).join("")}</section>` : ""}`,
  });
}

export function renderTasksPage({
  site = DEFAULT_SITE,
  email,
  tasks = [],
  projects = [],
  loopsAttentionCount = 0,
  nowIso = new Date().toISOString(),
  initialView = "",
  initialProject = "",
  initialQuery = "",
}) {
  return renderTasksView({
    site,
    email,
    tasks,
    projects,
    loopsAttentionCount,
    nowIso,
    initialView,
    initialProject,
    initialQuery,
    renderLayout: renderHqLayout,
    renderSubtabs,
    workSubtabs: workTabs("/tasks", { loopsBadge: loopsAttentionCount > 0 ? String(loopsAttentionCount) : "" }),
  });
}

export function renderUsagePage({ site = DEFAULT_SITE, email, usage }) {
  return renderHqLayout({
    site, email, title: "Navigation usage", active: "/admin",
    body: `
      ${adminTabs("/usage")}
      <h1>Navigation usage</h1>
      <section class="panel">
        <h2>Last 30 days</h2>
        <div class="muted">Counts clicks in the main navigation and on Board under Work across signed-in devices. Direct visits, refreshes and dashboard shortcuts are excluded.</div>
        <table class="hq-tbl">
          <thead><tr><th>Section</th><th>Clicks</th><th>Days used</th></tr></thead>
          <tbody>${usage.map(row => `<tr><td>${esc(row.section)}</td><td>${row.clicks}</td><td>${row.days}</td></tr>`).join("")}</tbody>
        </table>
        <div class="muted">Daily totals use UTC. HQ stores no user or device identifiers in these counts. Older totals are removed on the next click.</div>
      </section>`,
  });
}

export function renderAuditPage({ site = DEFAULT_SITE, email, entries }) {
  const rows = entries.length
    ? entries
        .map(
          (a) => `
      <div class="row">
        <div style="flex:1;min-width:260px">
          <div class="actions" style="margin-bottom:4px">
            <span class="pill">#${esc(a.seq)}</span>
            <span class="pill ${a.action === "revert" ? "warn" : "ok"}">${esc(a.action)}</span>
            <span class="pill">${esc(a.entity_type)}:${esc(a.entity_id)}</span>
            <span class="mono muted">${esc(a.actor)} via ${esc(a.via)} · ${esc(a.created_at)}</span>
            ${a.reverted_by_id ? `<span class="pill bad">reverted by ${esc(a.reverted_by_id)}</span>` : ""}
          </div>
          ${a.reason ? `<div class="muted">${esc(a.reason)}</div>` : ""}
          <details style="margin-top:6px">
            <summary class="mono muted" style="cursor:pointer">Inspect before / after JSON (${esc(a.id)})</summary>
            <pre>BEFORE: ${esc(JSON.stringify(a.before, null, 2))}\n\nAFTER: ${esc(JSON.stringify(a.after, null, 2))}</pre>
          </details>
        </div>
        <div class="actions">
          <button class="danger" ${a.reverted_by_id || ["api_client", "artifact", "oauth_policy", "oauth_grant", "work_claim", "memory_link", "pinned_shortcuts"].includes(a.entity_type) ? "disabled" : ""}
            onclick="hqPost('/ui/api/audit/revert', { audit_id: '${esc(a.id)}', reason: 'Dashboard revert' })">Revert</button>
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">No audit entries yet.</p>`;

  const adminSubtabs = adminTabs("/audit");

  return renderHqLayout({
    site,
    title: "Audit Log",
    active: "/admin",
    email,
    body: `
      ${adminSubtabs}
      <h1>Actor-Tagged Audit Log</h1>
      <section class="panel"><h2>Recent Changes (${entries.length})</h2>${rows}</section>`,
  });
}

export function renderClientsPage({ site = DEFAULT_SITE, email, clients, oauthAvailable = false, oauthClients = [], origin, openApiUrl }) {
  const oauthRows = oauthClients.length
    ? oauthClients
        .map((g) => {
          const eff = g.effective || { allowWrite: false, allowArtifacts: false, disabled: false };
          const key = `grant:${g.id}`;
          const created = g.created_at ? g.created_at.slice(0, 16).replace("T", " ") + " UTC" : "";
          return `
      <div class="row">
        <div style="flex:1;min-width:240px">
          <div class="actions" style="margin-bottom:4px">
            <strong${g.actor_label && g.actor_label !== g.label ? ` title="Original OAuth label: ${esc(g.actor_label)}"` : ""}>${esc(g.label)}</strong>
            <span class="pill ${eff.disabled ? "bad" : "ok"}">${eff.disabled ? "paused" : "active"}</span>
            ${eff.writeOverridden || eff.artifactsOverridden ? `<span class="pill warn">live override</span>` : ""}
          </div>
          <div class="mono muted">
            grant=${esc(g.id.slice(0, 12))}…${g.redirect_host ? ` · redirect=${esc(g.redirect_host)}` : ""}${created ? ` · connected ${esc(created)}` : ""}
          </div>
          <div class="mono muted">
            token scopes: ${esc(g.scopes.length ? g.scopes.join(", ") : "none")}
          </div>
        </div>
        <div class="actions">
          <button data-key="${esc(key)}" data-label="${esc(g.label)}" onclick="renameOAuthClient(this)">Rename</button>
          <button class="${eff.allowWrite ? "on" : ""}" data-key="${esc(key)}" data-label="${esc(g.label)}" data-field="allow_write" data-next="${eff.allowWrite ? "0" : "1"}" onclick="toggleOAuthCap(this)">Write: ${eff.allowWrite ? "ON" : "OFF"}</button>
          <button class="${eff.allowArtifacts ? "on" : ""}" data-key="${esc(key)}" data-label="${esc(g.label)}" data-field="allow_artifacts" data-next="${eff.allowArtifacts ? "0" : "1"}" onclick="toggleOAuthCap(this)">Artifacts: ${eff.allowArtifacts ? "ON" : "OFF"}</button>
          <button class="${eff.disabled ? "warn" : ""}" data-key="${esc(key)}" data-label="${esc(g.label)}" data-field="disabled" data-next="${eff.disabled ? "0" : "1"}" onclick="toggleOAuthCap(this)">${eff.disabled ? "Resume" : "Pause"}</button>
          <button class="danger" data-grant="${esc(g.id)}" data-label="${esc(g.label)}" onclick="revokeOAuthGrant(this)">Revoke</button>
        </div>
      </div>`;
        })
        .join("")
    : `<p class="muted">${oauthAvailable ? "No OAuth MCP clients connected yet." : "OAuth grant listing is only available inside the OAuth Worker runtime."}</p>`;

  const rows = clients.length
    ? clients
        .map(
          (c) => `
      <div class="row">
        <div>
          <strong>${esc(c.label)}</strong> <span class="mono muted">actor=${esc(c.actor_name)} · prefix=${esc(c.token_prefix)}…</span>
          <div class="mono muted">scopes: ${esc(c.scopes.join(", "))} · created ${esc(c.created_at)}${c.last_used_at ? ` · last used ${esc(c.last_used_at)}` : ""}</div>
        </div>
        <div class="actions">
          <span class="pill ${c.revoked_at ? "bad" : "ok"}">${c.revoked_at ? "revoked" : "active"}</span>
          ${!c.revoked_at ? `<button class="danger" onclick="hqPost('/ui/api/clients/revoke', { id: '${esc(c.id)}' })">Revoke</button>` : ""}
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">No REST API tokens minted yet.</p>`;

  const adminSubtabs = adminTabs("/clients");

  return renderHqLayout({
    site,
    title: "Clients & Tokens",
    active: "/admin",
    email,
    body: `
      ${adminSubtabs}
      <h1>Connected Clients &amp; Endpoints</h1>
      <section class="panel">
        <h2>Endpoints</h2>
        <div class="mono">MCP (OAuth 2.1 + PKCE + DCR + CIMD): <strong>${esc(origin)}/mcp</strong></div>
        <div class="mono">REST API (Bearer token): <strong>${esc(origin)}/api/v1/*</strong></div>
        <div class="mono">Artifact Publish (scope <code>artifacts:publish</code>): <strong>PUT ${esc(origin)}/api/v1/artifacts/:slug</strong></div>
        <div class="mono">OpenAPI 3.1 Spec: <a href="${esc(openApiUrl)}" target="_blank" rel="noreferrer">${esc(openApiUrl)}</a></div>
        <div class="mono">iPhone Shortcut Quick Capture: <strong>POST ${esc(origin)}/api/v1/quick</strong></div>
      </section>
      <section class="panel">
        <h2>Connected OAuth MCP Clients (${oauthClients.length})</h2>
        <p class="muted">Toggle Write, Artifacts, or Pause live — takes effect immediately on the next MCP call with <strong>zero OAuth reconnect</strong>. Revoke disconnects the client immediately.</p>
        ${oauthRows}
      </section>
      <div id="new-token-box" class="banner good" style="display:none">
        <strong>Token created (shown ONCE — copy now):</strong>
        <div id="new-token-scopes" class="mono muted" style="margin-top:4px"></div>
        <pre id="new-token-val"></pre>
      </div>
      <section class="panel">
        <h2>Mint Per-Client Bearer Token</h2>
        <form class="hq-form" id="mint-client-form" onsubmit="event.preventDefault(); mintApiClientForm(this);">
          <div class="form-row">
            <label>Label *<input name="label" required placeholder="iPhone Shortcuts"></label>
            <label>Actor Name *<input name="actor_name" required placeholder="iphone-shortcuts"></label>
          </div>
          <fieldset class="scope-group">
            <legend>Scopes * <span class="muted">(pick one or more)</span></legend>
            <div class="scope-list">
              <label class="scope-opt">
                <input type="checkbox" name="scopes" value="hq:read" checked>
                <span class="scope-copy">
                  <span class="scope-name">hq:read</span>
                  <span class="scope-desc">Read projects, tasks, memories, board, files, and artifact metadata.</span>
                </span>
              </label>
              <label class="scope-opt">
                <input type="checkbox" name="scopes" value="hq:write">
                <span class="scope-copy">
                  <span class="scope-name">hq:write</span>
                  <span class="scope-desc">Create/update tasks, context, memories, board messages, and private R2 files.</span>
                </span>
              </label>
              <label class="scope-opt">
                <input type="checkbox" name="scopes" value="artifacts:publish">
                <span class="scope-copy">
                  <span class="scope-name">artifacts:publish</span>
                  <span class="scope-desc">Publish HTML/JSON artifacts, upload <code>artifacts/*</code> R2 assets, and check artifact metadata/assets (least privilege for CI).</span>
                </span>
              </label>
            </div>
            <div id="mint-scope-err" class="scope-err" role="alert" hidden></div>
          </fieldset>
          <div class="actions"><button class="primary" type="submit">Mint Token</button></div>
        </form>
      </section>
      <section class="panel">
        <h2>Issued REST API Tokens (${clients.length})</h2>
        ${rows}
      </section>`,
  });
}

function formatShortDate(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (!m || !d || m > 12) return iso.slice(0, 10);
  return `${months[m - 1]} ${d}`;
}

export function renderArtifactsPage({ site = DEFAULT_SITE, email, artifacts, pinnedKeys = new Set() }) {
  const hasSensitive = artifacts.some((a) => a?.glance?.sensitive);

  const cards = artifacts.length
    ? artifacts
        .map((a) => {
          const isPinned = pinnedKeys.has(`artifact:${a.slug}`);
          const shortLabel =
            a.short_label ||
            site.artifactLabels[a.slug] ||
            (a.slug === "overworld" ? "Overworld" : (a.title || a.slug).split(" (")[0]);
          const href = a.has_html ? a.html_url || `/artifacts/${a.slug}` : a.data_url || `/artifacts/${a.slug}/data.json`;
          const tone = a.tone || "indigo";
          const g = a.glance || null;
          const maskCls = g?.sensitive ? " mask-amt" : "";
          const upd = a.updated_label || formatShortDate(a.updated_at);
          const hasCover = Boolean(a.preview_url);

          const visualBg = hasCover
            ? `<img class="art-cover" src="${esc(a.preview_url)}" alt="" loading="lazy" onerror="this.remove()"><div class="art-scrim"></div>`
            : a.sparkline_svg
              ? `<div class="art-wm">${a.icon_svg || ""}</div>${a.sparkline_svg}`
              : a.slug === "health"
                ? `<div class="art-wm">${a.icon_svg || ""}</div><svg class="art-pulse" viewBox="0 0 240 42" preserveAspectRatio="none" aria-hidden="true"><polyline points="0,24 58,24 72,24 82,8 92,34 102,16 112,24 176,24 188,12 198,32 208,24 240,24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
                : !g
                  ? `<div class="art-wm">${a.icon_svg || ""}</div><div class="art-doc-bars" aria-hidden="true"><span style="width:74%"></span><span style="width:92%"></span><span style="width:58%"></span></div>`
                  : `<div class="art-wm">${a.icon_svg || ""}</div>`;

          const foreground = g
            ? `<div class="art-fg">
                <div class="art-val${maskCls}">${esc(g.value)}</div>
                <div class="art-sub">
                  ${g.label ? `<span>${esc(g.label)}</span>` : ""}
                  ${g.delta ? `<span class="dtone-${esc(g.tone || "neutral")}${maskCls}">${esc(g.delta)}</span>` : ""}
                </div>
              </div>`
            : `<div class="art-fg">
                <div class="art-sub"><span>/${esc(a.slug)}</span></div>
              </div>`;

          return `
      <article class="art-card">
        <button type="button" class="art-pin ${isPinned ? "on" : ""}" data-kind="artifact" data-slug="${esc(a.slug)}" data-label="${esc(shortLabel)}" data-pinned="${isPinned ? "1" : "0"}" onclick="toggleHomePin(this)" title="${isPinned ? "Pinned on Overview" : "Pin to Overview"}">${isPinned ? "★ Pinned" : "☆ Pin"}</button>
        <a class="art-stage tone-${esc(tone)}${hasCover ? " has-cover" : ""}" href="${esc(href)}" title="Open ${esc(a.title || a.slug)}">
          ${visualBg}
          ${foreground}
        </a>
        <div class="art-foot">
          <a class="art-title" href="${esc(href)}" title="${esc(a.description || a.title || a.slug)}">${esc(a.title || a.slug)}</a>
          <div class="art-meta">
            <div class="art-meta-l">
              ${a.project_slug ? `<a class="art-chip" href="/projects/${esc(a.project_slug)}">/${esc(a.project_slug)}</a>` : `<span class="mono">/${esc(a.slug)}</span>`}
              ${upd ? `<span class="mono">${esc(upd)}</span>` : ""}
            </div>
            ${a.has_data ? `<a class="art-chip" href="${esc(a.data_url || `/artifacts/${a.slug}/data.json`)}" title="Open JSON sidecar">JSON</a>` : ""}
          </div>
        </div>
      </article>`;
        })
        .join("")
    : `<section class="panel"><p class="muted">No artifacts published yet.</p></section>`;

  const eyeScript = hasSensitive
    ? `<script>
(function(){
  var grid = document.getElementById('hq-art-grid');
  var btn = document.getElementById('hq-art-eye');
  if (!grid || !btn) return;
  function apply(h) {
    grid.dataset.hideAmounts = h ? '1' : '0';
    btn.setAttribute('aria-pressed', h ? 'true' : 'false');
    btn.textContent = h ? 'Show $' : 'Hide $';
  }
  var revealed = false;
  try { revealed = sessionStorage.getItem('hq_show_amounts') === '1'; } catch (e) {}
  apply(!revealed);
  btn.addEventListener('click', function () {
    var nextHidden = grid.dataset.hideAmounts !== '1';
    try { sessionStorage.setItem('hq_show_amounts', nextHidden ? '0' : '1'); } catch (e) {}
    apply(nextHidden);
  });
})();
</script>`
    : "";

  return renderHqLayout({
    site,
    title: "Artifacts",
    active: "/artifacts",
    email,
    body: `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div class="actions">
          <h1>Artifacts</h1>
          <span class="pill">${artifacts.length}</span>
        </div>
        <div class="actions">
          ${hasSensitive ? `<button type="button" id="hq-art-eye" aria-pressed="true" title="Reveal or hide dollar amounts (hidden by default)">Show $</button>` : ""}
        </div>
      </div>
      <section class="art-grid" id="hq-art-grid"${hasSensitive ? ` data-hide-amounts="1"` : ""}>
        ${cards}
      </section>
      ${eyeScript}`,
  });
}

export function renderLoopsPage({ site = DEFAULT_SITE, email, loops, summary = null, filterStatus = "active", filterProject = "" }) {
  const buildUrl = ({ status = filterStatus, project = filterProject } = {}) => {
    const qs = new URLSearchParams();
    if (status && status !== "active") qs.set("status", status);
    if (project) qs.set("project", project);
    return qs.toString() ? `/loops?${qs.toString()}` : "/loops";
  };

  const statusFilters = [
    ["active", "active"],
    ["attention", "attention"],
    ["paused", "paused"],
    ["retired", "retired"],
    ["all", "all"],
  ]
    .map(([val, label]) => `<a class="btn ${filterStatus === val ? "pill ok" : ""}" href="${buildUrl({ status: val })}">${label}</a>`)
    .join("");

  const healthTone = (state) => {
    if (state === "OK") return "ok";
    if (state === "STALE" || state === "UNREPORTED") return "warn";
    if (state === "FAILING") return "bad";
    return "";
  };

  const effectTone = (level) => {
    if (level === "MOVES_MONEY" || level === "MESSAGES_PEOPLE") return "bad";
    if (level === "PUBLISHES") return "warn";
    return "";
  };

  const formatSched = (s) => {
    if (!s || typeof s !== "object") return "—";
    const main = s.cron ? `cron: ${s.cron}` : s.once_at ? `once: ${s.once_at}` : s.on_event ? `on: ${s.on_event}` : "—";
    const extra = [s.tz && s.tz !== "UTC" ? s.tz : "", s.slack ? `±${s.slack}` : ""].filter(Boolean).join(" ");
    return extra ? `${main} (${extra})` : main;
  };

  const auditRows = loops.flatMap(({ id, coverage: c }) => {
    const gaps = c?.missing_reports?.slice(c.overdue ? 1 : 0) ?? [];
    const duplicates = c?.possible_duplicates ?? [];
    if (!gaps.length && !duplicates.length) return [];
    const dates = slots => slots.map(t => esc(t.slice(0, 16).replace("T", " "))).join("<br>") || "—";
    return [`<tr><td>${esc(id)}</td><td>${dates(gaps)}</td><td>${dates(duplicates)}</td></tr>`];
  });

  const rows = loops.length
    ? loops
        .map((l) => {
          const runsHtml =
            Array.isArray(l.runs) && l.runs.length
              ? l.runs
                  .map(
                    (r) =>
                      `<div class="mono muted" style="margin-top:3px"><span class="pill ${r.result === "FAILED" ? "bad" : r.result === "OK" || r.result === "NOOP" ? "ok" : ""}">${esc(r.result)}</span> ${esc((r.finished_at || "").slice(0, 16).replace("T", " "))} · ${esc(r.summary || "no summary")}${r.run_ref ? ` · ${esc(r.run_ref)}` : ""}</div>`,
                  )
                  .join("")
              : `<div class="mono muted" style="margin-top:3px">No recorded LoopRuns yet.</div>`;

          const sunsetHtml = [
            l.lifecycle.ends_at
              ? `<span class="pill ${l.lifecycle.past_end ? "bad" : "warn"}">ends ${esc(l.lifecycle.ends_at)}</span>`
              : `<span class="muted">permanent</span>`,
            l.lifecycle.review_at
              ? `<span class="pill ${l.lifecycle.due_for_review ? "warn" : ""}">review ${esc(l.lifecycle.review_at)}</span>`
              : "",
          ]
            .filter(Boolean)
            .join(" ");

          const cycleSvg = renderLoopCycleSvg(l);
          const mermaidSrc = l.diagram?.mermaid || "";
          const runsCount = l.runs?.length ?? 0;

          return `
        <tr>
          <td style="min-width:240px">
            <div style="font-weight:600">${esc(l.id)}</div>
            <div class="muted" style="font-size:12px">${esc(l.name)} — ${esc(l.purpose)}</div>
            <button type="button" class="loop-diag-btn" data-target="${esc(l.id)}" data-runs="${runsCount}" aria-expanded="false" onclick="toggleLoopDiagram(this)">Diagram &amp; details ▾ (${runsCount})</button>
          </td>
          <td style="white-space:nowrap">
            ${l.project_slug ? `<a class="pill" href="/projects/${esc(l.project_slug)}">/${esc(l.project_slug)}</a>` : `<span class="pill">${esc(l.project)}</span>`}
          </td>
          <td style="white-space:nowrap">
            <span class="pill ${healthTone(l.health.state)}">${esc(l.health.state)}</span>
            ${l.health.consecutive_failures > 0 ? `<div class="mono muted" style="margin-top:3px">${l.health.consecutive_failures} fail${l.health.consecutive_failures === 1 ? "" : "s"}</div>` : ""}
            ${l.coverage?.overdue ? `<div>Overdue report for ${esc(l.coverage.missing_reports[0])}</div>` : ""}
            ${l.coverage?.unsupported ? "<div>Check schedule</div>" : ""}
            ${l.health.last_ok_at ? `<div class="mono muted">Last OK ${esc(l.health.last_ok_at)}</div>` : ""}
            ${l.health.last_run_at ? `<div class="mono muted" style="margin-top:3px">${esc(l.health.last_run_at.slice(0, 10))}</div>` : ""}
          </td>
          <td style="min-width:170px">
            <div><span class="pill">${esc(l.runner.kind)}</span></div>
            <div class="mono muted" style="margin-top:3px;word-break:break-all">${esc(l.runner.ref)}</div>
            <div class="mono muted" style="margin-top:2px">${esc(formatSched(l.schedule))}</div>
            ${l.coverage?.next_expected_at ? `<div class="mono muted">Next ${esc(l.coverage.next_expected_at)}</div>` : ""}
            ${(l.schedule.extra_crons || []).map(c => `<div class="mono muted">${esc(c)}</div>`).join("")}
          </td>
          <td style="white-space:nowrap">
            <span class="pill ${effectTone(l.effects.level)}">${esc(l.effects.level)}</span>
            ${l.cost.agent_session ? `<div style="margin-top:4px"><span class="pill accent">agent_session</span></div>` : ""}
            ${l.cost.runs_per_week ? `<div class="mono muted" style="margin-top:3px">${esc(String(l.cost.runs_per_week))}/wk</div>` : ""}
            ${l.managed ? `<div style="margin-top:3px"><span class="pill">managed</span></div>` : ""}
          </td>
          <td style="white-space:nowrap">${sunsetHtml}</td>
          <td style="white-space:nowrap">
            <div class="actions">
              ${l.status === "ACTIVE" ? `<button type="button" data-id="${esc(l.id)}" data-next="PAUSED" onclick="setLoopStatusBtn(this)">Pause</button>` : ""}
              ${l.status !== "ACTIVE" ? `<button type="button" class="on" data-id="${esc(l.id)}" data-next="ACTIVE" onclick="setLoopStatusBtn(this)">Resume</button>` : ""}
              ${l.status !== "RETIRED" ? `<button type="button" class="danger" data-id="${esc(l.id)}" data-next="RETIRED" onclick="setLoopStatusBtn(this)">Retire</button>` : ""}
              <a class="btn" href="/loops?format=yaml&amp;id=${encodeURIComponent(l.id)}" title="Export loops.v1 YAML">YAML</a>
            </div>
          </td>
        </tr>
        <tr class="loop-exp-row" data-loop-exp="${esc(l.id)}" hidden>
          <td colspan="7">
            <div class="loop-exp-inner">
              <div class="loop-diag-scroll"><div class="loop-diag-box">${cycleSvg}</div></div>
              <div class="loop-meta-grid mono muted">
                <span>asked_by: ${esc(l.lifecycle.asked_by)}</span>
                <span>created: ${esc(l.lifecycle.created)}</span>
                <span>stale_after: ${esc(l.health.stale_after)}</span>
                <span>probe: ${esc(l.health.probe?.kind || "heartbeat")}${l.health.probe?.ref ? ` (${esc(l.health.probe.ref)})` : ""}</span>
              </div>
              ${l.effects.guardrails ? `<div class="mono"><strong>guardrails:</strong> ${esc(l.effects.guardrails)}</div>` : ""}
              ${l.runner.secrets ? `<div class="mono muted"><strong>secrets:</strong> ${esc(l.runner.secrets)}</div>` : ""}
              ${l.lifecycle.end_rule ? `<div class="mono muted"><strong>end_rule:</strong> ${esc(l.lifecycle.end_rule)}</div>` : ""}
              <div>${runsHtml}</div>
              ${mermaidSrc ? `<details><summary class="mono muted" style="cursor:pointer;font-size:11px">mermaid source</summary><pre>${esc(mermaidSrc)}</pre></details>` : ""}
            </div>
          </td>
        </tr>`;
        })
        .join("")
    : "";

  const activeCount = summary?.active_count ?? loops.filter((l) => l.status === "ACTIVE").length;
  const attnCount = summary?.attention_count ?? (summary
    ? Number(summary.failing_count || 0) + Number(summary.stale_count || 0) + Number(summary.due_for_review_count || 0) + Number(summary.past_end_count || 0)
    : 0);
  const agentSessCount = summary?.agent_session_count ?? loops.filter((l) => l.status === "ACTIVE" && l.cost.agent_session).length;

  const workSubtabs = workTabs("/loops");

  const metaLoopSvg = renderMetaLoopDiagramSvg(loops, summary, { ownerShort: site.ownerShort });
  const metaDiagram = buildMetaLoopDiagram(loops, summary, { ownerShort: site.ownerShort });

  return renderHqLayout({
    site,
    title: "Loops",
    active: "/work",
    email,
    body: `
      ${workSubtabs}
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div class="actions">
          <h1>Loops Registry</h1>
          <span class="pill">loops.v1</span>
        </div>
        <div class="actions">
          ${statusFilters}
          ${loops.length ? `<button type="button" data-open="0" onclick="toggleAllLoopDiagrams(this)">Expand Diagrams</button>` : ""}
          <a class="btn" href="/loops?format=yaml&amp;status=${encodeURIComponent(filterStatus)}">Export YAML</a>
        </div>
      </div>
      <section class="grid-4">
        <div class="stat"><div class="kicker">Active Loops</div><div class="num">${activeCount}</div></div>
        <div class="stat"><div class="kicker">Need Attention</div><div class="num">${attnCount}</div></div>
        <div class="stat"><div class="kicker">Agent Sessions</div><div class="num">${agentSessCount}</div></div>
        <div class="stat"><div class="kicker">Showing (${esc(filterStatus)})</div><div class="num">${loops.length}</div></div>
      </section>
      ${filterStatus === "attention" ? `<a href="${buildUrl({ status: "active" })}#report-audit">View report audit</a>` :
        `<details class="panel" id="report-audit">
          <summary>Report audit · ${auditRows.length} loop${auditRows.length === 1 ? "" : "s"}</summary>
          ${auditRows.length ? `<div class="tbl-wrap"><table class="hq-tbl">
            <thead><tr><th>Loop</th><th>Earlier missing reports (UTC)</th><th>Possible duplicates (UTC)</th></tr></thead>
            <tbody>${auditRows.join("")}</tbody></table></div>` : "<p>No recent gaps or duplicates in this view.</p>"}
        </details>`}
      <section class="panel meta-loop-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span class="kicker">Meta-Loop Architecture · Inner Operational Loops &amp; Outer Governance Ring</span>
          <span class="mono muted">live from D1</span>
        </div>
        <div class="loop-diag-scroll">${metaLoopSvg}</div>
        <details>
          <summary class="mono muted" style="cursor:pointer;font-size:11px">Mermaid source (meta-loop)</summary>
          <pre>${esc(metaDiagram.mermaid)}</pre>
        </details>
      </section>
      <section class="panel">
        ${
          loops.length
            ? `<div class="tbl-wrap"><table class="hq-tbl"><thead><tr><th>Loop</th><th>Project</th><th>Health</th><th>Runner &amp; Schedule</th><th>Effects &amp; Cost</th><th>Sunset</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`
            : `<p class="muted">No loops match filter "${esc(filterStatus)}".</p>`
        }
      </section>
      <details class="panel">
        <summary style="cursor:pointer;font-weight:600">Register / Update Loop (loops.v1)</summary>
        <form class="hq-form" style="margin-top:10px" onsubmit="event.preventDefault(); const f = formToJson(this); f.agent_session = this.agent_session.checked; f.managed = this.managed.checked; if (f.runs_per_week !== undefined) f.runs_per_week = Number(f.runs_per_week); hqPost('/ui/api/loops', f)">
          <div class="form-row">
            <label>ID (&lt;project&gt;.&lt;name&gt;) *<input name="id" required placeholder="hq.weekly-simplifier"></label>
            <label>Name *<input name="name" required placeholder="Weekly Simplifier"></label>
            <label>Project *<input name="project" required placeholder="hq"></label>
            <label>Asked By *<input name="asked_by" required placeholder="${esc(site.ownerShort)} 2026-01-15"></label>
          </div>
          <label>Purpose *<input name="purpose" required placeholder="Weekly Sunday audit producing top 5-8 prune checklist"></label>
          <div class="form-row">
            <label>Cron (5 fields)<input name="schedule_cron" placeholder="0 20 * * 0"></label>
            <label>Timezone<input name="schedule_tz" value="America/Los_Angeles"></label>
            <label>Slack (optional)<input name="schedule_slack" placeholder="3h"></label>
            <label>Stale After *<input name="stale_after" required value="8d" placeholder="26h | 8d"></label>
          </div>
          <div class="form-row">
            <label>Runner Kind *
              <select name="runner_kind">
                <option value="AGENT_ROUTINE">AGENT_ROUTINE</option>
                <option value="GITHUB_ACTION">GITHUB_ACTION</option>
                <option value="CLOUDFLARE_CRON">CLOUDFLARE_CRON</option>
                <option value="GCP_SCHEDULER">GCP_SCHEDULER</option>
                <option value="LOCAL">LOCAL</option>
                <option value="HQ_CRON">HQ_CRON</option>
              </select>
            </label>
            <label>Runner Ref *<input name="runner_ref" required placeholder="trig_... or owner/repo:.github/workflows/x.yml"></label>
            <label>Probe Kind
              <select name="probe_kind">
                <option value="heartbeat">heartbeat</option>
                <option value="routine_last_run">routine_last_run</option>
                <option value="gh_workflow_runs">gh_workflow_runs</option>
                <option value="git_path_mtime">git_path_mtime</option>
                <option value="artifact_updated">artifact_updated</option>
                <option value="url_json_field">url_json_field</option>
              </select>
            </label>
            <label>Runs / Week<input name="runs_per_week" type="number" step="0.1" value="1"></label>
          </div>
          <div class="form-row">
            <label>Effects Level *
              <select name="effects_level">
                <option value="READ_ONLY">READ_ONLY</option>
                <option value="WRITES_OWN_DATA">WRITES_OWN_DATA</option>
                <option value="PUBLISHES">PUBLISHES</option>
                <option value="MESSAGES_PEOPLE">MESSAGES_PEOPLE</option>
                <option value="MOVES_MONEY">MOVES_MONEY</option>
              </select>
            </label>
            <label>Guardrails (required for PUBLISHES+)<input name="guardrails" placeholder="Never deletes, retires, or pushes without the owner's yes"></label>
            <label>Secrets (words only, never values)<input name="secrets_note" placeholder="HQ OAuth MCP grant"></label>
          </div>
          <div class="form-row">
            <label>Review At (YYYY-MM-DD)<input name="review_at" placeholder="2027-03-01"></label>
            <label>Ends At (YYYY-MM-DD)<input name="ends_at" placeholder="optional sunset"></label>
            <label>End Rule<input name="end_rule" placeholder="optional stop condition"></label>
          </div>
          <div class="actions">
            <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="agent_session"> agent_session (spawns LLM)</label>
            <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="managed"> managed (app-owned mirror)</label>
            <button class="primary" type="submit">Save Loop</button>
          </div>
        </form>
      </details>`,
  });
}

export function renderContextPage({
  site = DEFAULT_SITE,
  email,
  items,
  filterLifecycle = "active",
  filterKind = "all",
  filterProject = "",
  staleOnly = false,
  pendingRuleProposals = 0,
}) {
  const buildUrl = ({ lifecycle = filterLifecycle, kind = filterKind, project = filterProject, stale = staleOnly } = {}) => {
    const qs = new URLSearchParams();
    if (lifecycle && lifecycle !== "active") qs.set("lifecycle", lifecycle);
    if (kind && kind !== "all") qs.set("kind", kind);
    if (project) qs.set("project", project);
    if (stale) qs.set("stale", "1");
    return qs.toString() ? `/context?${qs.toString()}` : "/context";
  };

  const memSubtabs = renderSubtabs(
    [
      { href: "/memory", label: "Tree" },
      { href: "/rules", label: "Rules", badge: pendingRuleProposals > 0 ? String(pendingRuleProposals) : "" },
      { href: "/context", label: "Project Context" },
    ],
    "/context",
  );

  const lcFilters = [
    ["active", "active"],
    ["superseded", "superseded"],
    ["archived", "archived"],
    ["all", "all"],
  ]
    .map(([v, lbl]) => `<a class="btn ${!staleOnly && filterLifecycle === v ? "pill ok" : ""}" href="${buildUrl({ lifecycle: v, stale: false })}">${lbl}</a>`)
    .join("");
  const staleBtn = `<a class="btn ${staleOnly ? "pill warn" : ""}" href="${buildUrl({ lifecycle: "active", stale: !staleOnly })}">stale only</a>`;

  const kindFilters = ["all", "decision", "handoff", "fact", "pointer", "backlog"]
    .map((k) => `<a class="btn ${filterKind === k ? "pill ok" : ""}" href="${buildUrl({ kind: k })}">${k}</a>`)
    .join("");

  const rows = items.length
    ? items
        .map(
          (c) => `
      <div class="row">
        <div style="flex:1;min-width:260px">
          <div class="actions" style="margin-bottom:4px">
            ${c.project_slug ? `<a class="pill" href="/projects/${esc(c.project_slug)}">/${esc(c.project_slug)}</a>` : `<span class="pill">global</span>`}
            <span class="pill">${esc(c.kind)}</span>
            <span class="pill ${c.lifecycle === "active" ? "ok" : ""}">${esc(c.lifecycle)}</span>
            ${c.is_stale ? `<span class="pill warn">stale: ${esc(c.stale_reason || "outdated")}</span>` : ""}
            ${c.repo_slug ? `<span class="mono muted">${esc(c.repo_slug)}</span>` : ""}
            ${c.revision_sha ? `<span class="mono muted">@ ${esc(c.revision_sha.slice(0, 7))}</span>` : ""}
            <span class="mono muted">by ${esc(c.updated_by)} · ${esc((c.updated_at || "").slice(0, 10))}</span>
          </div>
          <h3>${esc(c.title)}</h3>
          ${c.compact_summary ? `<div class="muted" style="margin-top:3px">${esc(c.compact_summary)}</div>` : ""}
          <details style="margin-top:6px">
            <summary class="mono muted" style="cursor:pointer;font-size:11px">full note (${esc(c.id)})</summary>
            <pre>${esc(c.body)}</pre>
          </details>
          ${c.tags?.length ? `<div class="mono muted" style="margin-top:4px">${c.tags.map((t) => `#${esc(t)}`).join(" ")}</div>` : ""}
        </div>
        <div class="actions">
          ${c.lifecycle === "active" ? `<button type="button" class="danger" onclick="hqPost('/ui/api/context', { id: '${esc(c.id)}', lifecycle: 'archived', reason: 'Archived in /context' }, { msg: 'Context archived' })">Archive</button>` : ""}
        </div>
      </div>`,
        )
        .join("")
    : `<p class="muted">No project context items match this filter.</p>`;

  return renderHqLayout({
    site,
    title: "Project Context",
    active: "/memory",
    email,
    body: `
      ${memSubtabs}
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div class="actions">
          <h1>Project Context</h1>
          <span class="pill">${items.length}</span>
          ${filterProject ? `<a class="pill ok" href="${buildUrl({ project: "" })}">project: ${esc(filterProject)} ×</a>` : ""}
        </div>
        <div class="actions">${lcFilters} ${staleBtn}</div>
      </div>
      <section class="panel">
        <div class="actions">${kindFilters}</div>
      </section>
      <section class="panel">
        ${rows}
      </section>`,
  });
}

export function renderMemoryPage({
  site = DEFAULT_SITE,
  email,
  memories,
  tree = null,
  query = "",
  filterPath = "",
  filterCategory = "all",
  filterSalience = "all",
  pendingRuleProposals = 0,
}) {
  const buildMemUrl = ({ q = query, path = filterPath, category = filterCategory, salience = filterSalience } = {}) => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (path) qs.set("path", path);
    if (category && category !== "all") qs.set("category", category);
    if (salience && salience !== "all") qs.set("salience", salience);
    return qs.toString() ? `/memory?${qs.toString()}` : "/memory";
  };

  const roots = Array.isArray(tree?.roots) ? tree.roots : [];
  const rootButtons = [
    `<a class="btn ${!filterPath ? "pill ok" : ""}" href="${buildMemUrl({ path: "" })}">all (${tree?.total ?? memories.length})</a>`,
    ...roots.map((r) => {
      const isSelected = filterPath === r.path || filterPath.startsWith(`${r.path}/`);
      return `<a class="btn ${isSelected ? "pill ok" : ""}" href="${buildMemUrl({ path: r.path })}">${esc(r.path)}/ (${r.count})</a>`;
    }),
  ].join("");

  const subpaths = [];
  for (const r of roots) {
    if (filterPath === r.path || filterPath.startsWith(`${r.path}/`)) {
      for (const sp of r.subpaths || []) {
        subpaths.push(`<a class="btn ${filterPath === sp ? "pill ok" : ""}" href="${buildMemUrl({ path: sp })}">${esc(sp)}/</a>`);
      }
    }
  }

  const breadcrumb = filterPath
    ? `<div class="mono muted" style="margin-top:4px">Path: <a href="${buildMemUrl({ path: "" })}">/</a>${filterPath
        .split("/")
        .map((seg, idx, arr) => {
          const acc = arr.slice(0, idx + 1).join("/");
          return ` / <a href="${buildMemUrl({ path: acc })}">${esc(seg)}</a>`;
        })
        .join("")}</div>`
    : "";

  const cats = ["all", "preference", "rule", "person", "fact", "routine", "goal", "event"];
  const catLinks = cats
    .map((c) => `<a class="btn ${filterCategory === c ? "pill ok" : ""}" href="${buildMemUrl({ category: c })}">${c}</a>`)
    .join("");
  const pinHref = buildMemUrl({ salience: filterSalience === "pinned" ? "all" : "pinned" });

  const pinned = memories.filter((m) => m.salience === "pinned");
  const rest = memories.filter((m) => m.salience !== "pinned");

  const renderMemRow = (m) => `
    <div class="row">
      <div style="flex:1;min-width:240px">
        <div class="actions" style="margin-bottom:4px">
          <a class="pill" href="${buildMemUrl({ path: m.parent_path || m.root || "" })}">${esc(m.path)}</a>
          <span class="pill ${m.salience === "pinned" ? "ok" : ""}">${esc(m.salience)}</span>
          <span class="pill">${esc(m.category)}</span>
          ${m.enforcement === "hard_guardrail" ? `<span class="pill warn">hard guardrail</span>` : m.enforcement === "soft_preference" ? `<span class="pill">soft pref</span>` : ""}
          ${m.scope && m.scope !== "global" ? `<span class="pill">${esc(m.scope)}</span>` : ""}
          ${m.overridable === false ? `<span class="pill">locked</span>` : ""}
          ${m.expires_at ? `<span class="pill warn">expires ${esc(m.expires_at)}</span>` : ""}
          <span class="mono muted">by ${esc(m.updated_by)} · ${esc(m.updated_at.slice(0, 10))}</span>
        </div>
        ${m.title ? `<h3>${esc(m.title)}</h3>` : ""}
        <div>${esc(m.content)}</div>
        ${
          m.links?.length
            ? `<div class="actions" style="margin-top:6px">${m.links
                .map(
                  (l) =>
                    `<a class="pill" href="${buildMemUrl({ path: l.path })}">${l.direction === "in" ? "←" : "→"} ${esc(l.path)} (${esc(l.relation)})</a>`,
                )
                .join("")}</div>`
            : ""
        }
        ${m.tags?.length ? `<div class="mono muted" style="margin-top:4px">${m.tags.map((t) => `#${esc(t)}`).join(" ")}</div>` : ""}
      </div>
      <div class="actions">
        <button onclick="hqPost('/ui/api/memories', { id: '${esc(m.id)}', salience: '${m.salience === "pinned" ? "normal" : "pinned"}' })">${m.salience === "pinned" ? "Unpin" : "Pin"}</button>
        <button class="danger" onclick="hqPost('/ui/api/memories/forget', { id: '${esc(m.id)}', reason: 'Dashboard forget' })">Forget</button>
      </div>
    </div>`;

  const memSubtabs = renderSubtabs(
    [
      { href: "/memory", label: "Tree" },
      { href: "/rules", label: "Rules", badge: pendingRuleProposals > 0 ? String(pendingRuleProposals) : "" },
      { href: "/context", label: "Project Context" },
    ],
    "/memory",
  );

  return renderHqLayout({
    site,
    title: "Memory",
    active: "/memory",
    email,
    body: `
      ${memSubtabs}
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div class="actions">
          <h1>Shared Memory Tree</h1>
        </div>
        <form method="get" action="/memory" class="actions">
          <input name="q" value="${esc(query)}" placeholder="Search memories (path / EN / 中文)..." style="min-width:220px">
          ${filterPath ? `<input type="hidden" name="path" value="${esc(filterPath)}">` : ""}
          ${filterCategory !== "all" ? `<input type="hidden" name="category" value="${esc(filterCategory)}">` : ""}
          <button class="primary" type="submit">Search</button>
          ${query || filterPath ? `<a class="btn" href="/memory">Clear</a>` : ""}
        </form>
      </div>
      <section class="panel">
        <div class="kicker">Folders</div>
        <div class="actions">${rootButtons}</div>
        ${subpaths.length ? `<div class="actions">${subpaths.join("")}</div>` : ""}
        ${breadcrumb}
        <div class="actions" style="margin-top:4px">
          ${catLinks}
          <a class="btn ${filterSalience === "pinned" ? "pill ok" : ""}" href="${pinHref}">pinned only</a>
        </div>
      </section>
      <section class="panel">
        <h2>Pinned Core Memories (${pinned.length})</h2>
        <p class="muted">Always included in <code>hq_brief</code> for every connected agent.</p>
        ${pinned.length ? pinned.map(renderMemRow).join("") : `<p class="muted">No pinned memories match this filter.</p>`}
      </section>
      <section class="panel">
        <h2>Archival Memories (${rest.length})</h2>
        <p class="muted">Organized by path tree with bidirectional cross-links and FTS5 + 中文 recall. Every edit is reversible in <a href="/audit">/audit</a>.</p>
        ${rest.length ? rest.map(renderMemRow).join("") : `<p class="muted">No archival memories match this filter.</p>`}
      </section>
      <section class="panel">
        <h2>Remember Something</h2>
        <form class="hq-form" onsubmit="event.preventDefault(); const f = formToJson(this); if (f.tags) f.tags = f.tags.split(',').map((s) => s.trim()).filter(Boolean); if (f.links) f.links = f.links.split(',').map((s) => s.trim()).filter(Boolean); hqPost('/ui/api/memories', f)">
          <div class="form-row">
            <label>Path (recommended)<input name="path" value="${esc(filterPath ? `${filterPath}/` : "")}" placeholder="e.g. people/alex/dates, topics/games/favorites"></label>
            <label>Category
              <select name="category">
                <option value="preference">preference</option>
                <option value="rule">rule</option>
                <option value="person">person</option>
                <option value="fact" selected>fact</option>
                <option value="routine">routine</option>
                <option value="goal">goal</option>
                <option value="event">event</option>
              </select>
            </label>
            <label>Salience
              <select name="salience">
                <option value="pinned">pinned (always in brief)</option>
                <option value="normal" selected>normal (on recall)</option>
                <option value="low">low</option>
              </select>
            </label>
            <label>Expires At (optional ISO)<input name="expires_at" placeholder="e.g. 2027-01-15"></label>
          </div>
          <div class="form-row">
            <label>Title (optional)<input name="title" placeholder="Short heading"></label>
            <label>Scope<input name="scope" value="global" placeholder="global | project:my-project | client:claude"></label>
            <label>Enforcement
              <select name="enforcement">
                <option value="">auto (from category)</option>
                <option value="hard_guardrail">hard_guardrail</option>
                <option value="soft_preference">soft_preference</option>
                <option value="informational">informational</option>
              </select>
            </label>
          </div>
          <div class="form-row">
            <label>Cross-links (comma-separated paths/keys)<input name="links" placeholder="e.g. people/alex/dates, events/trip-2026"></label>
            <label>Tags (comma-separated)<input name="tags" placeholder="trip, travel"></label>
          </div>
          <label>Memory *<textarea name="content" required placeholder="Concise atomic fact or preference (${esc(site.privateHint)})"></textarea></label>
          <div class="actions"><button class="primary" type="submit">Save Memory</button></div>
        </form>
      </section>`,
  });
}
