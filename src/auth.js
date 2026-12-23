// Fail-closed Cloudflare Zero Trust Access authentication for HQ.
//
// Security properties:
// - ZERO dev bypass and ZERO public fallback. Missing or placeholder config fails closed (503).
// - Enforces RS256 JWKS signature, exact iss, exact aud, exp, nbf, and explicit identity allowlist.
// - Interactive routes require a human Access JWT whose email is in ALLOWED_EMAILS.
//   Service-token JWTs (common_name without email) are rejected on interactive routes.
// - Scoped widget routes (requireWidgetAuth, used by portals for machine clients) additionally accept EITHER:
//   (a) a scoped Cloudflare Access Service Token JWT matching ACCESS_WIDGET_AUD + ALLOWED_WIDGET_SERVICE_IDS, OR
//   (b) an optional >=32-char Bearer secret (WIDGET_TOKEN) checked in constant time (only if explicitly configured).

import { textResponse } from "./security.js";

const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_REFRESH_COOLDOWN_MS = 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

const TEAM_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const jwksCache = new Map();

export function clearJwksCache() {
  jwksCache.clear();
}

function isPlaceholder(val) {
  if (typeof val !== "string") return true;
  const trimmed = val.trim();
  return !trimmed || trimmed.startsWith("REPLACE_WITH_");
}

function parseList(raw, { lowercase = false } = {}) {
  if (isPlaceholder(raw)) return [];
  return raw
    .split(",")
    .map((s) => (lowercase ? s.trim().toLowerCase() : s.trim()))
    .filter((s) => s.length > 0 && !s.startsWith("REPLACE_WITH_"));
}

function base64UrlToBytes(input) {
  if (typeof input !== "string" || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new Error("Invalid base64url encoding");
  }
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeJwtPart(part) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part)));
}

function extractAccessToken(request) {
  const fromHeader = request.headers.get("Cf-Access-Jwt-Assertion");
  if (fromHeader && fromHeader.trim()) return fromHeader.trim();
  const cookie = request.headers.get("Cookie") || "";
  const match = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(cookie);
  return match ? match[1].trim() : null;
}

async function fetchJwks(team, { fetchImpl = fetch, now = () => Date.now(), forceRefresh = false } = {}) {
  const url = `https://${team}/cdn-cgi/access/certs`;
  const ts = now();
  const cached = jwksCache.get(url);

  if (cached && !forceRefresh && ts - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }
  if (cached && forceRefresh && ts - cached.fetchedAt < JWKS_REFRESH_COOLDOWN_MS) {
    return cached.keys;
  }

  const res = await fetchImpl(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Access JWKS fetch failed (${res.status})`);
  const data = await res.json();
  const rawKeys = Array.isArray(data?.keys) ? data.keys : [];
  const imported = [];
  for (const jwk of rawKeys) {
    if (jwk?.kty !== "RSA" || typeof jwk.kid !== "string" || !jwk.kid) continue;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    imported.push({ kid: jwk.kid, key });
  }
  jwksCache.set(url, { fetchedAt: ts, keys: imported });
  return imported;
}

async function verifySignedAccessJwt(token, { team, expectedAud, fetchImpl, now }) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;

  let head;
  let body;
  let sig;
  try {
    head = decodeJwtPart(h);
    body = decodeJwtPart(p);
    sig = base64UrlToBytes(s);
  } catch {
    return null;
  }

  if (head?.alg !== "RS256" || typeof head?.kid !== "string" || !head.kid) return null;
  if (body?.iss !== `https://${team}`) return null;

  const audList = Array.isArray(body?.aud) ? body.aud : typeof body?.aud === "string" ? [body.aud] : [];
  if (!audList.includes(expectedAud)) return null;

  const ts = now();
  if (typeof body?.exp !== "number" || !Number.isFinite(body.exp) || body.exp * 1000 <= ts) return null;
  if (body?.nbf !== undefined) {
    if (typeof body.nbf !== "number" || !Number.isFinite(body.nbf) || body.nbf * 1000 > ts + CLOCK_SKEW_MS) {
      return null;
    }
  }
  if (body?.iat !== undefined) {
    if (typeof body.iat !== "number" || !Number.isFinite(body.iat) || body.iat * 1000 > ts + CLOCK_SKEW_MS) {
      return null;
    }
  }

  let keys;
  try {
    keys = await fetchJwks(team, { fetchImpl, now, forceRefresh: false });
  } catch {
    return null;
  }
  let match = keys.find((k) => k.kid === head.kid);
  if (!match) {
    try {
      keys = await fetchJwks(team, { fetchImpl, now, forceRefresh: true });
      match = keys.find((k) => k.kid === head.kid);
    } catch {
      return null;
    }
  }
  if (!match) return null;

  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    match.key,
    sig,
    new TextEncoder().encode(`${h}.${p}`),
  );
  return verified ? body : null;
}

