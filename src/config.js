// Per-deployment HQ configuration, resolved from Worker env vars (see wrangler.example.jsonc).
//
// Everything that used to be hardcoded for one person's hub (branding, owner name, private-folder
// exclusions, default pins, overworld layout) lives here so the core stays generic. Every setting
// is optional: a deployment with none of them set boots as a plain "HQ" with no private-folder
// rules, no pins, and no portals.
//
// Plain strings:
//   HQ_TITLE                 Brand text in the dashboard header and page titles      (default "HQ")
//   OWNER_NAME               How agents are told to refer to the human owner         (default "the owner")
//   OWNER_HANDLE             Default task owner / recipient handle                   (default "owner")
//   MCP_SERVER_NAME          Name reported by the MCP server                         (default "hq")
//   FORBIDDEN_PATH_PREFIXES  Comma-separated private folder names that must never be
//                            referenced in HQ, e.g. "journal,medical"                (default none)
//   FORBIDDEN_KEY_TERMS      Extra comma-separated key/segment terms to reject       (default none)
//   ENV_HOSTS                Comma-separated host labels for env manifests           (default below)
//
// JSON (wrangler accepts JSON values in "vars"; a JSON string works too):
//   PINNED_SHORTCUTS         [{ kind, slug, label?, icon? }] default Overview pins
//   ICON_ALIASES             { "<slug>": "<icon name>" } so your slugs pick built-in icons
//   ARTIFACT_LABELS          { "<artifact slug>": "Short label" } for artifact cards
//   OVERWORLD_REALMS         { "<project slug>": "<realm>" } default overworld grouping
//   OVERWORLD_LINKS          [{ a, b, w?, why? }] default overworld links between projects
//   MAP_TILE_PROVIDERS       Opt-in same-origin XYZ raster tile proxy (/artifacts/_tiles/:provider/:z/:x/:y).
//                            Preset list ("carto-dark,carto-light,osm") or JSON map of presets/custom HTTPS templates.

import { cleanMapTileProviders } from "./map-tiles.js";

const DEFAULT_ENV_HOSTS = Object.freeze(["desktop", "laptop", "server", "cloud", "other"]);
const TERM_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const HOST_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function str(raw, maxLen) {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (!s || s.startsWith("REPLACE_WITH_")) return "";
  return s.slice(0, maxLen);
}

function list(raw, re) {
  const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const out = [];
  for (const p of parts) {
    const s = String(p ?? "").trim().toLowerCase().replace(/\/+$/, "");
    if (s && re.test(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

function json(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function cleanPins(raw) {
  const parsed = json(raw);
  if (!Array.isArray(parsed)) return null;
  const out = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const slug = String(item.slug ?? "").trim().toLowerCase();
    if (!TERM_RE.test(slug)) continue;
    out.push({
      kind: item.kind === "project" ? "project" : "artifact",
      slug,
      ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 40) } : {}),
      ...(typeof item.icon === "string" && item.icon.trim() ? { icon: item.icon.trim().toLowerCase().slice(0, 32) } : {}),
    });
  }
  return out.slice(0, 16);
}

function cleanStringMap(raw) {
  const parsed = json(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    const key = String(k).trim().toLowerCase();
    const val = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (TERM_RE.test(key) && TERM_RE.test(val)) out[key] = val;
  }
  return out;
}

function cleanLabelMap(raw) {
  const parsed = json(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    const key = String(k).trim().toLowerCase();
    const val = typeof v === "string" ? v.trim().slice(0, 40) : "";
    if (TERM_RE.test(key) && val) out[key] = val;
  }
  return out;
}

function cleanLinks(raw) {
  const parsed = json(raw);
  if (!Array.isArray(parsed)) return [];
  const out = [];
  for (const l of parsed) {
    if (!l || typeof l !== "object") continue;
    const a = String(l.a ?? "").trim().toLowerCase();
    const b = String(l.b ?? "").trim().toLowerCase();
    if (!TERM_RE.test(a) || !TERM_RE.test(b) || a === b) continue;
    const w = Number(l.w);
    out.push({
      a,
      b,
      w: Number.isFinite(w) && w > 0 ? w : 1,
      why: typeof l.why === "string" ? l.why.trim().slice(0, 120) : "",
    });
  }
  return out.slice(0, 64);
}

function build(env) {
  const forbiddenPathPrefixes = list(env?.FORBIDDEN_PATH_PREFIXES, TERM_RE);
  const forbiddenKeyTerms = list(env?.FORBIDDEN_KEY_TERMS, TERM_RE);
  const envHosts = list(env?.ENV_HOSTS, HOST_RE);
  return Object.freeze({
    title: str(env?.HQ_TITLE, 60) || "HQ",
    ownerName: str(env?.OWNER_NAME, 40) || "the owner",
    // Short label for buttons/diagrams ("Sam Approval Gate" vs the default "Owner Approval Gate").
    ownerShort: str(env?.OWNER_NAME, 40) || "Owner",
    ownerHandle: list(env?.OWNER_HANDLE, TERM_RE)[0] || "owner",
    // OpenAPI document title: "Sam HQ API" when an owner name is set, else "HQ API".
    apiTitle: str(env?.OWNER_NAME, 40) ? `${str(env.OWNER_NAME, 40)} HQ API` : "HQ API",
    mcpServerName: list(env?.MCP_SERVER_NAME, TERM_RE)[0] || "hq",
    forbiddenPathPrefixes: Object.freeze(forbiddenPathPrefixes),
    forbiddenKeyTerms: Object.freeze(forbiddenKeyTerms),
    envHosts: Object.freeze(envHosts.length ? envHosts : [...DEFAULT_ENV_HOSTS]),
    // null = not configured, so callers fall back to the enabled portals' own pins.
    pinnedShortcuts: cleanPins(env?.PINNED_SHORTCUTS),
    iconAliases: Object.freeze(cleanStringMap(env?.ICON_ALIASES)),
    artifactLabels: Object.freeze(cleanLabelMap(env?.ARTIFACT_LABELS)),
    overworldRealms: Object.freeze(cleanStringMap(env?.OVERWORLD_REALMS)),
    overworldLinks: Object.freeze(cleanLinks(env?.OVERWORLD_LINKS)),
    mapTileProviders: Object.freeze(cleanMapTileProviders(env?.MAP_TILE_PROVIDERS)),
  });
}

/** Config for a deployment that sets nothing. Also what unit tests get when they pass no env. */
export const DEFAULT_HQ_CONFIG = build({});

const cache = new WeakMap();

/** Resolves (and caches per env object) the HQ configuration for this deployment. */
export function resolveHqConfig(env) {
  if (!env || typeof env !== "object") return DEFAULT_HQ_CONFIG;
  let cfg = cache.get(env);
  if (!cfg) {
    cfg = build(env);
    cache.set(env, cfg);
  }
  return cfg;
}
