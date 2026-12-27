// The surface other repos rely on when they install Homeroom as a package.

import assert from "node:assert/strict";
import fs from "node:fs";
import { afterEach, describe, it } from "node:test";
import * as portalApi from "homeroom/portal";
import * as testing from "homeroom/testing";

const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const ORIGIN = "https://hq.example.test";

const demoPortal = {
  id: "demo",
  isEnabled: (env) => env.ENABLE_DEMO === "1",
  pin: { kind: "artifact", slug: "demo", label: "Demo", icon: "chart" },
  handlePublicRoute: ({ pathname }) => (pathname === "/demo" ? portalApi.textResponse("hello from demo") : null),
};

describe("Homeroom as an installed package", () => {
  afterEach(() => testing.setPortals([]));

  it("keeps the homeroom/portal contract", () => {
    assert.deepEqual(Object.keys(portalApi).sort(), [
      "CSP_HUB",
      "CSP_STATIC_SNAPSHOT",
      "FAVICON_LINK_TAG",
      "HqValidationError",
      "buildArtifactTopBarStyle",
      "createHqService",
      "getArtifactData",
      "htmlResponse",
      "injectHqHomeChrome",
      "jsonResponse",
      "publishArtifact",
      "renderArtifactTopBar",
      "requireWidgetAuth",
      "resolveHqConfig",
      "sha256Hex",
      "textResponse",
      "withSecurityHeaders",
    ]);
    for (const [name, value] of Object.entries(portalApi)) assert.ok(value, `${name} is exported but empty`);
  });

  it("serves a registered portal only when the deployment turns it on", async () => {
    testing.setPortals([demoPortal]);
    const handler = testing.createHqHandler({ now: () => testing.TEST_NOW_MS });
    const base = { DB: testing.createTestD1(), HQ_KV: testing.createMemoryKv(), OAUTH_KV: testing.createMemoryKv() };
    const on = await handler(new Request(`${ORIGIN}/demo`), testing.createBaseTestEnv({ ...base, ENABLE_DEMO: "1" }));
    assert.equal(on.status, 200);
    assert.equal(await on.text(), "hello from demo");
    const off = await handler(new Request(`${ORIGIN}/demo`), testing.createBaseTestEnv(base));
    assert.notEqual(off.status, 200);
  });

  it("refuses a broken portal list at startup instead of dropping portals quietly", () => {
    assert.throws(() => testing.setPortals(undefined), /must be an array/);
    assert.throws(() => testing.setPortals(() => [demoPortal]), /must be an array/);
    assert.throws(() => testing.setPortals([undefined]), /needs an id/);
    assert.throws(() => testing.setPortals([{ id: "x" }]), /needs an id/);
    assert.throws(() => testing.setPortals([demoPortal, demoPortal]), /duplicate portal id: demo/);
  });

  it("finds its own migrations from any working directory", () => {
    const cwd = process.cwd();
    try {
      process.chdir("/");
      const files = fs.readdirSync(testing.MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"));
      assert.ok(files.length >= 10);
      assert.ok(testing.createTestD1());
    } finally {
      process.chdir(cwd);
    }
  });

  it("reports one version everywhere, with a changelog entry for it", () => {
    assert.equal(testing.VERSION, pkg.version);
    const lock = JSON.parse(fs.readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"));
    assert.equal(lock.version, pkg.version);
    const changelog = fs.readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
    assert.ok(changelog.includes(`## v${pkg.version} `), `CHANGELOG.md has no entry for v${pkg.version}`);
    for (const f of ["src/mcp.js", "src/ui/hub.js", "src/ui/hq_pages.js"]) {
      const src = fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
      assert.doesNotMatch(src, /HQ v\d|version: "\d/, `${f} hardcodes a version`);
    }
  });
});
