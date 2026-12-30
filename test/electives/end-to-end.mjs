// Run with anki and genanki installed, using a synthetic OIDC issuer and a
// real disposable Anki sync server on loopback. Never reads a live login.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { batch, fixture, repo } from "./fixture.mjs";

const f = fixture();
assert.equal((await f.ui("install", { deck: batch.deck })).status, 200);
const manual = await f.tool("add_cards", batch);
const html = await (await f.page("/electives/anki")).text();
const file = decodeURIComponent(html.match(/data:text\/plain;charset=utf-8,([^"]+)/)[1]);
assert.equal((await f.ui("finish", { job_id: manual.job_id, result: "discarded" })).status, 200);
assert.equal((await f.ui("connect", { repo, stats: "on" })).status, 200);
const server = createServer(async (request, response) => {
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
    "http://127.0.0.1:" + server.address().port], { stdio: ["pipe", "inherit", "inherit"] });
  runner.stdin.end(file);
  const [code] = await once(runner, "exit");
  assert.equal(code, 0);
  const receipt = await f.tool("status");
  assert.equal(receipt.jobs[0].status, "verified");
  assert.equal(receipt.reports[0].cards, 3);
  assert.doesNotMatch(f.row().state, /Reykjavík/);
  console.log("MCP, owner install, desktop import, signed probe, automatic delivery and fresh verification passed.");
} finally {
  server.close();
}
