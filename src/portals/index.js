// The portals this deployment ships with, for people who run HQ from a clone of this repo.
// (If you install Homeroom as a package, pass your list to createHomeroom({ portals }) instead.)
//
// A portal is an optional dashboard that plugs into HQ with its own routes, REST endpoints, MCP
// tools, native artifact slug and pinned Overview tile. See ./registry.js for the available hooks.
// Each one stays dormant until its isEnabled(env) is true. To add one, write a module that exports
// a portal object and list it here:
//
//   import { myPortal } from "./my-portal/index.js";
//
//   export const portals = [myPortal];

export const portals = [];
