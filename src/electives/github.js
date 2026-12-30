// A GitHub workflow can exchange its short-lived identity for exactly one
// operation on a single installation. It never holds a general HQ token.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { HqValidationError } from "../core/guard.js";
import { baseUrl, jsonResponse, sha256Hex } from "../security.js";
import { load, save } from "./store.js";

const issuer = "https://token.actions.githubusercontent.com";
const githubKeys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"));
const ref = "refs/heads/main";

export function githubRoute(id, execute, keys = githubKeys) {
  const route = new RegExp("^/oauth/electives/" + id + "/([a-f0-9-]{36})/(check|poll|confirm|finish|missing)$");
  return async ({ request, env, pathname, now }) => {
    const match = route.exec(pathname);
    if (!match) return null;
    const [, connection, op] = match;
    const reject = status => jsonResponse({ error: "workflow_rejected" }, status);
    if (request.method !== "POST") return reject(405);
    const token = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") || "")?.[1];
    if (!token) return reject(401);
    const length = Number(request.headers.get("Content-Length"));
    if (!(length > 0 && length <= (op === "finish" ? 192 * 1024 : 4096))) return reject(413);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length !== length) return reject(400);
    const time = now();
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(token, keys, {
        issuer, algorithms: ["RS256"], requiredClaims: ["exp", "iat"], maxTokenAge: "5m",
        audience: baseUrl(env, request) + pathname + "/" + await sha256Hex(raw),
        currentDate: new Date(time),
      }));
    } catch {
      return reject(401);
    }
    const repo = claims.repository;
    if (claims.ref !== ref || claims.repository_visibility !== "private" || claims.runner_environment !== "github-hosted" ||
        typeof repo !== "string" || !/^[1-9]\d*$/.test(claims.repository_id ?? "") ||
        !["schedule", "push", "workflow_dispatch"].includes(claims.event_name) ||
        claims.workflow_ref !== repo + "/.github/workflows/" + id + ".yml@" + ref ||
        claims.workflow_sha !== claims.sha || !/^[a-f0-9]{40}$/.test(claims.sha ?? "")) return reject(403);

    let data;
    try { data = JSON.parse(raw); } catch { return reject(400); }
    try {
      const row = await load(env, id);
      const link = row.state.cloud;
      if (!link || link.connection !== connection || link.repo.toLowerCase() !== repo.toLowerCase() ||
          (link.repoId && link.repoId !== claims.repository_id)) return reject(403);
      const before = JSON.stringify(row.state);
      link.repoId = claims.repository_id;
      const result = execute(row, op, data, time);
      if (JSON.stringify(row.state) !== before) {
        await save(env, row, { actor: "github-actions", via: "system", action: op, now: time });
      }
      return jsonResponse(result);
    } catch (e) {
      if (e instanceof HqValidationError) return reject(e.code === "inactive" ? 403 : e.status);
      return reject(503);
    }
  };
}
