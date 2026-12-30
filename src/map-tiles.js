// Same-origin XYZ raster map tile proxy for HQ artifacts (/artifacts/_tiles/:provider/:z/:x/:y).
//
// Keeps artifact CSP locked at `img-src 'self' data:` while letting artifacts use standard
// slippy-map libraries (Leaflet, OpenLayers, etc.) with real street tiles:
//   - Only configured providers are enabled (off by default on fresh installs).
//   - Strictly validates integer z/x/y bounds and drops incoming query strings (no exfil channel).
//   - Keeps custom WMTS templates and optional API keys server-side (via Worker secrets).
//   - Validates upstream image Content-Type and size, and edge-caches tiles in Cloudflare Cache API.

import { withSecurityHeaders } from "./security.js";

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SUBDOMAIN_RE = /^[a-z0-9-]{1,12}$/;
// Prefix-scoping ensures a tile provider can only read dedicated tile secrets, never core or portal secrets.
const SECRET_ENV_RE = /^MAP_TILE_[A-Z0-9_]{1,39}$/;
const INT_RE = /^\d{1,8}$/;
const TILE_EXT_RE = /\.(?:png|webp|jpe?g|avif)$/i;
const ALLOWED_IMAGE_MIME_RE = /^image\/(?:png|webp|jpeg|avif)(?:\s*;|$)/i;
const MAX_TILE_BYTES = 2 * 1024 * 1024; // 2 MiB safety cap per tile
const MAX_PROVIDERS = 16;
const CLIENT_CACHE_CONTROL = "private, max-age=86400";
const EDGE_CACHE_CONTROL = "public, max-age=604800";
const USER_AGENT = "homeroom-map-tiles/1.0";

export const MAP_TILE_PRESETS = Object.freeze({
  "esri-dark": Object.freeze({
    id: "esri-dark",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    subdomains: Object.freeze([]),
    min_zoom: 0,
    max_zoom: 16,
    attribution: "© Esri, HERE, Garmin, © OpenStreetMap contributors",
  }),
  "esri-light": Object.freeze({
    id: "esri-light",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    subdomains: Object.freeze([]),
    min_zoom: 0,
    max_zoom: 16,
    attribution: "© Esri, HERE, Garmin, © OpenStreetMap contributors",
  }),
  "esri-street": Object.freeze({
    id: "esri-street",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    subdomains: Object.freeze([]),
    min_zoom: 0,
    max_zoom: 19,
    attribution: "© Esri, © OpenStreetMap contributors",
  }),
  "esri-imagery": Object.freeze({
    id: "esri-imagery",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    subdomains: Object.freeze([]),
    min_zoom: 0,
    max_zoom: 19,
    attribution: "© Esri, Maxar, Earthstar Geographics",
  }),
  osm: Object.freeze({
    id: "osm",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    subdomains: Object.freeze([]),
    min_zoom: 0,
    max_zoom: 19,
    attribution: "© OpenStreetMap contributors",
  }),
});