async function sha256Equal(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  let diff = ua.length ^ ub.length;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

export function validateUserAuthConfig(env) {
  const team = typeof env?.ACCESS_TEAM === "string" ? env.ACCESS_TEAM.trim().toLowerCase() : "";
  const aud = typeof env?.ACCESS_AUD === "string" ? env.ACCESS_AUD.trim() : "";
  const allowedEmails = parseList(env?.ALLOWED_EMAILS, { lowercase: true });

  if (isPlaceholder(team) || !TEAM_DOMAIN_RE.test(team)) {
    return { ok: false, reason: "ACCESS_TEAM is missing or invalid" };
  }
  if (isPlaceholder(aud)) {
    return { ok: false, reason: "ACCESS_AUD is missing or placeholder" };
  }
  if (allowedEmails.length === 0) {
    return { ok: false, reason: "ALLOWED_EMAILS is missing or empty" };
  }
  return { ok: true, team, aud, allowedEmails };
}

/**
 * Authenticates an interactive human user via Cloudflare Zero Trust Access.
 * Strictly fail-closed: returns { ok: true, principal } or { ok: false, response }.
 */
export async function requireAccessUser(request, env, opts = {}) {
  const cfg = validateUserAuthConfig(env);
  if (!cfg.ok) {
    return {
      ok: false,
      response: textResponse("Authentication not configured", 503),
    };
  }

  const token = extractAccessToken(request);
  if (!token) {
    return {
      ok: false,
      response: textResponse("Authentication required", 401),
    };
  }

  const claims = await verifySignedAccessJwt(token, {
    team: cfg.team,
    expectedAud: cfg.aud,
    fetchImpl: opts.fetchImpl ?? fetch,
    now: opts.now ?? (() => Date.now()),
  });

  if (!claims) {
    return {
      ok: false,
      response: textResponse("Invalid or expired Access token", 401),
    };
  }

  // Interactive routes require a human email identity; reject service-token JWTs here.
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email) {
    return {
      ok: false,
      response: textResponse("Human Access login required", 403),
    };
  }
  if (!cfg.allowedEmails.includes(email)) {
    return {
      ok: false,
      response: textResponse("Forbidden", 403),
    };
  }

  return {
    ok: true,
    principal: { kind: "user", email, sub: claims.sub ?? null },
  };
}

/**
 * Authenticates a scoped read-only widget route (e.g. a phone widget polling a portal's JSON snapshot).
 * Accepts:
 *   1. Valid interactive Access user JWT (same rules as requireAccessUser), OR
 *   2. Valid scoped Cloudflare Access Service Token JWT (ACCESS_WIDGET_AUD + ALLOWED_WIDGET_SERVICE_IDS), OR
 *   3. Optional >=32-char Bearer secret (WIDGET_TOKEN) if explicitly configured.
 * Still strictly fail-closed: no public fallback ever.
 */
export async function requireWidgetAuth(request, env, opts = {}) {
  const cfg = validateUserAuthConfig(env);
  if (!cfg.ok) {
    return {
      ok: false,
      response: textResponse("Authentication not configured", 503),
    };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => Date.now());

  // 1. Try Access JWT (either human user AUD or scoped widget service-token AUD).
  const token = extractAccessToken(request);
  if (token) {
    const userClaims = await verifySignedAccessJwt(token, {
      team: cfg.team,
      expectedAud: cfg.aud,
      fetchImpl,
      now,
    });
    if (userClaims) {
      const email = typeof userClaims.email === "string" ? userClaims.email.trim().toLowerCase() : "";
      if (email && cfg.allowedEmails.includes(email)) {
        return { ok: true, principal: { kind: "user", email } };
      }
      return { ok: false, response: textResponse("Forbidden", 403) };
    }

    const widgetAud = isPlaceholder(env?.ACCESS_WIDGET_AUD) ? "" : env.ACCESS_WIDGET_AUD.trim();
    const allowedServiceIds = parseList(env?.ALLOWED_WIDGET_SERVICE_IDS);
    if (widgetAud && allowedServiceIds.length > 0) {
      const svcClaims = await verifySignedAccessJwt(token, {
        team: cfg.team,
        expectedAud: widgetAud,
        fetchImpl,
        now,
      });
      if (svcClaims) {
        const cn = typeof svcClaims.common_name === "string" ? svcClaims.common_name.trim() : "";
        if (cn && allowedServiceIds.includes(cn)) {
          return { ok: true, principal: { kind: "service_token", clientId: cn } };
        }
        return { ok: false, response: textResponse("Forbidden service token", 403) };
      }
    }
  }

  // 2. Optional Bearer token fallback for non-Access-capable widget clients (only if >=32 chars configured).
  const expectedBearer = typeof env?.WIDGET_TOKEN === "string" ? env.WIDGET_TOKEN.trim() : "";
  if (!isPlaceholder(expectedBearer) && expectedBearer.length >= 32) {
    const authHeader = request.headers.get("Authorization") || "";
    const m = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (m && (await sha256Equal(m[1].trim(), expectedBearer))) {
      return { ok: true, principal: { kind: "widget_bearer" } };
    }
  }

  return {
    ok: false,
    response: textResponse("Authentication required", 401),
  };
}
