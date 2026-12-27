// Core tests for /clients independent scope checkboxes and least-privilege artifacts:publish access
// (100% generic synthetic fixtures — safe for public Homeroom core).

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import vm from "node:vm";

import { clearJwksCache } from "../../src/auth.js";
import { createHqHandler } from "../../src/index.js";
import { buildHqMcpServer } from "../../src/mcp.js";
import {
  createBaseTestEnv,
  createMemoryKv,
  createMockJwksFetch,
  createRsaKeyMaterial,
  createTestD1,
  signAccessJwt,
  TEST_NOW_MS,
} from "../helpers.mjs";

const ORIGIN = "https://hq.example.test";
const key = await createRsaKeyMaterial("kid-clients");
const SAMPLE_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Demo</title></head><body>Hi</body></html>';

function createMemoryR2() {
  const store = new Map();
  return {
    async put(k, value, opts = {}) {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(await new Response(value).arrayBuffer());
      store.set(k, { bytes, httpMetadata: opts.httpMetadata ?? {}, customMetadata: opts.customMetadata ?? {} });
    },
    async get(k) {
      const hit = store.get(k);
      if (!hit) return null;
      return {
        body: hit.bytes,
        size: hit.bytes.byteLength,
        httpMetadata: hit.httpMetadata,
        customMetadata: hit.customMetadata,
      };
    },
    async head(k) {
      const hit = store.get(k);
      if (!hit) return null;
      return { size: hit.bytes.byteLength, httpMetadata: hit.httpMetadata };
    },
  };
}

function makeApp(vars = {}) {
  const db = createTestD1();
  const handler = createHqHandler({ fetchImpl: createMockJwksFetch([key.publicJwk]), now: () => TEST_NOW_MS });
  const env = createBaseTestEnv({
    DB: db,
    HQ_KV: createMemoryKv(),
    HQ_R2: createMemoryR2(),
    OAUTH_KV: createMemoryKv(),
    FORBIDDEN_PATH_PREFIXES: "journal",
    ...vars,
  });
  return { db, env, handler };
}

async function asOwner(handler, env, pathname, init = {}) {
  const jwt = await signAccessJwt(key);
  const headers = { "Cf-Access-Jwt-Assertion": jwt, ...(init.headers ?? {}) };
  return handler(new Request(`${ORIGIN}${pathname}`, { ...init, headers }), env);
}

