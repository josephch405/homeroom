// Portal registry (core side).
//
// A portal is an optional, self-contained dashboard that plugs into HQ: its own routes, REST
// endpoints, MCP tools, a "native" artifact slug, and a pinned Overview tile. Core HQ never imports
// a portal directly. It only walks the list given to createHomeroom({ portals }), so a deployment
// with an empty list (the default) boots with zero portal code or dependencies.
//
// Portal shape (every hook is optional except id and isEnabled):
//   id                      short unique name
//   isEnabled(env)          whether this deployment turned the portal on
//   pin                     { kind, slug, label, icon } default Overview pin
//   iconAliases             { "<slug>": "<built-in icon name>" }
//   artifact                native artifact mapping, see src/artifacts.js (slug, htmlKey, dataKey, urls, ...)
//   handlePublicRoute(ctx)  runs BEFORE Cloudflare Access auth; the portal must authenticate itself
//   handleRoute(ctx)        runs after Access auth (human browser session)
//   handleApiRoute(ctx)     runs inside /api/v1/* after Bearer auth and scope checks
//   openApiPaths(env)       extra OpenAPI path items
//   registerMcpTools(server, env, helpers)
//   loadTile(ctx)           live glance data for the portal's pinned tile and artifact card
//
// Route hooks return a Response, or null/undefined to let core routing continue.

const OVERWORLD_PIN = Object.freeze({ kind: "artifact", slug: "overworld", label: "Overworld", icon: "overworld" });

let registered = [];

/** Sets this deployment's portals. Called once at startup by createHomeroom(). */
export function setPortals(portals) {
  if (!Array.isArray(portals)) throw new TypeError("portals must be an array of portal objects");
  const seen = new Set();
  for (const p of portals) {
    if (typeof p?.id !== "string" || !p.id || typeof p.isEnabled !== "function") {
      throw new TypeError("every portal needs an id and an isEnabled(env) function");
    }
    if (seen.has(p.id)) throw new TypeError(`duplicate portal id: ${p.id}`);
    seen.add(p.id);
  }
  registered = [...portals];
}

export function enabledPortals(env) {
  return registered.filter((p) => {
    try {
      return Boolean(p?.isEnabled?.(env));
    } catch {
      return false;
    }
  });
}

/** Native artifact mapping for `slug` when an enabled portal owns it, else null. */
export function portalArtifact(env, slug) {
  for (const p of enabledPortals(env)) {
    if (p.artifact?.slug === slug) return p.artifact;
  }
  return null;
}

export function portalArtifacts(env) {
  return enabledPortals(env)
    .map((p) => p.artifact)
    .filter(Boolean);
}

/** Overview pins shown until the owner saves their own: PINNED_SHORTCUTS, else portal pins + Overworld. */
export function defaultPinnedShortcuts(env, config) {
  if (Array.isArray(config?.pinnedShortcuts)) return config.pinnedShortcuts.map((s) => ({ ...s }));
  const pins = enabledPortals(env)
    .map((p) => p.pin)
    .filter(Boolean)
    .map((s) => ({ ...s }));
  return [...pins, { ...OVERWORLD_PIN }];
}

/** Icon aliases contributed by enabled portals, overridden by the deployment's ICON_ALIASES. */
export function iconAliases(env, config) {
  const out = {};
  for (const p of enabledPortals(env)) Object.assign(out, p.iconAliases ?? {});
  return { ...out, ...(config?.iconAliases ?? {}) };
}

/** Runs the first matching portal route hook (`handlePublicRoute`, `handleRoute`, `handleApiRoute`). */
export async function runPortalHook(env, hook, ctx) {
  for (const p of enabledPortals(env)) {
    if (typeof p[hook] !== "function") continue;
    const res = await p[hook](ctx);
    if (res) return res;
  }
  return null;
}

/** Loads every enabled portal's live tile; a failing portal is skipped, never fatal to the page. */
export async function loadPortalTiles(env, ctx) {
  const tiles = await Promise.all(
    enabledPortals(env).map(async (p) => {
      if (typeof p.loadTile !== "function") return null;
      try {
        return await p.loadTile({ env, ...ctx });
      } catch {
        return null;
      }
    }),
  );
  return tiles.filter(Boolean);
}
