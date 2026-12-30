// A source publishes only a declared projection. A consumer has to opt in
// in code and the owner must grant access to that specific installation.
import { z } from "zod";
import { HqValidationError } from "../core/guard.js";
import { catalog, load, validate } from "./store.js";

export function sharingChoices(env, source, installed) {
  return (source.outputs || []).flatMap(output => catalog(env)
    .filter(item => item.id !== source.id && installed.has(item.id) &&
      item.inputs?.includes(source.id + "." + output.key))
    .map(item => ({
      output: output.key, label: output.title, target: item.id, title: item.title,
      installation: installed.get(item.id), key: output.key + "." + item.id,
    })));
}

export function changeSharing(env, item, row, installed, args) {
  const { key, recipient, allow } = validate(env, z.strictObject({
    key: z.string().max(49), recipient: z.string().uuid(), allow: z.enum(["yes", "no"]),
  }), args);
  if (!sharingChoices(env, item, installed).some(c => c.key === key && c.installation === recipient))
    throw new HqValidationError("inactive", "Check the installed Electives and refresh.", 409);
  row.state.shares ??= {};
  if (allow === "yes") row.state.shares[key] = recipient;
  else delete row.state.shares[key];
}

export async function readShared(env, consumer, name, now) {
  const [id, key] = name.split(".");
  const items = catalog(env);
  const source = items.find(i => i.id === id);
  const output = source?.outputs?.find(o => o.key === key);
  const target = items.find(i => i.id === consumer.id);
  if (!output || !target?.inputs?.includes(name)) return null;
  const row = await load(env, id).catch(err => {
    if (err.code !== "inactive") throw err;
    return null;
  });
  if (row?.state.shares?.[key + "." + consumer.id] !== consumer.installation) return null;
  const value = output.read({ settings: row.settings, state: row.state, now });
  return value == null ? null : validate(env, output.schema, value);
}
