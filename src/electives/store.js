import { assertSafePayload, cleanActor, guardPolicyFromConfig, HqValidationError } from "../core/guard.js";
import { resolveHqConfig } from "../config.js";
import { newId } from "../security.js";
import { enabledPortals } from "../portals/registry.js";

export function catalog(env) {
  return enabledPortals(env).filter(p => p.elective).map(p => p.elective);
}

export async function installations(env) {
  if (!catalog(env).length) return new Map();
  try {
    const { results } = await env.DB.prepare("SELECT id, installation FROM electives").all();
    return new Map(results.map(r => [r.id, r.installation]));
  } catch (err) {
    // Preserve core discovery during a rolling upgrade. No implicit installs.
    if (/no such table: (?:main\.)?electives/i.test(String(err))) return new Map();
    throw err;
  }
}

export function validate(env, schema, input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HqValidationError("invalid_input", "Check the settings or input and try again.");
  assertSafePayload(parsed.data, "$", guardPolicyFromConfig(resolveHqConfig(env)));
  return parsed.data;
}

export async function load(env, id, installation) {
  const row = await env.DB.prepare("SELECT * FROM electives WHERE id = ?").bind(id).first();
  if (!row || (installation && installation !== row.installation)) {
    throw new HqValidationError("inactive", "This installation is no longer active. Refresh your tools.", 409);
  }
  return { ...row, settings: JSON.parse(row.settings), state: JSON.parse(row.state) };
}

// The audit and the conditional write commit together. Never copy settings,
// inputs or results to the audit log. Never auto-replay an external action.
export async function commit(db, statement, row, { actor, via, action, now }, entity = "elective") {
  const audit = db.prepare(`INSERT INTO audit_log
    (id, actor, via, action, entity_type, entity_id, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
    .bind(newId("aud"), cleanActor(actor), via, action, entity, row.id, new Date(now).toISOString());
  const [write] = await db.batch([statement, audit]);
  if (!write.meta.changes) throw new HqValidationError("changed", "This Elective changed. Refresh the page or check its status.", 409);
}

export async function install(env, item, input, context) {
  const settings = validate(env, item.settings, input);
  const statement = env.DB.prepare("INSERT INTO electives (id, installation, settings) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
    .bind(item.id, crypto.randomUUID(), JSON.stringify(settings));
  await commit(env.DB, statement, item, { ...context, action: "install" });
}

export async function remove(env, row, context) {
  const statement = env.DB.prepare("DELETE FROM electives WHERE id = ? AND installation = ? AND revision = ?")
    .bind(row.id, row.installation, row.revision);
  await commit(env.DB, statement, row, { ...context, action: "remove" });
}

export async function save(env, row, context) {
  const state = JSON.stringify(row.state);
  if (new TextEncoder().encode(state).length > 512 * 1024) {
    throw new HqValidationError("full", "Finish pending requests before adding more.", 429);
  }
  // Check first attachment atomically, even if the host was revoked while
  // the owner form was being submitted.
  const host = row.state.connection?.id;
  const condition = host ? " AND EXISTS (SELECT 1 FROM elective_connections WHERE id=?)" : "";
  const statement = env.DB.prepare("UPDATE electives SET state = ?, revision = revision + 1 WHERE id = ? AND installation = ? AND revision = ?" + condition)
    .bind(state, row.id, row.installation, row.revision, ...(host ? [host] : []));
  await commit(env.DB, statement, row, context);
}