function isForbiddenHost(rawHost) {
  const host = String(rawHost || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  // Reject IPv6 brackets or raw IPv4 addresses (prevents metadata/loopback/RFC1918 SSRF).
  if (host.startsWith("[") || host.includes(":") || /^\d+(?:\.\d+){1,3}$/.test(host)) {
    return true;
  }
  return false;
}

function shortTag(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function clampZoom(raw, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(22, Math.trunc(n)));
}

function cleanCustomProvider(id, spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return null;
  const url = typeof spec.url === "string" ? spec.url.trim() : "";
  if (!url || url.length > 512) return null;
  if (!url.includes("{z}") || !url.includes("{x}") || !url.includes("{y}")) return null;

  let subdomains = [];
  if (Array.isArray(spec.subdomains)) {
    subdomains = spec.subdomains
      .map((s) => String(s ?? "").trim().toLowerCase())
      .filter((s) => SUBDOMAIN_RE.test(s))
      .slice(0, 8);
  } else if (typeof spec.subdomains === "string" && spec.subdomains.trim()) {
    subdomains = spec.subdomains
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => SUBDOMAIN_RE.test(s))
      .slice(0, 8);
  }
  if (url.includes("{s}") && subdomains.length === 0) return null;

  let secret_env = null;
  if (spec.secret_env !== undefined && spec.secret_env !== null && spec.secret_env !== "") {
    const envName = String(spec.secret_env).trim();
    if (!SECRET_ENV_RE.test(envName)) return null;
    secret_env = envName;
  }
  if (url.includes("{key}") && !secret_env) return null;

  const sampleUrl = url
    .replaceAll("{s}", subdomains[0] || "a")
    .replaceAll("{z}", "1")
    .replaceAll("{x}", "1")
    .replaceAll("{y}", "1")
    .replaceAll("{key}", "samplekey");

  let parsed;
  try {
    parsed = new URL(sampleUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (isForbiddenHost(parsed.hostname)) return null;

  const min_zoom = clampZoom(spec.min_zoom, 0);
  const max_zoom = Math.max(min_zoom, clampZoom(spec.max_zoom, 19));
  const attribution = typeof spec.attribution === "string" ? spec.attribution.trim().slice(0, 120) : "";

  return Object.freeze({
    id,
    url,
    subdomains: Object.freeze(subdomains),
    min_zoom,
    max_zoom,
    attribution,
    ...(secret_env ? { secret_env } : {}),
    tag: shortTag(`${url}|${subdomains.join(",")}`),
  });
}

function addPreset(out, id, presetKey) {
  const preset = MAP_TILE_PRESETS[presetKey];
  if (!preset) return;
  out[id] = Object.freeze({ ...preset, id, tag: shortTag(preset.url) });
}

/**
 * Resolves `MAP_TILE_PROVIDERS` from wrangler vars.
 * Accepts:
 *   - Comma-separated preset list: `"carto-dark,carto-light,osm"`
 *   - Array of preset names: `["carto-dark", "osm"]`
 *   - Object map: `{ "carto-dark": true, "custom": { "url": "https://.../{z}/{x}/{y}.png", "max_zoom": 19 } }`
 */
export function cleanMapTileProviders(raw) {
  if (!raw) return {};

  let parsed = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("REPLACE_WITH_")) return {};
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return {};
      }
    } else {
      parsed = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
    }
  }

  const out = {};
  let count = 0;

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (count >= MAX_PROVIDERS) break;
      const key = String(item ?? "").trim().toLowerCase();
      if (PROVIDER_ID_RE.test(key) && MAP_TILE_PRESETS[key] && !out[key]) {
        addPreset(out, key, key);
        count += 1;
      }
    }
    return out;
  }

  if (parsed && typeof parsed === "object") {
    for (const [rawId, val] of Object.entries(parsed)) {
      if (count >= MAX_PROVIDERS) break;
      const id = String(rawId).trim().toLowerCase();
      if (!PROVIDER_ID_RE.test(id) || out[id]) continue;
      if (val === true) {
        if (MAP_TILE_PRESETS[id]) {
          addPreset(out, id, id);
          count += 1;
        }
      } else if (typeof val === "string") {
        const presetName = val.trim().toLowerCase();
        if (MAP_TILE_PRESETS[presetName]) {
          addPreset(out, id, presetName);
          count += 1;
        }
      } else if (val && typeof val === "object") {
        const cleaned = cleanCustomProvider(id, val);
        if (cleaned) {
          out[id] = cleaned;
          count += 1;
        }
      }
    }
  }

  return out;
}

/** Public, sanitized provider list (never leaks upstream URL templates or secret env names). */
export function listMapTileProviders(providers) {
  return Object.values(providers || {}).map((p) => ({
    id: p.id,
    min_zoom: p.min_zoom,
    max_zoom: p.max_zoom,
    attribution: p.attribution,
    tile_url: `/artifacts/_tiles/${p.id}/{z}/{x}/{y}.png`,
  }));
}

function tileResponse(body, contentType) {
  const headers = withSecurityHeaders({
    "Content-Type": contentType,
    "Content-Disposition": "inline",
  });
  headers.set("Cache-Control", CLIENT_CACHE_CONTROL);
  return new Response(body, { status: 200, headers });
}

function errorText(message, status, extra) {
  return new Response(message, {
    status,
    headers: withSecurityHeaders({ "Content-Type": "text/plain; charset=utf-8", ...(extra ?? {}) }),
  });
}

