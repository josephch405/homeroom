// Strict security, no-cache headers, and small crypto/parsing helpers for HQ.
// Never allow search indexing, framing, caching, or referrer leakage.

const encoder = new TextEncoder();

export const BASE_SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
});

export const CSP_HUB = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "script-src 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const CSP_HQ_APP = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "script-src 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

export const CSP_AUTHORIZE = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "form-action 'self' https:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join("; ");

// Published HTML artifacts and portal snapshots are self-contained static pages
// (inline styles/scripts + Google Fonts, zero fetches, zero form submits -> cannot call /ui/api/*).
export const CSP_STATIC_SNAPSHOT = [
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "script-src 'unsafe-inline'",
  "connect-src 'none'",
  "img-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const CSP_ARTIFACT = CSP_STATIC_SNAPSHOT;

/**
 * Per-artifact CSP: allows read-only fetch ONLY to the artifact's own JSON sidecar
 * (`/artifacts/:slug/data.json`), while keeping `form-action 'none'` and blocking
 * `/ui/api/*`, `/api/*`, other artifacts, and all external network egress.
 */
export function buildArtifactCsp(origin, slug) {
  const cleanOrigin = String(origin || "").replace(/\/+$/, "");
  const sidecarUrl = cleanOrigin && slug ? `${cleanOrigin}/artifacts/${encodeURIComponent(slug)}/data.json` : "'none'";
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "script-src 'unsafe-inline'",
    `connect-src ${sidecarUrl}`,
    "img-src 'self' data:",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

export const CSP_JSON = "default-src 'none'; frame-ancestors 'none'";

export function withSecurityHeaders(headersInit, csp = CSP_JSON) {
  const headers = new Headers(BASE_SECURITY_HEADERS);
  headers.set("Content-Security-Policy", csp);
  if (headersInit) {
    for (const [k, v] of new Headers(headersInit).entries()) {
      headers.set(k, v);
    }
  }
  return headers;
}

export function htmlResponse(html, status = 200, csp = CSP_HUB, extraHeaders) {
  const headers = withSecurityHeaders({ "Content-Type": "text/html; charset=utf-8" }, csp);
  if (extraHeaders) {
    for (const [k, v] of new Headers(extraHeaders).entries()) {
      if (k.toLowerCase() === "set-cookie") headers.append(k, v);
      else headers.set(k, v);
    }
  }
  return new Response(html, { status, headers });
}

export function jsonResponse(data, status = 200, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: withSecurityHeaders(
      { "Content-Type": "application/json; charset=utf-8", ...(extraHeaders ?? {}) },
      CSP_JSON,
    ),
  });
}

export function textResponse(text, status = 200, extraHeaders) {
  return new Response(text, {
    status,
    headers: withSecurityHeaders(
      { "Content-Type": "text/plain; charset=utf-8", ...(extraHeaders ?? {}) },
      CSP_JSON,
    ),
  });
}

export const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison (hashes both inputs first so lengths don't leak). */
export async function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  let diff = ua.length ^ ub.length;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

export function base64url(buf) {
  let s = "";
  for (const b of buf) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32) {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return base64url(buf);
}

export function newId(prefix) {
  return `${prefix}_${randomToken(12)}`;
}

/** Public origin: PUBLIC_URL when configured, otherwise the incoming request origin (upgrading non-loopback http -> https for OAuthProvider). */
export function baseUrl(env, request) {
  const fixed = typeof env?.PUBLIC_URL === "string" ? env.PUBLIC_URL.trim().replace(/\/+$/, "") : "";
  if (fixed) return fixed;
  const u = new URL(request.url);
  const isLoopback = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol === "http:" && !isLoopback) {
    u.protocol = "https:";
  }
  return u.origin;
}

/** Simple KV-backed global lockout for OWNER_PASSWORD: 10 wrong tries per hour. */
export async function checkOwnerPassword(env, given) {
  const kv = env?.OAUTH_KV;
  const expected = typeof env?.OWNER_PASSWORD === "string" ? env.OWNER_PASSWORD : "";
  if (!expected || expected.startsWith("REPLACE_WITH_")) return "unconfigured";
  const key = `pw_fail:${new Date().toISOString().slice(0, 13)}`;
  const fails = kv ? Number((await kv.get(key)) ?? "0") : 0;
  if (fails >= 10) return "locked";
  if (await safeEqual(String(given ?? ""), expected)) return "ok";
  if (kv) await kv.put(key, String(fails + 1), { expirationTtl: 3600 * 2 });
  return "wrong";
}

/** Forgiving JSON parser for iPhone Shortcuts payloads (smart quotes & trailing commas). */
export function lenientJsonParse(text) {
  const fixed = String(text ?? "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/,\s*([\]}])/g, "$1");
  return JSON.parse(fixed);
}
