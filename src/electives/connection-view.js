import { escapeHtml as esc } from "../security.js";
import { catalog } from "./store.js";
import { sharingChoices } from "./sharing.js";

const manage = '<a href="/electives/connections">Manage connections</a>';
const iso = ms => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function seen(host, now) {
  if (!host?.last_seen) return '<span class="pill">Waiting for first check-in</span>';
  const recent = now - host.last_seen < 600000;
  return `<span class="pill ${recent ? "ok" : ""}">${recent ? "Recently seen" : "Last seen"} · ${iso(host.last_seen)}</span>`;
}

export function connectionsView(env, hosts, attached, origin, now) {
  const items = catalog(env).filter(i => i.worker);
  const panels = hosts.map(host => {
    const linked = attached.filter(x => x.host === host.id).map(x => x.id);
    const supported = items.filter(i => linked.includes(i.id) || i.worker.permissions.some(p => host.capabilities.includes(i.id + "." + p.key)));
    return `<section class="panel" data-host>
      <div class="line"><h2>${esc(host.name)}</h2>${seen(host, now)}</div>
      ${supported.map(i => `<div class="line"><a href="/electives/${i.id}">${esc(i.title)}</a>
        <span class="note">${linked.includes(i.id) ? "Connected" : "Available"}</span></div>`).join("")}
      ${!linked.length ? '<p class="note">No Elective has access yet.</p>' : ""}
      <div role="alert" hidden tabindex="-1"></div>
      <form data-action="revoke" data-confirm="Revoke this connection for every Elective? This clears linked reports and pending remote work. An upload already underway may finish.">
        <input type="hidden" name="id" value="${esc(host.id)}"><div><button class="danger">Revoke connection</button></div>
      </form></section>`;
  }).join("");
  return `<div><a href="/electives">← All Electives</a></div>
    <div class="intro"><div class="line"><h1>Connections</h1><a href="/electives/connections">Refresh</a></div>
      <div class="muted">Use a trusted computer, server or scheduled container. One connection can serve several Electives. You choose what each can do.</div></div>
    ${panels}
    <section class="panel" data-host>
      <h2>Add a connection</h2>
      <div role="alert" hidden tabindex="-1"></div>
      <form data-action="create"><label>Name<input name="name" placeholder="e.g. Home server" maxlength="48" required autocomplete="off"></label>
        <div><button class="primary">Create connection</button></div></form>
      <div hidden data-secret>
        <strong>Save this token now. It is shown once.</strong>
        <p class="note">Store it as HOMEROOM_CONNECTION_TOKEN in the host’s secret settings. Keep it out of chat and source control.</p>
        <input readonly aria-label="Connection token" autocomplete="off" type="password">
        <div class="actions"><button type="button" data-copy>Copy token</button><a href="/electives/connections">Done</a></div>
      </div>
      <details class="rule" data-instructions><summary>Set up your host</summary>
        <ol><li>Set <code>HOMEROOM_URL</code> to <code>${esc(origin)}</code> and save the token on the host.</li>
        <li>Run the adapter for the Electives you want. It checks in over HTTPS. No inbound port is needed.</li>
        <li>Refresh this page. Open an available Elective and grant its permissions.</li></ol>
        ${items.map(i => i.worker.setupHtml || "").join("")}
      </details>
    </section>`;
}

export function bindingView(item, row, { hosts, now }) {
  const worker = item.worker;
  if (!worker) return "";
  const link = row.state.connection;
  if (link) {
    const host = hosts.find(h => h.id === link.id);
    const granted = worker.permissions.filter(p => link.permissions.includes(p.key));
    const missing = granted.some(p => !host?.capabilities.includes(item.id + "." + p.key));
    return `<div class="rule intro"><div class="line"><h3>${esc(host?.name || "Unavailable connection")}</h3>${seen(host, now)}</div>
      <ul>${granted.map(p => `<li>${esc(p.title)}</li>`).join("")}</ul>
      ${missing ? '<div class="banner">This host no longer offers every selected permission. Check its configuration.</div>' : ""}
      <form data-action="unbind" data-confirm="Disconnect this Elective? This clears its linked reports and pending remote work. An upload already underway may finish.">
        <input type="hidden" name="binding" value="${esc(link.binding)}">
        <div class="actions"><button>Disconnect ${esc(item.title)}</button>${manage}</div></form></div>`;
  }
  if (worker.available && !worker.available(row)) return "";
  const options = hosts.map(host => {
    const supported = worker.permissions.filter(p => host.capabilities.includes(item.id + "." + p.key));
    if (!supported.length) return "";
    return `<form data-action="bind" class="sample"><input type="hidden" name="host" value="${esc(host.id)}">
      <div class="line"><strong>${esc(host.name)}</strong>${seen(host, now)}</div>
      ${supported.map(p => `<label class="scope-opt"><input type="checkbox" name="${p.key}">${esc(p.title)}</label>`).join("")}
      <div><button class="primary">Connect ${esc(item.title)}</button></div></form>`;
  }).join("");
  return `<details class="rule"><summary>Use a computer or container</summary>
    <p class="note">${esc(worker.description)}</p>
    ${options || '<p>No compatible connection has checked in yet. Add a connection to see setup instructions.</p>'}
    ${manage}</details>`;
}

export function sharingView(env, item, row, installed) {
  const choices = sharingChoices(env, item, installed);
  if (!choices.length) return "";
  return `<details class="rule"><summary>Share with another Elective</summary>
    ${choices.map(c => {
      const on = row.state.shares?.[c.key] === c.installation;
      return `<form data-action="share"><input type="hidden" name="key" value="${esc(c.key)}">
        <input type="hidden" name="recipient" value="${esc(c.installation)}">
        <input type="hidden" name="allow" value="${on ? "no" : "yes"}">
        <div class="line"><span>${esc(c.label)} → ${esc(c.title)}</span><button>${on ? "Stop sharing" : "Allow sharing"}</button></div></form>`;
    }).join("")}</details>`;
}