async function readLimitedBytes(response, maxBytes) {
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function handleArtifactMapTileRequest(
  request,
  env,
  { providers, providerId, rawZ, rawX, rawY, fetchImpl = fetch, cache, ctx } = {},
) {
  if (request.method !== "GET") {
    return errorText("Method not allowed", 405, { Allow: "GET" });
  }
  const id = String(providerId || "").trim().toLowerCase();
  const provider = PROVIDER_ID_RE.test(id) ? providers?.[id] : null;
  if (!provider) {
    return errorText("Map tile provider not found", 404);
  }

  const cleanY = String(rawY || "").replace(TILE_EXT_RE, "");
  if (!INT_RE.test(String(rawZ || "")) || !INT_RE.test(String(rawX || "")) || !INT_RE.test(cleanY)) {
    return errorText("Invalid tile coordinates", 400);
  }
  const z = Number(rawZ);
  const x = Number(rawX);
  const y = Number(cleanY);
  if (z < provider.min_zoom || z > provider.max_zoom) {
    return errorText("Zoom level out of range", 400);
  }
  const limit = 2 ** z;
  if (x < 0 || x >= limit || y < 0 || y >= limit) {
    return errorText("Tile coordinates out of bounds", 400);
  }

  const edgeCache = cache !== undefined ? cache : typeof caches !== "undefined" ? caches.default : null;
  let cacheKey = null;
  if (edgeCache) {
    try {
      const origin = new URL(request.url).origin;
      cacheKey = new Request(`${origin}/__tile_cache/${provider.id}/${provider.tag}/${z}/${x}/${y}`, { method: "GET" });
    } catch {
      cacheKey = null;
    }
  }

  if (edgeCache && cacheKey) {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        const ct = hit.headers.get("Content-Type") || "image/png";
        return tileResponse(hit.body, ct);
      }
    } catch {
      // Ignore cache read failures and fall through to upstream fetch.
    }
  }

  let secret = "";
  if (provider.secret_env) {
    const rawSecret = env?.[provider.secret_env];
    secret = typeof rawSecret === "string" ? rawSecret.trim() : "";
    if (!secret) {
      return errorText("Map tile provider secret is not configured", 503);
    }
  }

  const sub = provider.subdomains.length ? provider.subdomains[(x + y) % provider.subdomains.length] : "";
  const upstreamUrl = provider.url
    .replaceAll("{s}", sub)
    .replaceAll("{z}", String(z))
    .replaceAll("{x}", String(x))
    .replaceAll("{y}", String(y))
    .replaceAll("{key}", encodeURIComponent(secret));

  let upstream;
  try {
    // Use `redirect: "manual"` (supported on all Workers compatibility dates) and reject 3xx below.
    upstream = await fetchImpl(upstreamUrl, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "image/png,image/webp,image/jpeg,image/avif;q=0.9",
      },
      redirect: "manual",
    });
  } catch {
    return errorText("Upstream map tile request failed", 502);
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel?.().catch(() => {});
    return errorText("Upstream map tile redirect rejected", 502);
  }
  if (upstream.status === 404 || upstream.status === 204) {
    return errorText("Tile not found", 404);
  }
  if (!upstream.ok) {
    return errorText("Upstream map tile request failed", 502);
  }

  const rawContentType = (upstream.headers.get("Content-Type") || "").trim();
  if (!ALLOWED_IMAGE_MIME_RE.test(rawContentType)) {
    return errorText("Upstream tile did not return an allowed image type", 502);
  }
  const contentType = rawContentType.split(";")[0].trim().toLowerCase();

  const declaredLen = Number(upstream.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_TILE_BYTES) {
    await upstream.body?.cancel?.().catch(() => {});
    return errorText("Upstream tile exceeds size limit", 502);
  }

  const bytes = await readLimitedBytes(upstream, MAX_TILE_BYTES);
  if (!bytes || bytes.byteLength === 0) {
    return errorText("Upstream tile size invalid", 502);
  }

  if (edgeCache && cacheKey) {
    const cacheable = new Response(bytes.slice(0), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": EDGE_CACHE_CONTROL,
      },
    });
    const putPromise = Promise.resolve()
      .then(() => edgeCache.put(cacheKey, cacheable))
      .catch(() => {});
    if (typeof ctx?.waitUntil === "function") ctx.waitUntil(putPromise);
    else await putPromise;
  }

  return tileResponse(bytes, contentType);
}
