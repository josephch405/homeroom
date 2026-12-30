import { HqValidationError } from "../core/guard.js";
import { baseUrl, escapeHtml as esc, htmlResponse, jsonResponse, textResponse } from "../security.js";
import { adminTabs, renderHqLayout } from "../ui/hq_pages.js";
import { catalog, install, installations, load, remove, save, validate } from "./store.js";
import { changeBinding, connections } from "./connections.js";
import { bindingView, connectionsView, sharingView } from "./connection-view.js";
import { changeSharing } from "./sharing.js";

const css = `
.electives { max-width: 700px; width: 100%; margin: 0 auto; display: grid; gap: 18px; overflow-wrap: anywhere }
.electives > *, .electives .panel > * { min-width: 0 }
.electives h1 { font-size: 28px; font-weight: 500 }
.electives h2 { font-size: 20px; font-weight: 500 }
.electives .intro { display: grid; gap: 4px }
.electives .line { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap }
.electives .mark { width: 40px; height: 40px; display: grid; place-items: center; background: var(--surface-2); border: 1px solid var(--line-strong); border-radius: 10px; color: var(--accent) }
.electives .name { display: flex; align-items: center; gap: 12px }
.electives form { display: grid; gap: 12px }
.electives form label { font-size: 13px }
.electives input:not([type=checkbox]) { width: 100%; font-size: 16px; min-height: 44px }
.electives button, .electives .btn { display: inline-flex; justify-content: center; align-items: center; min-height: 40px; font-size: 14px }
.electives button.primary { background: #5553ce }
.electives summary { cursor: pointer; font-weight: 500 }
.electives details[open] > summary { margin-bottom: 10px }
.electives .note { font-size: 13px; color:var(--fg-2) }
.electives .choices { display:grid; gap: 8px; margin: 0; padding: 0; list-style: none }
.electives .choices li { display: flex; align-items: baseline; gap: 10px }
.electives .choices .pill { flex-shrink:0; text-align:center; min-width: 56px }
.electives [hidden] { display:none }
.electives .scope-opt { display:flex; align-items:flex-start; gap:8px }
.electives .scope-opt input { flex-shrink:0; margin-top:2px }
.electives [data-secret] input { width:100%; margin:8px 0 }
.electives [data-instructions] pre { white-space:pre-wrap; overflow-wrap:anywhere }
.electives .sample { background:var(--surface-2); padding:12px; border-radius:9px }
.electives .rule { border-top:1px solid var(--line); padding-top:14px }
.electives .panel { gap:16px }
.electives ol { padding-inline-start: 22px; margin: 0 }
.electives ol li + li { margin-top: 8px }
.electives code { color:var(--fg); font-size: 13px }
.electives a.btn { color:var(--accent) }
.electives [role=alert] { color:var(--bad) }
@media(max-width:600px) { .wrap {padding:16px 12px 48px;gap:18px} .electives .panel { padding:16px } .electives button, .electives .btn { min-height:44px } }
`;

const script = `<script>
const copy = document.querySelector('[data-copy]');
copy?.addEventListener('click', async () => {
  const input = document.querySelector('[data-secret] input');
  try {
    await navigator.clipboard.writeText(input.value);
    copy.textContent = 'Copied';
  } catch {
    input.type = 'text';
    input.select();
    copy.textContent = 'Select and copy';
  }
});
window.addEventListener('pagehide', () => {
  const input = document.querySelector('[data-secret] input');
  if (input) input.value = '';
});
document.addEventListener('submit', async function(event) {
  const form = event.target;
  if (!form.dataset.action) return;
  event.preventDefault();
  if (form.dataset.confirm && !confirm(form.dataset.confirm)) return;
  const root = form.closest('[data-elective], [data-host]');
  const error = root.querySelector('[role=alert]');
  const submit = event.submitter || form.querySelector('button');
  const values = formToJson(form);
  if (root.dataset.installation) values.installation = root.dataset.installation;
  error.hidden = true;
  submit.disabled = true;
  try {
    const base = root.hasAttribute('data-host') ? '/ui/api/connections/' : '/ui/api/electives/' + root.dataset.elective + '/';
    const result = await fetch(base + form.dataset.action, {
      method: 'POST', body: JSON.stringify(values),
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hq-ui' }
    });
    const data = await result.json();
    if (!result.ok) throw Error(data.message || 'That change could not be saved.');
    if (data.token) {
      form.hidden = true;
      root.querySelector('[data-secret] input').value = data.token;
      root.querySelector('[data-secret]').hidden = false;
      root.querySelector('[data-instructions]').open = true;
      return;
    }
    if (root.hasAttribute('data-host')) return location.replace('/electives/connections');
    location.assign(form.dataset.action === 'remove' ? '/electives' : '/electives/' + root.dataset.elective);
  } catch (e) {
    error.textContent = e.message;
    error.hidden = false;
    error.focus();
    submit.disabled = false;
  }
});
</script>`;

function badge(item, row) {
  return item.setupPending?.(row) ? '<span class="pill warn">Finish setup</span>' : '<span class="pill ok">Installed</span>';
}

