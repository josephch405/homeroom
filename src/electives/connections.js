import { z } from "zod";
import { assertSafePayload, guardPolicyFromConfig, HqValidationError } from "../core/guard.js";
import { resolveHqConfig } from "../config.js";
import { jsonResponse, newId, randomToken, sha256Hex } from "../security.js";
import { catalog, commit, load, save, validate } from "./store.js";

const name = z.string().trim().min(1).max(48).refine(s => /^[\p{L}\p{N}][\p{L}\p{N} ._'’-]*$/u.test(s) && !/[\w-]{26}/.test(s));
const hello = z.strictObject({
  capabilities: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,23}\.[a-z][a-z0-9_]{0,23}$/)).min(1).max(64),
});
const id = z.string().regex(/^host_[\w-]{16}$/);
const reject = (status = 403) => jsonResponse({ error: "connection_rejected" }, status);

export async function connections(env) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, capabilities, last_seen FROM elective_connections ORDER BY name"
  ).all();
  return results.map(c => ({ ...c, capabilities: JSON.parse(c.capabilities) }));
}

// Access-authenticated owner routes only. A connection never receives an HQ client token.
export async function manageConnection(env, path, body, ctx) {
  const db = env.DB;
  if (path === "/ui/api/connections/create") {
    const input = validate(env, z.strictObject({ name }), body);
    const token = "hq_host_" + randomToken();
    const host = newId("host");
    const stmt = db.prepare(`INSERT INTO elective_connections (id,name,token_hash,created_at)
      VALUES (?,?,?,?) ON CONFLICT(name) DO NOTHING`).bind(host, input.name, await sha256Hex(token), ctx.now);
    await commit(db, stmt, { id: host }, { ...ctx, action: "create" }, "connection");
    return jsonResponse({ id: host, token });
  }
  if (path === "/ui/api/connections/revoke") {
    const input = validate(env, z.strictObject({ id }), body);
    const stmt = db.prepare("DELETE FROM elective_connections WHERE id=?").bind(input.id);
    await commit(db, stmt, input, { ...ctx, action: "revoke" }, "connection");
    return jsonResponse({ ok: true });
  }
  return reject(404);
}

export async function changeBinding(env, item, row, op, input, now) {
  if (op === "unbind") {
    const { binding } = validate(env, z.strictObject({ binding: z.string().uuid() }), input);
    if (binding !== row.state.connection?.binding) throw new HqValidationError("inactive", "Refresh the page.", 409);
    delete row.state.connection;
    return;
  }
  const worker = item.worker;
  if (!worker || row.state.connection) throw new HqValidationError("bound", "Check the connection first.", 409);
  const fields = Object.fromEntries(worker.permissions.map(p => [p.key, z.literal("on").optional()]));
  const parsed = validate(env, z.strictObject({ host: id, ...fields }), input);
  const target = (await connections(env)).find(c => c.id === parsed.host);
  const permissions = worker.permissions.filter(p => parsed[p.key] === "on").map(p => p.key);
  if (!target || !permissions.length || !permissions.every(k => target.capabilities.includes(item.id + "." + k)))
    throw new HqValidationError("permission", "Choose a connection and at least one supported permission.");
  const data = worker.start({ settings: row.settings, state: row.state, permissions, now });
  row.state.connection = { id: target.id, binding: crypto.randomUUID(), permissions, data };
}

function matches(item, link, host, capabilities) {
  return item?.worker && link?.id === host && link.permissions.length > 0 &&
    link.permissions.every(k => item.worker.permissions.some(p => p.key === k) && capabilities.includes(item.id + "." + k));
}

// A host initiates all traffic. The only destinations are bundled adapters
// granted by the owner, with a new binding id on each attachment.
export async function connectionRequest({ env, request, pathname, now }) {
  if (request.method !== "POST") return reject(405);
  const token = /^Bearer (hq_host_[\w-]{43})$/.exec(request.headers.get("Authorization") || "")?.[1];
  if (!token) return reject(401);
  try {
    const db = env.DB;
    const host = await db.prepare("SELECT id,capabilities,last_seen FROM elective_connections WHERE token_hash=?")
      .bind(await sha256Hex(token)).first();
    if (!host) return reject(401);
    const length = Number(request.headers.get("Content-Length"));
    if (!(length > 0 && length <= 192 * 1024)) return reject(413);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length !== length) return reject(400);
    let body;
    try { body = JSON.parse(raw); } catch { return reject(400); }
    const time = now();
    const items = catalog(env);
    if (pathname === "/oauth/connections/hello") {
      const parsed = hello.safeParse(body);
      if (!parsed.success) return reject(400);
      // Never persist arbitrary strings submitted by a machine.
      const supported = items.flatMap(item => item.worker?.permissions.map(p => item.id + "." + p.key) || []);
      const capabilities = supported.filter(key => parsed.data.capabilities.includes(key)).sort();
      const encoded = JSON.stringify(capabilities);
      // Limit writes from an idle worker. A heartbeat is not a job receipt.
      if (host.capabilities !== encoded || !host.last_seen || time - host.last_seen >= 60000) {
        const result = await db.prepare("UPDATE elective_connections SET capabilities=?, last_seen=? WHERE id=?")
          .bind(encoded, time, host.id).run();
        if (!result.meta.changes) return reject(401);
      }
      const { results } = await db.prepare(`SELECT id, json_extract(state,'$.connection.binding') AS binding,
        json_extract(state,'$.connection.permissions') AS permissions FROM electives
        WHERE json_extract(state,'$.connection.id')=?`).bind(host.id).all();
      const bindings = [];
      for (const entry of results) {
        const permissions = JSON.parse(entry.permissions);
        if (matches(items.find(i => i.id === entry.id), { id: host.id, permissions }, host.id, capabilities))
          bindings.push({ elective: entry.id, binding: entry.binding, permissions });
      }
      return jsonResponse({ bindings });
    }
    const [, elective, binding, op] = /^\/oauth\/connections\/([a-z0-9_]+)\/([a-f0-9-]{36})\/(poll|confirm|finish)$/.exec(pathname) || [];
    const item = items.find(i => i.id === elective);
    if (!item?.worker) return reject();
    const row = await load(env, item.id);
    const link = row.state.connection;
    if (!matches(item, link, host.id, JSON.parse(host.capabilities)) || binding !== link.binding) return reject();
    assertSafePayload(body, "$", guardPolicyFromConfig(resolveHqConfig(env)));
    const before = JSON.stringify(link.data);
    const result = await item.worker.exchange({ settings: row.settings, state: link.data, permissions: link.permissions }, op, body, time);
    if (before !== JSON.stringify(link.data))
      await save(env, row, { actor: host.id, via: "system", action: op, now: time });
    return jsonResponse(result);
  } catch (err) {
    return reject(err instanceof HqValidationError ? (err.code === "inactive" ? 403 : err.status) : 503);
  }
}
