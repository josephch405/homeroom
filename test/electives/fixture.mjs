import { createLocalJWKSet } from "jose";
import { anki } from "homeroom/electives";
import {
  createBaseTestEnv, createHqHandler, createMockJwksFetch, createRsaKeyMaterial, createTestD1,
  requestServer, setPortals, sha256Hex, signAccessJwt, TEST_NOW_MS,
} from "homeroom/testing";
import { githubRoute } from "../../src/electives/github.js";
import { exchange } from "../../src/electives/anki.js";

export const origin = "https://hq.example.test";
export const repo = "example/deployment";
export const batch = { deck: "Practice", cards: [{ front: "City in Iceland?", back: "Reykjavík" }] };
const ownerKey = await createRsaKeyMaterial("owner");
const workflowKey = await createRsaKeyMaterial("workflow");
const owner = { "Cf-Access-Jwt-Assertion": await signAccessJwt(ownerKey), Origin: origin, "X-Requested-With": "hq-ui" };

export function fixture(other = []) {
  const keys = createLocalJWKSet({ keys: [workflowKey.publicJwk] });
  setPortals([{ ...anki, handlePublicRoute: githubRoute("anki", exchange, keys) }, ...other]);
  const env = createBaseTestEnv({ DB: createTestD1(), FORBIDDEN_PATH_PREFIXES: "journal" });
  let now = TEST_NOW_MS;
  const handler = createHqHandler({ fetchImpl: createMockJwksFetch([ownerKey.publicJwk]), now: () => now });
  const row = () => env.DB.query("SELECT * FROM electives WHERE id='anki'")[0];
  const send = (path, headers, raw) => handler(new Request(origin + path, raw === undefined ? { headers } : {
    method: "POST", headers: { "Content-Length": String(Buffer.byteLength(raw)), ...headers }, body: raw,
  }), env);
  const page = (path, headers = owner) => send(path, headers);
  const manage = (op, data, headers = {}) => send("/ui/api/connections/" + op, { ...owner, ...headers }, JSON.stringify(data));
  const post = (token, path, data = {}) => send("/oauth/connections/" + path, { Authorization: "Bearer " + token }, JSON.stringify(data));
  const ui = (op, data = {}, headers = {}, id = "anki") => send("/ui/api/electives/" + id + "/" + op, { ...owner, ...headers },
    JSON.stringify(op === "install" ? data : { installation: row()?.installation, ...data }));
  const tools = async (write = true) => (await requestServer(env, {
    scopes: [write ? "hq:write" : "hq:read"], actor: "example-client",
  }, origin, { nowMs: () => now }))._registeredTools;
  async function tool(name, args = {}, write = true) {
    const response = await (await tools(write))["hq_anki_" + name].handler(args);
    if (response.isError) throw Error(response.content[0].text);
    return JSON.parse(response.content[0].text);
  }
  const connection = () => JSON.parse(row().state).cloud.connection;
  const path = op => "/oauth/electives/anki/" + connection() + "/" + op;
  async function signed(url, raw, overrides = {}) {
    const token = await signAccessJwt(workflowKey, {
      iss: "https://token.actions.githubusercontent.com",
      aud: origin + url + "/" + await sha256Hex(raw),
      iat: now / 1000 - 30, exp: now / 1000 + 300,
      repository: repo, repository_id: "123", repository_visibility: "private",
      ref: "refs/heads/main", runner_environment: "github-hosted", event_name: "schedule",
      workflow_ref: repo + "/.github/workflows/anki.yml@refs/heads/main",
      workflow_sha: "a".repeat(40), sha: "a".repeat(40), ...overrides,
    });
    return send(url, { Authorization: "Bearer " + token }, raw);
  }
  return { env, page, ui, row, tools, tool, signed, path, send, manage, post,
    github: (op, data = {}, overrides = {}) => signed(path(op), JSON.stringify(data), overrides),
    advance(ms) { now += ms; },
  };
}
