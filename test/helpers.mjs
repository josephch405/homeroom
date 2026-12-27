// Ephemeral WebCrypto RSA-2048 JWKS + RS256 JWT helpers and real SQLite D1 shim for tests only.
// Generates fresh in-memory keys per test run; writes zero credentials to disk.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

/** This package's migrations, wherever it is installed. */
export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

export const TEST_TEAM = "example-team.cloudflareaccess.com";
export const TEST_HQ_AUD = "aud-hq-test-0001";
export const TEST_WIDGET_AUD = "aud-widget-test-0002";
export const TEST_TV_AUD = "aud-tv-other-app-9999";
export const TEST_USER_EMAIL = "owner@example.test";
export const TEST_OTHER_EMAIL = "intruder@example.test";
export const TEST_WIDGET_SERVICE_ID = "svc-client-id-widget-test.access";
export const TEST_NOW_MS = Date.parse("2026-12-18T18:00:00Z");

function toBase64Url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createRsaKeyMaterial(kid = "test-kid-1") {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return {
    kid,
    privateKey: kp.privateKey,
    publicJwk: { ...publicJwk, kid, alg: "RS256", use: "sig" },
  };
}

export async function signAccessJwt(keyMaterial, payloadOverrides = {}, headerOverrides = {}) {
  const nowSec = Math.floor(TEST_NOW_MS / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: keyMaterial.kid, ...headerOverrides };
  const payload = {
    iss: `https://${TEST_TEAM}`,
    aud: [TEST_HQ_AUD],
    sub: "user-test-123",
    email: TEST_USER_EMAIL,
    iat: nowSec - 60,
    nbf: nowSec - 60,
    exp: nowSec + 3600,
    ...payloadOverrides,
  };
  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keyMaterial.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${toBase64Url(sig)}`;
}

export function createMockJwksFetch(getKeys, expectedTeam = TEST_TEAM) {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    if (url !== `https://${expectedTeam}/cdn-cgi/access/certs`) {
      return new Response("Unexpected JWKS URL", { status: 404 });
    }
    const keys = typeof getKeys === "function" ? getKeys() : getKeys;
    return new Response(JSON.stringify({ keys }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  fetchImpl.getCalls = () => calls;
  return fetchImpl;
}

/** Empty in-memory KV namespace (HQ_KV / OAUTH_KV stand-in). Pass `seed` to pre-populate keys. */
export function createMemoryKv(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    async get(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async put(key, value) {
      map.set(key, String(value));
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

/** Auth-only env: what a deployment looks like before any optional config is set. */
export function createBaseTestEnv(overrides = {}) {
  return {
    ACCESS_TEAM: TEST_TEAM,
    ACCESS_AUD: TEST_HQ_AUD,
    ALLOWED_EMAILS: TEST_USER_EMAIL,
    ACCESS_WIDGET_AUD: TEST_WIDGET_AUD,
    ALLOWED_WIDGET_SERVICE_IDS: TEST_WIDGET_SERVICE_ID,
    ...overrides,
  };
}

/**
 * In-memory D1-compatible SQLite database using Node's built-in node:sqlite,
 * initialized by applying every file in migrations/ in order (or only up to `through`).
 */
export function createTestD1({ through = null } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const applied = new Set();
  const applyMigration = (f) => {
    sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
    applied.add(f);
  };
  for (const f of files) {
    // `through: "0007"` stops after that migration, to test upgrading a database that already has data.
    if (through && f.slice(0, 4) > through) break;
    applyMigration(f);
  }

  function wrapStatement(sql, params = []) {
    const normalize = (v) => (v === undefined ? null : v);
    return {
      _sql: sql,
      _params: params.map(normalize),
      bind(...nextParams) {
        return wrapStatement(sql, nextParams);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...this._params);
        return row ? { ...row } : null;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...this._params).map((r) => ({ ...r }));
        return { results: rows, success: true };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...this._params);
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  return {
    prepare(sql) {
      return wrapStatement(sql);
    },
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const s of stmts) {
          const info = sqlite.prepare(s._sql).run(...s._params);
          results.push({ success: true, meta: { changes: Number(info.changes ?? 0) } });
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    close() {
      sqlite.close();
    },
    // Test-only escape hatches (not part of the D1 API).
    /** Applies every migration that has not run yet, in order. */
    migrateToLatest() {
      for (const f of files) if (!applied.has(f)) applyMigration(f);
    },
    /** Runs raw SQL, e.g. to simulate writes from an older Worker version or run a script from scripts/. */
    exec(sql) {
      sqlite.exec(sql);
    },
    /** Runs a read query and returns plain row objects. */
    query(sql, ...params) {
      return sqlite.prepare(sql).all(...params).map((r) => ({ ...r }));
    },
  };
}
