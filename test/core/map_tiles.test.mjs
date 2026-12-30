// Unit and integration tests for the opt-in same-origin artifact map tile proxy
// (/artifacts/_tiles/:provider/:z/:x/:y). Strictly synthetic domains; zero live network calls.

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { clearJwksCache } from "../../src/auth.js";
import { resolveHqConfig } from "../../src/config.js";
import { createHqHandler } from "../../src/index.js";
import { cleanMapTileProviders, listMapTileProviders } from "../../src/map-tiles.js";
import {
  createBaseTestEnv,
  createMemoryKv,
  createMockJwksFetch,
  createRsaKeyMaterial,
  createTestD1,
  signAccessJwt,
  TEST_NOW_MS,
  TEST_TEAM,
} from "../helpers.mjs";

const ORIGIN = "https://hq.example.test";
const key = await createRsaKeyMaterial("kid-tiles");
const TINY_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function createMemoryCache() {
  const store = new Map();
  return {
    hits: 0,
    puts: 0,
    async match(req) {
      const entry = store.get(req.url);
      if (!entry) return undefined;
      this.hits += 1;
      return new Response(entry.body.slice(0), { status: 200, headers: { "Content-Type": entry.contentType } });
    },
    async put(req, res) {
      this.puts += 1;
      const body = await res.arrayBuffer();
      store.set(req.url, { body, contentType: res.headers.get("Content-Type") || "image/png" });
    },
  };
}

function makeApp(vars = {}, tileUpstream = null, tileCache = null) {
  const jwksFetch = createMockJwksFetch([key.publicJwk]);
  const upstreamCalls = [];
  const fetchImpl = async (url, init) => {
    if (url === `https://${TEST_TEAM}/cdn-cgi/access/certs`) {
      return jwksFetch(url, init);
    }
    upstreamCalls.push({ url, init });
    if (tileUpstream) return tileUpstream(url, init);
    return new Response(TINY_PNG, { status: 200, headers: { "Content-Type": "image/png" } });
  };
  const db = createTestD1();
  const handler = createHqHandler({ fetchImpl, now: () => TEST_NOW_MS, tileCache });
  const env = createBaseTestEnv({ DB: db, HQ_KV: createMemoryKv(), OAUTH_KV: createMemoryKv(), ...vars });
  return { env, handler, upstreamCalls };
}

async function asOwner(handler, env, pathname, init = {}) {
  const jwt = await signAccessJwt(key);
  const headers = { "Cf-Access-Jwt-Assertion": jwt, ...(init.headers ?? {}) };
  return handler(new Request(`${ORIGIN}${pathname}`, { ...init, headers }), env);
}

