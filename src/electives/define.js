import { HqValidationError } from "../core/guard.js";
import { load, save, validate } from "./store.js";
import { readShared } from "./sharing.js";

// Trusted, bundled modules only. An Elective is a portal with dashboard-managed
// installation and named tools. No dynamic imports or URL/command dispatch.
export function defineElective(definition) {
  const { id, title, description, settings, actions } = definition;
  if (typeof id !== "string" || id === "connections" || !/^[a-z][a-z0-9_]{0,23}$/.test(id) || !title || !description || !settings?.safeParse ||
      !Array.isArray(actions) || !actions.length) throw new TypeError("Invalid Elective definition");
  const names = new Set();
  const { worker, outputs = [], inputs = [] } = definition;
  if (worker && (!Array.isArray(worker.permissions) || !worker.permissions.length ||
      typeof worker.start !== "function" || typeof worker.exchange !== "function"))
    throw new TypeError("Invalid Elective worker");
  for (const entries of [worker?.permissions || [], outputs]) {
    const keys = new Set();
    for (const entry of entries) {
      if (!/^[a-z][a-z0-9_]{0,23}$/.test(entry.key || "") || !entry.title || keys.has(entry.key) || entry.key === "host")
        throw new TypeError("Invalid or duplicate Elective capability");
      keys.add(entry.key);
    }
  }
  if (outputs.some(o => !o.schema?.safeParse || typeof o.read !== "function") ||
      inputs.some(k => !/^[a-z][a-z0-9_]{0,23}\.[a-z][a-z0-9_]{0,23}$/.test(k)))
    throw new TypeError("Invalid Elective data sharing");
  for (const a of actions) {
    if (typeof a?.name !== "string" || !/^[a-z][a-z0-9_]{0,30}$/.test(a.name) || names.has(a.name) || !a.inputSchema?.safeParse ||
        !a.title || !a.description || typeof a.write !== "boolean" || typeof a.run !== "function") {
      throw new TypeError("Invalid or duplicate Elective action");
    }
    names.add(a.name);
  }
  return {
    id,
    elective: definition,
    isEnabled: env => !!env.DB,
    registerMcpTools(server, env, { installations, wrapTool, getPolicy, nowMs, readOnly, mutating, actor, origin }) {
      const installation = installations?.get(id);
      if (!installation) return;
      for (const { name, title, description, inputSchema, write, run, external = false } of actions) {
        server.registerTool("hq_" + id + "_" + name, {
          title, description, inputSchema,
          annotations: { ...(write ? mutating : readOnly), openWorldHint: external },
        }, wrapTool(async args => {
          const input = validate(env, inputSchema, args);
          const row = await load(env, id, installation);
          const context = { actor: (await getPolicy()).label || actor, via: "mcp", action: name, now: nowMs() };
          try {
            const shared = key => readShared(env, row, key, context.now);
            const result = await run({ env, origin, settings: row.settings, state: row.state, shared, ...context }, input);
            if (write) await save(env, row, context);
            return result;
          } catch (err) {
            if (err instanceof HqValidationError) throw err;
            throw new HqValidationError("unavailable", "Check this Elective in the dashboard.", 503);
          }
        }, { write, getPolicy }));
      }
    },
  };
}
