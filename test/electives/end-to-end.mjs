// Run with anki and genanki installed, using a synthetic OIDC issuer and a
// real disposable Anki sync server on loopback. Never reads a live login.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { batch, fixture, repo } from "./fixture.mjs";

const f = fixture();
const connected = fixture();
assert.equal((await connected.ui("install", { deck: batch.deck })).status, 200);
const host = await (await connected.manage("create", { name: "Test container" })).json();
let bound = false;
assert.equal((await f.ui("install", { deck: batch.deck })).status, 200);
assert.equal((await f.ui("connect", { repo, stats: "on" })).status, 200);
const server = createServer(async (request, response) => {
  if (request.url.startsWith("/oauth/connections/")) {
    const data = [];
    for await (const part of request) data.push(part);
    const result = await connected.send(request.url, { Authorization: request.headers.authorization }, Buffer.concat(data).toString());
    if (result.ok && request.url.endsWith("/hello") && !bound) {
      assert.equal((await connected.ui("bind", { host: host.id, history: "on", add: "on" })).status, 200);
      bound = true;
      await assert.rejects(connected.tool("add_cards", batch), /setup_pending/);
    } else if (result.ok && request.url.endsWith("/finish") && JSON.parse(Buffer.concat(data)).report) {
      const queued = await connected.tool("add_cards", { ...batch, cards: [{ front: "New card", back: "Example" }] });
      assert.equal(queued.status, "queued");
    }
    return response.writeHead(result.status).end(await result.text());
  }
  const op = request.url.slice(1);
  if (request.method !== "POST" || !["check", "poll", "confirm", "finish"].includes(op)) return response.writeHead(404).end();
  const input = [];
  for await (const chunk of request) input.push(chunk);
  const result = await f.signed(f.path(op), Buffer.concat(input).toString());
  if (op === "finish" && result.ok && JSON.parse(Buffer.concat(input)).report) {
    assert.equal((await f.tool("add_cards", batch)).status, "queued");
  }
  response.writeHead(result.status).end(await result.text());
});

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const runner = spawn(process.env.PYTHON || "python3", ["-B", "test/electives/local_sync.py",
    "http://127.0.0.1:" + server.address().port], { stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, HOMEROOM_CONNECTION_TOKEN: host.token, HOMEROOM_URL: "https://example.test" } });
  const [code] = await once(runner, "exit");
  assert.equal(code, 0);
  const receipt = await f.tool("status");
  assert.equal(receipt.jobs[0].status, "verified");
  assert.equal(receipt.reports[0].cards, 3);
  assert.doesNotMatch(f.row().state, /Reykjavík/);
  const state = await connected.tool("status");
  assert.equal(state.mode, "connection");
  assert.equal(state.jobs[0].status, "verified");
  assert.equal(state.history.events.length, 1);
  assert.equal(state.history.events[0].rating, 2);
  assert.doesNotMatch(connected.row().state, /New card|Example|Preexisting/);
  console.log("MCP, owner install, signed probe, automatic delivery and fresh verification passed.");
} finally {
  server.close();
}
