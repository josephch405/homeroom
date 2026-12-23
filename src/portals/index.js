// The portals this deployment ships with. Each one stays dormant until its isEnabled(env) is true.
//
// A portal is an optional dashboard that plugs into HQ with its own routes, REST endpoints, MCP
// tools, native artifact slug and pinned Overview tile. See ./registry.js for the available hooks.
// To add one, write a module that exports a portal object and return it here:
//
//   import { myPortal } from "./my-portal/index.js";
//
//   export function portals() {
//     return [myPortal];
//   }
//
// It is a function (not a constant) so the list is built on first use: portals import core modules
// that in turn import the registry, and a lazy list keeps that import cycle harmless.

export function portals() {
  return [];
}