function uiPost(handler, env, pathname, body) {
  return asOwner(handler, env, pathname, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Requested-With": "hq-ui", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function apiFetch(handler, env, pathname, token, init = {}) {
  return handler(
    new Request(`${ORIGIN}${pathname}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    }),
    env,
  );
}

describe("/clients scope checkboxes & least-privilege artifacts:publish", () => {
  beforeEach(() => {
    clearJwksCache();
  });

  it("renders independent scope checkboxes instead of combinatorial dropdown on /clients", async () => {
    const { handler, env } = makeApp();
    const res = await asOwner(handler, env, "/clients");
    assert.equal(res.status, 200);
    const html = await res.text();

    assert.ok(!html.includes('name="scope_mode"'), "old combinatorial scope_mode select must be removed");
    assert.match(html, /<input type="checkbox" name="scopes" value="hq:read" checked>/);
    assert.match(html, /<input type="checkbox" name="scopes" value="hq:write">/);
    assert.match(html, /<input type="checkbox" name="scopes" value="artifacts:publish">/);
    assert.match(html, /mintApiClientForm\(this\)/);
    assert.match(html, /artifacts\/\*/);

    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 1, "expected inline script on /clients");
    for (const src of scripts) {
      assert.doesNotThrow(() => new vm.Script(src), "inline script must have valid JS syntax");
    }
  });

  it("rejects empty scopes array and mints arbitrary scope combinations", async () => {
    const { handler, env } = makeApp();

    const emptyRes = await uiPost(handler, env, "/ui/api/clients", {
      label: "Empty Bot",
      actor_name: "empty-bot",
      scopes: [],
    });
    assert.equal(emptyRes.status, 400);

    const comboRes = await uiPost(handler, env, "/ui/api/clients", {
      label: "Write + Pub Bot",
      actor_name: "wp-bot",
      scopes: ["hq:write", "artifacts:publish"],
    });
    assert.equal(comboRes.status, 201);
    const comboData = await comboRes.json();
    assert.deepEqual(comboData.client.scopes, ["hq:write", "artifacts:publish"]);
  });

  it("lets pure artifacts:publish CI tokens upload artifacts/* R2 assets and inspect artifact metadata/assets without broader access", async () => {
    const { handler, env } = makeApp();

    const pubMint = await (
      await uiPost(handler, env, "/ui/api/clients", {
        label: "Demo CI",
        actor_name: "demo-ci",
        scopes: ["artifacts:publish"],
      })
    ).json();
    const pubToken = pubMint.token;

    const rwMint = await (
      await uiPost(handler, env, "/ui/api/clients", {
        label: "Full Bot",
        actor_name: "full-bot",
        scopes: ["hq:read", "hq:write"],
      })
    ).json();
    const rwToken = rwMint.token;

    // Seed a private non-artifact file with rwToken
    const privTicketRes = await apiFetch(handler, env, "/api/v1/tickets/upload", rwToken, {
      method: "POST",
      body: JSON.stringify({ target_kind: "file", key: "notes/private-doc.pdf", content_type: "application/pdf" }),
    });
    assert.equal(privTicketRes.status, 201);
    const privTicket = await privTicketRes.json();
    const privPut = await handler(
      new Request(privTicket.upload_url, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: new Uint8Array([1, 2, 3, 4]),
      }),
      env,
    );
    assert.equal(privPut.status, 200);

    // 1. artifacts:publish can publish HTML + JSON sidecar and check live metadata via GET /api/v1/artifacts/:slug
    const putArt = await apiFetch(handler, env, "/api/v1/artifacts/demo", pubToken, {
      method: "PUT",
      body: JSON.stringify({ title: "Demo Page", html: SAMPLE_HTML, data: { secret_num: 42 } }),
    });
    assert.equal(putArt.status, 200);

    const getMeta = await apiFetch(handler, env, "/api/v1/artifacts/demo", pubToken);
    assert.equal(getMeta.status, 200);
    const metaJson = await getMeta.json();
    assert.equal(metaJson.artifact.slug, "demo");
    assert.ok(metaJson.artifact.html_sha256);

    // 2. artifacts:publish can mint & use a target_kind="file" upload ticket under artifacts/*
    const assetTicketRes = await apiFetch(handler, env, "/api/v1/tickets/upload", pubToken, {
      method: "POST",
      body: JSON.stringify({
        target_kind: "file",
        key: "artifacts/demo_v1/sheet.webp",
        content_type: "image/webp",
      }),
    });
    assert.equal(assetTicketRes.status, 201);
    const assetTicket = await assetTicketRes.json();
    const assetPut = await handler(
      new Request(assetTicket.upload_url, {
        method: "PUT",
        headers: { "Content-Type": "image/webp" },
        body: new Uint8Array([9, 8, 7, 6]),
      }),
      env,
    );
    assert.equal(assetPut.status, 200);

    // Seed another artifact key with a similar name to verify SQL LIKE '_' escaping
    const otherTicket = await (
      await apiFetch(handler, env, "/api/v1/tickets/upload", pubToken, {
        method: "POST",
        body: JSON.stringify({
          target_kind: "file",
          key: "artifacts/demoxv1/other.webp",
          content_type: "image/webp",
        }),
      })
    ).json();
    await handler(
      new Request(otherTicket.upload_url, {
        method: "PUT",
        headers: { "Content-Type": "image/webp" },
        body: new Uint8Array([5, 5]),
      }),
      env,
    );

    // 3. GET /api/v1/files with artifacts:publish is strictly scoped to artifacts/ (never leaks notes/private-doc.pdf)
    const listImplicit = await apiFetch(handler, env, "/api/v1/files", pubToken);
    assert.equal(listImplicit.status, 200);
    const implicitKeys = (await listImplicit.json()).files.map((f) => f.key);
    assert.ok(implicitKeys.includes("artifacts/demo_v1/sheet.webp"));
    assert.ok(!implicitKeys.includes("notes/private-doc.pdf"), "non-artifact private files must never leak");

    // Prefix filtering escapes '_' literally (demo_v1 must not match demoxv1)
    const listPrefixed = await apiFetch(handler, env, "/api/v1/files?prefix=artifacts/demo_v1/", pubToken);
    assert.equal(listPrefixed.status, 200);
    const prefixedKeys = (await listPrefixed.json()).files.map((f) => f.key);
    assert.deepEqual(prefixedKeys, ["artifacts/demo_v1/sheet.webp"]);

    // 4. Non-artifact prefixes, non-artifact file uploads, traversal, forbidden paths, sidecar reads, and general HQ routes stay blocked
    assert.equal((await apiFetch(handler, env, "/api/v1/files?prefix=notes/", pubToken)).status, 403);
    assert.equal((await apiFetch(handler, env, "/api/v1/files?prefix=artifacts2/", pubToken)).status, 403);

    const nonArtUpload = await apiFetch(handler, env, "/api/v1/tickets/upload", pubToken, {
      method: "POST",
      body: JSON.stringify({ target_kind: "file", key: "notes/sneaky.pdf", content_type: "application/pdf" }),
    });
    assert.equal(nonArtUpload.status, 403);

    const prefixTrick = await apiFetch(handler, env, "/api/v1/tickets/upload", pubToken, {
      method: "POST",
      body: JSON.stringify({ target_kind: "file", key: "artifacts2/sneaky.webp", content_type: "image/webp" }),
    });
    assert.equal(prefixTrick.status, 403);

    const traversal = await apiFetch(handler, env, "/api/v1/tickets/upload", pubToken, {
      method: "POST",
      body: JSON.stringify({ target_kind: "file", key: "artifacts/../notes/sneaky.webp", content_type: "image/webp" }),
    });
    assert.equal(traversal.status, 400);

    const forbidden = await apiFetch(handler, env, "/api/v1/tickets/upload", pubToken, {
      method: "POST",
      body: JSON.stringify({ target_kind: "file", key: "artifacts/journal/secret.webp", content_type: "image/webp" }),
    });
    assert.equal(forbidden.status, 422);

    assert.equal((await apiFetch(handler, env, "/api/v1/artifacts/demo/data", pubToken)).status, 403);
    assert.equal((await apiFetch(handler, env, "/api/v1/brief", pubToken)).status, 403);
    assert.equal((await apiFetch(handler, env, "/api/v1/tasks", pubToken)).status, 403);
    assert.equal(
      (
        await apiFetch(handler, env, "/api/v1/tasks", pubToken, {
          method: "POST",
          body: JSON.stringify({ title: "Should fail" }),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await apiFetch(handler, env, "/api/v1/tickets/download", pubToken, {
          method: "POST",
          body: JSON.stringify({ target_kind: "file", key: "notes/private-doc.pdf" }),
        })
      ).status,
      403,
    );

    // 5. Full hq:read token still sees all files and can query any prefix
    const allFilesRes = await apiFetch(handler, env, "/api/v1/files", rwToken);
    assert.equal(allFilesRes.status, 200);
    const allKeys = (await allFilesRes.json()).files.map((f) => f.key);
    assert.ok(allKeys.includes("notes/private-doc.pdf"));
    assert.ok(allKeys.includes("artifacts/demo_v1/sheet.webp"));
  });

  it("allows MCP clients with allowArtifacts (without allowWrite) to mint artifacts/* file upload tickets only", async () => {
    const { env } = makeApp();
    const server = buildHqMcpServer(
      env,
      { label: "Artifact MCP", scopes: ["hq:read", "artifacts:publish"], allowWrite: false, allowArtifacts: true },
      ORIGIN,
    );
    const uploadTool = server._registeredTools.hq_create_upload_ticket;
    assert.ok(uploadTool);

    const okRes = await uploadTool.handler({
      target_kind: "file",
      key: "artifacts/demo/icon.webp",
      content_type: "image/webp",
    });
    assert.ok(!okRes.isError, "artifacts/* upload ticket should succeed with allowArtifacts");

    const deniedRes = await uploadTool.handler({
      target_kind: "file",
      key: "notes/private.pdf",
      content_type: "application/pdf",
    });
    assert.equal(deniedRes.isError, true, "non-artifacts/* upload ticket must fail without allowWrite");
  });
});