function panel(item, row, context, env, installed) {
  const actions = item.actions.map(a => `<li><span class="pill ${a.write ? "warn" : ""}">${a.write ? "Write" : "Read"}</span>${esc(a.title)}</li>`).join("");
  const permissions = `<ul class="choices">${actions}</ul>
    <div class="note">Connected assistants keep their existing permissions. Only those with write access can make changes.</div>`;
  return `<section class="panel" data-elective="${item.id}" data-installation="${esc(row?.installation)}">
    <div class="line"><div class="name"><span aria-hidden="true" class="mark">${item.icon || esc(item.title[0])}</span>
      <h2>${esc(item.title)}</h2></div>${row ? badge(item, row) : ""}</div>
    <div class="muted">${esc(item.description)}</div>
    <div role="alert" hidden tabindex="-1"></div>
    ${row ? `${item.render?.({ ...row, ...context }) || ""}
      ${bindingView(item, row, context)}
      ${sharingView(env, item, row, installed)}
      <details class="rule"><summary>Permissions and removal</summary>
        ${permissions}
        <p>Removing this Elective clears its settings and pending requests. Changes already sent to another service may still finish.</p>
        ${item.removalNote ? `<p>${esc(item.removalNote)}</p>` : ""}
        <form data-action="remove" data-confirm="Remove this Elective and discard pending requests?">
          <div><button class="danger">Remove ${esc(item.title)}</button></div>
        </form></details>` :
      `${permissions}<form data-action="install" class="rule">
        ${item.setupHtml || ""}
        <div class="actions"><button class="primary">Install ${esc(item.title)}</button></div>
      </form>`}
    </section>`;
}

export async function electivePage({ env, request, pathname, site, email, now }) {
  if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
  const items = catalog(env).filter(i => pathname === "/electives" || pathname === "/electives/" + i.id);
  const managing = pathname === "/electives/connections";
  if (!items.length && pathname !== "/electives" && !managing) return textResponse("Elective not found", 404);
  const origin = baseUrl(env, request);
  try {
    const installed = await installations(env);
    const hosts = managing || (pathname !== "/electives" && items.some(i => i.worker && installed.has(i.id))) ? await connections(env) : [];
    if (managing) {
      const attached = await env.DB.prepare("SELECT id, json_extract(state,'$.connection.id') AS host FROM electives").all();
      const body = adminTabs("/electives") + '<main class="electives">' +
        connectionsView(env, hosts, attached.results, origin, now) + '</main>' + script;
      return htmlResponse(renderHqLayout({ site, title: "Connections", email, active: "/admin", body, extraCss: css }));
    }
    const panels = await Promise.all(items.map(async item => {
      const row = installed.has(item.id) ? await load(env, item.id, installed.get(item.id)) : null;
      if (pathname === "/electives" && row) {
        return `<section class="panel"><div class="line"><div class="name"><span class="mark" aria-hidden="true">${item.icon || esc(item.title[0])}</span>
          <h2>${esc(item.title)}</h2>${badge(item, row)}</div><a class="btn" href="/electives/${item.id}">Manage ${esc(item.title)}</a></div></section>`;
      }
      return panel(item, row, { origin, now, hosts }, env, installed);
    }));
    const title = pathname === "/electives" ? "Electives" : items[0].title;
    const body = adminTabs("/electives") + `<main class="electives">
      ${pathname === "/electives" ? `<div class="intro"><div class="line"><h1>Electives</h1><a class="btn" href="/electives/connections">Connections</a></div>
        <div class="muted">Add tools to the assistants you’ve connected to ${esc(site.title)}.</div></div>` :
        '<div><a href="/electives">← All Electives</a></div>'}
      ${panels.join("") || '<p class="muted">This deployment has no Electives bundled.</p>'}
      </main>` + script;
    return htmlResponse(renderHqLayout({ site, title, email, active: "/admin", body, extraCss: css }));
  } catch {
    return textResponse("Electives unavailable. Check the database migrations and reload.", 503);
  }
}

// Only called after Access, origin and CSRF checks in the dashboard router.
export async function ownerAction(env, path, body, context) {
  const [, id, op] = /^\/ui\/api\/electives\/([a-z0-9_]+)\/([a-z0-9_]+)$/.exec(path) || [];
  const item = catalog(env).find(i => i.id === id);
  if (!item) return jsonResponse({ error: "unknown_elective" }, 404);
  if (op === "install") {
    await install(env, item, body, context);
  } else {
    const { installation, ...args } = body;
    if (!installation || typeof installation !== "string") throw new HqValidationError("inactive", "Reload this page.", 409);
    const row = await load(env, id, installation);
    if (op === "remove") await remove(env, row, context);
    else if (["bind", "unbind", "share"].includes(op)) {
      if (op === "share") changeSharing(env, item, row, await installations(env), args);
      else await changeBinding(env, item, row, op, args, context.now);
      await save(env, row, { ...context, action: op });
    }
    else {
      const command = item.commands?.find(c => c.name === op);
      if (!command) return jsonResponse({ error: "unknown_action" }, 404);
      await command.run({ state: row.state, settings: row.settings, now: context.now }, validate(env, command.inputSchema, args));
      await save(env, row, { ...context, action: op });
    }
  }
  return jsonResponse({ ok: true });
}