describe("Artifact map tile proxy (/artifacts/_tiles)", () => {
  beforeEach(() => {
    clearJwksCache();
  });

  it("stays disabled by default when MAP_TILE_PROVIDERS is unset", async () => {
    const cfg = resolveHqConfig({});
    assert.deepEqual(cfg.mapTileProviders, {});

    const { env, handler, upstreamCalls } = makeApp();
    const listRes = await asOwner(handler, env, "/artifacts/_tiles");
    assert.equal(listRes.status, 200);
    assert.deepEqual(await listRes.json(), { providers: [] });

    const tileRes = await asOwner(handler, env, "/artifacts/_tiles/esri-dark/12/3429/1751.png");
    assert.equal(tileRes.status, 404);
    assert.equal(upstreamCalls.length, 0);
  });

  it("requires Cloudflare Access authentication (fail closed)", async () => {
    const { env, handler, upstreamCalls } = makeApp({ MAP_TILE_PROVIDERS: "esri-dark" });
    const unauth = await handler(new Request(`${ORIGIN}/artifacts/_tiles/esri-dark/12/3429/1751.png`), env);
    assert.equal(unauth.status, 401);
    assert.equal(upstreamCalls.length, 0);
  });

  it("proxies enabled preset tiles, strips query strings, and edge-caches verified images", async () => {
    const cache = createMemoryCache();
    const { env, handler, upstreamCalls } = makeApp({ MAP_TILE_PROVIDERS: "esri-dark,osm" }, null, cache);

    const listRes = await asOwner(handler, env, "/artifacts/_tiles");
    assert.equal(listRes.status, 200);
    const listed = await listRes.json();
    assert.deepEqual(
      listed.providers.map((p) => p.id),
      ["esri-dark", "osm"],
    );
    assert.equal(listed.providers[0].tile_url, "/artifacts/_tiles/esri-dark/{z}/{x}/{y}.png");
    assert.equal("url" in listed.providers[0], false);

    // Incoming query string must never reach upstream (blocks image-URL exfiltration)
    const r1 = await asOwner(handler, env, "/artifacts/_tiles/esri-dark/12/3429/1751.png?leak=secret");
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get("Content-Type"), "image/png");
    assert.equal(r1.headers.get("Cache-Control"), "private, max-age=86400");
    assert.equal(r1.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(r1.headers.get("Referrer-Policy"), "no-referrer");
    assert.deepEqual(new Uint8Array(await r1.arrayBuffer()), TINY_PNG);

    assert.equal(upstreamCalls.length, 1);
    assert.equal(
      upstreamCalls[0].url,
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/12/1751/3429",
    );
    assert.equal(upstreamCalls[0].init.redirect, "manual");
    assert.equal(cache.puts, 1);

    // Second request hits edge cache without touching upstream
    const r2 = await asOwner(handler, env, "/artifacts/_tiles/esri-dark/12/3429/1751");
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("Cache-Control"), "private, max-age=86400");
    assert.equal(upstreamCalls.length, 1);
    assert.equal(cache.hits, 1);
  });

  it("supports custom WMTS {z}/{y}/{x} templates, subdomains, and server-side secret keys without exposing them", async () => {
    const customConfig = {
      "esri-light": true,
      "wmts-grid": {
        url: "https://{s}.tiles.example.test/wmts/base/{z}/{y}/{x}?api_key={key}",
        subdomains: ["a", "b"],
        max_zoom: 18,
        attribution: "Example Survey",
        secret_env: "MAP_TILE_API_KEY",
      },
    };
    const { env, handler, upstreamCalls } = makeApp({
      MAP_TILE_PROVIDERS: customConfig,
      MAP_TILE_API_KEY: "demo-tile-secret-123",
    });

    const listRes = await asOwner(handler, env, "/artifacts/_tiles");
    const listedText = await listRes.text();
    assert.equal(listedText.includes("tiles.example.test"), false);
    assert.equal(listedText.includes("MAP_TILE_API_KEY"), false);
    assert.equal(listedText.includes("demo-tile-secret-123"), false);

    const tileRes = await asOwner(handler, env, "/artifacts/_tiles/wmts-grid/14/13719/7005.png");
    assert.equal(tileRes.status, 200);
    assert.equal(
      upstreamCalls[0].url,
      "https://a.tiles.example.test/wmts/base/14/7005/13719?api_key=demo-tile-secret-123",
    );

    // Missing Worker secret fails closed with 503
    const missing = makeApp({ MAP_TILE_PROVIDERS: customConfig });
    const missingRes = await asOwner(missing.handler, missing.env, "/artifacts/_tiles/wmts-grid/14/13719/7005.png");
    assert.equal(missingRes.status, 503);
    assert.equal(missing.upstreamCalls.length, 0);
  });

  it("validates coordinates, methods, and upstream image types/sizes", async () => {
    const { env, handler } = makeApp({ MAP_TILE_PROVIDERS: "osm" });

    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/osm/12/1/1.png", { method: "POST" })).status, 405);
    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/osm/25/0/0.png")).status, 400);
    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/osm/2/4/0.png")).status, 400);
    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/osm/2/0/-1.png")).status, 400);
    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/osm/2/abc/0.png")).status, 400);
    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/osm/2/0/%E0%A4%A.png")).status, 400);
    assert.equal((await asOwner(handler, env, "/artifacts/_tiles/unknown/2/0/0.png")).status, 404);

    // Reject scriptable SVG or HTML upstream responses
    const badMime = makeApp(
      { MAP_TILE_PROVIDERS: "osm" },
      () => new Response("<svg></svg>", { status: 200, headers: { "Content-Type": "image/svg+xml" } }),
    );
    assert.equal((await asOwner(badMime.handler, badMime.env, "/artifacts/_tiles/osm/2/1/1.png")).status, 502);

    // Pass through 404 for empty ocean / missing coverage tiles
    const missingTile = makeApp({ MAP_TILE_PROVIDERS: "osm" }, () => new Response("Not Found", { status: 404 }));
    assert.equal((await asOwner(missingTile.handler, missingTile.env, "/artifacts/_tiles/osm/2/1/1.png")).status, 404);

    // Reject 3xx redirects without following them (compatible across all Workers compatibility dates)
    const redirTile = makeApp(
      { MAP_TILE_PROVIDERS: "osm" },
      () => new Response(null, { status: 302, headers: { Location: "https://tiles.example.test/elsewhere.png" } }),
    );
    assert.equal((await asOwner(redirTile.handler, redirTile.env, "/artifacts/_tiles/osm/2/1/1.png")).status, 502);

    // Reject oversized upstream tiles (> 2 MiB) and cancel streaming bodies early without Content-Length
    let chunksPulled = 0;
    let streamCancelled = false;
    const hugeStream = makeApp({ MAP_TILE_PROVIDERS: "osm" }, () => {
      const body = new ReadableStream({
        pull(controller) {
          chunksPulled += 1;
          controller.enqueue(new Uint8Array(512 * 1024));
        },
        cancel() {
          streamCancelled = true;
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "image/png" } });
    });
    assert.equal((await asOwner(hugeStream.handler, hugeStream.env, "/artifacts/_tiles/osm/2/1/1.png")).status, 502);
    assert.equal(streamCancelled, true);
    assert.ok(chunksPulled <= 6, `expected early cancel around 2 MiB, pulled ${chunksPulled} chunks`);
  });

  it("rejects SSRF-prone custom tile URLs and reserved secret env names", () => {
    const cleaned = cleanMapTileProviders({
      "http-bad": { url: "http://tiles.example.test/{z}/{x}/{y}.png" },
      "localhost-bad": { url: "https://localhost/{z}/{x}/{y}.png" },
      "ip-bad": { url: "https://127.0.0.1/{z}/{x}/{y}.png" },
      "meta-bad": { url: "https://169.254.169.254/{z}/{x}/{y}.png" },
      "internal-bad": { url: "https://tiles.internal/{z}/{x}/{y}.png" },
      "creds-bad": { url: "https://user:pass@tiles.example.test/{z}/{x}/{y}.png" },
      "port-bad": { url: "https://tiles.example.test:8443/{z}/{x}/{y}.png" },
      "no-coords": { url: "https://tiles.example.test/static.png" },
      "no-subdomains": { url: "https://{s}.tiles.example.test/{z}/{x}/{y}.png" },
      "reserved-secret": { url: "https://tiles.example.test/{z}/{x}/{y}.png?k={key}", secret_env: "OWNER_PASSWORD" },
      "missing-secret-env": { url: "https://tiles.example.test/{z}/{x}/{y}.png?k={key}" },
      "valid-custom": { url: "https://tiles.example.test/{z}/{x}/{y}.png", max_zoom: 17 },
    });
    assert.deepEqual(
      listMapTileProviders(cleaned).map((p) => p.id),
      ["valid-custom"],
    );
  });
});
