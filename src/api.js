// Thin OpenAPI REST API (/api/v1/* and /api/openapi.json) for ChatGPT Actions, Gemini CLI,
// iPhone Shortcuts, and scripts. Backed by the exact same core/service.js as /mcp.

import {
  getArtifactData,
  getArtifactMeta,
  listArtifacts,
  MAX_ARTIFACT_REQUEST_BYTES,
  publishArtifact,
} from "./artifacts.js";
import { requireAccessUser } from "./auth.js";
import { guardPolicyFromConfig, HqValidationError } from "./core/guard.js";
import { buildMetaLoopDiagram, formatLoopsYamlBundle, formatLoopYaml } from "./core/loops.js";
import { resolveHqConfig } from "./config.js";
import { createHqService } from "./core/service.js";
import { buildOpenApiSpec } from "./openapi.js";
import { defaultPinnedShortcuts, enabledPortals, runPortalHook } from "./portals/registry.js";
import { baseUrl, jsonResponse, lenientJsonParse, textResponse } from "./security.js";
import {
  ARTIFACT_FILE_PREFIX,
  cleanFileKey,
  cleanFilePrefix,
  createDownloadTicket,
  createUploadTicket,
  listFiles,
} from "./tickets.js";

const MAX_BODY_BYTES = 256 * 1024;
const utf8 = new TextEncoder();

function extractBearer(request) {
  const auth = request.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return m ? m[1].trim() : null;
}

async function readJsonBody(request, { lenient = false, optional = false, maxBytes = MAX_BODY_BYTES } = {}) {
  const limitKb = Math.round(maxBytes / 1024);
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new HqValidationError("too_large", `Request body exceeds ${limitKb} KB limit`, 413);
  const text = await request.text();
  if (utf8.encode(text).byteLength > maxBytes) {
    throw new HqValidationError("too_large", `Request body exceeds ${limitKb} KB limit`, 413);
  }
  if (!text.trim()) {
    if (optional) return {};
    throw new HqValidationError("invalid_json", "JSON request body is required", 400);
  }
  try {
    const parsed = lenient ? lenientJsonParse(text) : JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HqValidationError("invalid_json", "JSON body must be an object", 400);
    }
    return parsed;
  } catch (err) {
    if (err instanceof HqValidationError) throw err;
    throw new HqValidationError("invalid_json", "Request body is not valid JSON", 400);
  }
}

export async function handleApiRequest(request, env, opts = {}) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const now = opts.now ?? (() => new Date().toISOString());

  if (!env?.DB) {
    return jsonResponse({ error: "storage_unconfigured", message: "HQ D1 database binding (DB) is not configured" }, 503);
  }

  const config = resolveHqConfig(env);
  const svc = createHqService(env.DB, { now, config, defaultPins: defaultPinnedShortcuts(env, config) });

  // Authenticate via per-client Bearer token (api_clients) — or on /api/openapi.json also allow human Access JWT.
  const rawToken = extractBearer(request);
  let principal = rawToken ? await svc.authenticateApiToken(rawToken) : null;

  if (pathname === "/api/openapi.json") {
    if (!principal) {
      const access = await requireAccessUser(request, env, {
        fetchImpl: opts.fetchImpl,
        now: opts.nowMs ?? (() => Date.now()),
      });
      if (!access.ok) {
        return jsonResponse({ error: "unauthorized", message: "Bearer token or Access session required" }, 401);
      }
    }
    if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
    const portalPaths = Object.assign({}, ...enabledPortals(env).map((p) => p.openApiPaths?.(env) ?? {}));
    return jsonResponse(
      buildOpenApiSpec(baseUrl(env, request), { portalPaths, title: config.apiTitle, envHosts: config.envHosts }),
      200,
    );
  }

  if (!principal) {
    return jsonResponse({ error: "unauthorized", message: "Valid HQ Bearer token required" }, 401, {
      "WWW-Authenticate": 'Bearer realm="hq-api"',
    });
  }

  const hasRead = principal.scopes.includes("hq:read") || principal.scopes.includes("hq:write");
  const hasWrite = principal.scopes.includes("hq:write");
  const hasArtifactPublish = principal.scopes.includes("artifacts:publish");
  const isArtifactMetaGet = method === "GET" && /^\/api\/v1\/artifacts\/[^/]+$/.test(pathname);
  const isArtifactPublish = method === "PUT" && /^\/api\/v1\/artifacts\/[^/]+$/.test(pathname);
  const isFilesGet = method === "GET" && pathname === "/api/v1/files";
  const isTicketEndpoint = pathname === "/api/v1/tickets/upload" || pathname === "/api/v1/tickets/download";
  const isWrite = method !== "GET" && method !== "HEAD";
  if (isArtifactPublish) {
    if (!hasArtifactPublish) {
      return jsonResponse({ error: "insufficient_scope", message: "Token lacks artifacts:publish scope" }, 403);
    }
  } else if (isArtifactMetaGet) {
    if (!hasRead && !hasArtifactPublish) {
      return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:read or artifacts:publish scope" }, 403);
    }
  } else if (isFilesGet) {
    // Full file listing requires hq:read; artifacts:publish alone is allowed scoped strictly to artifacts/*.
    if (!hasRead && !hasArtifactPublish) {
      return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:read scope" }, 403);
    }
  } else if (isTicketEndpoint) {
    // Ticket endpoints enforce per-target scopes below (hq:read for download, artifacts:publish for artifact & artifacts/* uploads, hq:write for general file uploads).
  } else if (!isWrite) {
    if (!hasRead) {
      return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:read scope" }, 403);
    }
  } else if (!hasWrite) {
    return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:write scope" }, 403);
  }

  const ctx = { actor: principal.actor, via: "rest", isHuman: false };

  try {
    // GET /api/v1/brief
    if (pathname === "/api/v1/brief") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return jsonResponse(
        await svc.getBrief({
          project_slug: url.searchParams.get("project") || undefined,
          recipient: url.searchParams.get("recipient") || undefined,
          limit: url.searchParams.get("limit") || undefined,
        }),
      );
    }

    // GET /api/v1/overworld (live read-only sanitized projects + tasks dataset for spatial dashboards)
    if (pathname === "/api/v1/overworld") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      let sidecar = null;
      let artifacts = [];
      if (env?.HQ_KV) {
        [sidecar, artifacts] = await Promise.all([
          getArtifactData(env, "overworld").catch(() => null),
          listArtifacts(env).catch(() => []),
        ]);
      }
      return jsonResponse(await svc.getOverworldData(sidecar, { artifacts }));
    }

    // Optional portal REST endpoints (only portals this deployment enabled; see src/portals/registry.js)
    const portalRes = await runPortalHook(env, "handleApiRoute", {
      request,
      env,
      url,
      pathname,
      method,
      nowMs: opts.nowMs ?? (() => Date.now()),
      readJsonBody,
    });
    if (portalRes) return portalRes;

    // POST /api/v1/tickets/upload (mint short-lived single-use PUT upload URL)
    if (pathname === "/api/v1/tickets/upload") {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request);
      const kind = String(body.target_kind ?? "artifact").trim().toLowerCase();
      if (kind === "artifact") {
        if (!hasArtifactPublish) {
          return jsonResponse({ error: "insufficient_scope", message: "Token lacks artifacts:publish scope" }, 403);
        }
      } else if (kind === "file") {
        if (!hasWrite) {
          if (!hasArtifactPublish) {
            return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:write scope" }, 403);
          }
          const cleanedKey = cleanFileKey(body.key ?? body.target_key, guardPolicyFromConfig(config));
          if (!cleanedKey.startsWith(ARTIFACT_FILE_PREFIX)) {
            return jsonResponse(
              {
                error: "insufficient_scope",
                message: `Token lacks hq:write scope (artifacts:publish only permits file uploads under ${ARTIFACT_FILE_PREFIX})`,
              },
              403,
            );
          }
        }
      } else if (!hasWrite) {
        return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:write scope" }, 403);
      }
      return jsonResponse(
        await createUploadTicket(env, body, {
          actor: ctx.actor,
          via: "rest",
          origin: baseUrl(env, request),
          nowMs: opts.nowMs ?? (() => Date.now()),
        }),
        201,
      );
    }

    // POST /api/v1/tickets/download (mint short-lived single-use GET download URL)
    if (pathname === "/api/v1/tickets/download") {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      if (!principal.scopes.includes("hq:read") && !principal.scopes.includes("hq:write")) {
        return jsonResponse({ error: "insufficient_scope", message: "Token lacks hq:read scope" }, 403);
      }
      const body = await readJsonBody(request);
      return jsonResponse(
        await createDownloadTicket(env, body, {
          actor: ctx.actor,
          via: "rest",
          origin: baseUrl(env, request),
          nowMs: opts.nowMs ?? (() => Date.now()),
        }),
        201,
      );
    }

    // GET /api/v1/files (list indexed private R2 files; artifacts:publish-only tokens are scoped strictly to artifacts/*)
    if (pathname === "/api/v1/files") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      const rawPrefix = url.searchParams.get("prefix") || undefined;
      let effectivePrefix = rawPrefix;
      if (!hasRead) {
        if (rawPrefix) {
          const cleanedPrefix = cleanFilePrefix(rawPrefix, guardPolicyFromConfig(config));
          if (!cleanedPrefix.startsWith(ARTIFACT_FILE_PREFIX)) {
            return jsonResponse(
              {
                error: "insufficient_scope",
                message: `Token lacks hq:read scope (artifacts:publish can only list files under ${ARTIFACT_FILE_PREFIX})`,
              },
              403,
            );
          }
          effectivePrefix = cleanedPrefix;
        } else {
          effectivePrefix = ARTIFACT_FILE_PREFIX;
        }
      }
      return jsonResponse({
        files: await listFiles(env, {
          project_slug: url.searchParams.get("project") || undefined,
          prefix: effectivePrefix,
          limit: url.searchParams.get("limit") || undefined,
        }),
      });
    }

    // GET /api/v1/artifacts (list all published artifacts)
    if (pathname === "/api/v1/artifacts") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return jsonResponse({ artifacts: await listArtifacts(env) });
    }

    // GET /api/v1/artifacts/:slug/data (read structured JSON sidecar for an artifact)
    const artifactDataMatch = /^\/api\/v1\/artifacts\/([^/]+)\/data$/.exec(pathname);
    if (artifactDataMatch) {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      const slug = decodeURIComponent(artifactDataMatch[1]);
      const includeHistory = url.searchParams.get("include_history") !== "false";
      return jsonResponse(await getArtifactData(env, slug, { includeHistory }));
    }

    // GET|PUT /api/v1/artifacts/:slug (metadata read or artifacts:publish upload)
    const artifactMatch = /^\/api\/v1\/artifacts\/([^/]+)$/.exec(pathname);
    if (artifactMatch) {
      const slug = decodeURIComponent(artifactMatch[1]);
      if (method === "GET") {
        return jsonResponse({ artifact: await getArtifactMeta(env, slug) });
      }
      if (method === "PUT") {
        const body = await readJsonBody(request, { maxBytes: MAX_ARTIFACT_REQUEST_BYTES });
        const result = await publishArtifact(env, slug, body, {
          actor: ctx.actor,
          via: ctx.via,
          now,
          auditSvc: svc,
        });
        return jsonResponse(result, 200);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, PUT" });
    }

    // GET /api/v1/projects
    if (pathname === "/api/v1/projects") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return jsonResponse({
        projects: await svc.listProjects({ status: url.searchParams.get("status") || undefined }),
      });
    }

    // /api/v1/projects/:slug/env/:host
    const envHostMatch = /^\/api\/v1\/projects\/([^/]+)\/env\/([^/]+)$/.exec(pathname);
    if (envHostMatch) {
      const slug = decodeURIComponent(envHostMatch[1]);
      const host = decodeURIComponent(envHostMatch[2]);
      if (method !== "PUT") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "PUT" });
      const body = await readJsonBody(request);
      return jsonResponse(await svc.upsertEnvManifest({ ...body, project_slug: slug, host }, ctx));
    }

    // /api/v1/projects/:slug/env
    const envMatch = /^\/api\/v1\/projects\/([^/]+)\/env$/.exec(pathname);
    if (envMatch) {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      const slug = decodeURIComponent(envMatch[1]);
      return jsonResponse(
        await svc.getEnvAndCreds({
          project_slug: slug,
          host: url.searchParams.get("host") || undefined,
          includeRevoked: url.searchParams.get("include_revoked") === "true",
        }),
      );
    }

    // /api/v1/projects/:slug
    const projMatch = /^\/api\/v1\/projects\/([^/]+)$/.exec(pathname);
    if (projMatch) {
      const slug = decodeURIComponent(projMatch[1]);
      if (method === "GET") {
        return jsonResponse(
          await svc.getProject(slug, { includeArchived: url.searchParams.get("include_archived") === "true" }),
        );
      }
      if (method === "PUT") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.upsertProject({ ...body, slug }, ctx));
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, PUT" });
    }

    // POST /api/v1/context
    if (pathname === "/api/v1/context") {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request);
      return jsonResponse(await svc.saveContext(body, ctx), 201);
    }

    // PATCH /api/v1/context/:id
    const ctxMatch = /^\/api\/v1\/context\/([^/]+)$/.exec(pathname);
    if (ctxMatch) {
      if (method !== "PATCH") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "PATCH" });
      const body = await readJsonBody(request);
      return jsonResponse(await svc.saveContext({ ...body, id: decodeURIComponent(ctxMatch[1]) }, ctx));
    }

    // GET|POST /api/v1/rules
    if (pathname === "/api/v1/rules") {
      if (method === "GET") {
        return jsonResponse({
          rules: await svc.listRules({
            lifecycle: url.searchParams.get("lifecycle") || "active",
            scope: url.searchParams.get("scope") || undefined,
            enforcement: url.searchParams.get("enforcement") || undefined,
            include_expired: url.searchParams.get("include_expired") === "true",
          }),
        });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.upsertRule(body, ctx), 201);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // GET|POST /api/v1/creds
    if (pathname === "/api/v1/creds") {
      if (method === "GET") {
        return jsonResponse(
          await svc.getEnvAndCreds({
            project_slug: url.searchParams.get("project") || undefined,
            includeRevoked: url.searchParams.get("include_revoked") === "true",
          }),
        );
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.upsertCredentialRef(body, ctx));
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // POST /api/v1/messages/:id/ack
    const ackMatch = /^\/api\/v1\/messages\/([^/]+)\/ack$/.exec(pathname);
    if (ackMatch) {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request, { optional: true });
      return jsonResponse(await svc.ackMessage({ ...body, id: decodeURIComponent(ackMatch[1]) }, ctx));
    }

    // GET|POST /api/v1/messages
    if (pathname === "/api/v1/messages") {
      if (method === "GET") {
        return jsonResponse({
          messages: await svc.listMessages({
            recipient: url.searchParams.get("recipient") || undefined,
            state: url.searchParams.get("state") || "open",
            project_slug: url.searchParams.get("project") || undefined,
            kind: url.searchParams.get("kind") || undefined,
            limit: url.searchParams.get("limit") || undefined,
          }),
        });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.postMessage(body, ctx), 201);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // PATCH /api/v1/tasks/:id
    const taskMatch = /^\/api\/v1\/tasks\/([^/]+)$/.exec(pathname);
    if (taskMatch) {
      if (method !== "PATCH") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "PATCH" });
      const body = await readJsonBody(request);
      return jsonResponse(await svc.upsertTask({ ...body, id: decodeURIComponent(taskMatch[1]) }, ctx));
    }

    // GET|POST /api/v1/tasks
    if (pathname === "/api/v1/tasks") {
      if (method === "GET") {
        return jsonResponse({
          tasks: await svc.listTasks({
            status: url.searchParams.get("status") || "active",
            project_slug: url.searchParams.get("project") || undefined,
            owner: url.searchParams.get("owner") || undefined,
            waiting_on: url.searchParams.get("waiting_on") || undefined,
            due_before: url.searchParams.get("due_before") || undefined,
            include_snoozed: url.searchParams.get("include_snoozed") === "true",
            limit: url.searchParams.get("limit") || undefined,
          }),
        });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.upsertTask(body, ctx), 201);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // GET /api/v1/memories/tree
    if (pathname === "/api/v1/memories/tree") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return jsonResponse(
        await svc.getMemoryTree({
          path_prefix: url.searchParams.get("path_prefix") || url.searchParams.get("path") || "",
          include_expired: url.searchParams.get("include_expired") === "true",
          include_context: url.searchParams.get("include_context") === "true",
        }),
      );
    }

    // POST /api/v1/memories/links
    if (pathname === "/api/v1/memories/links") {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request);
      return jsonResponse(await svc.linkMemories(body, ctx));
    }

    // POST /api/v1/memories/:id/forget
    const memForgetMatch = /^\/api\/v1\/memories\/([^/]+)\/forget$/.exec(pathname);
    if (memForgetMatch) {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request, { optional: true });
      const idOrKey = decodeURIComponent(memForgetMatch[1]);
      const arg =
        idOrKey.startsWith("mem_") || idOrKey.startsWith("rul_")
          ? { id: idOrKey }
          : idOrKey.includes("/")
            ? { path: idOrKey }
            : { key: idOrKey };
      return jsonResponse(await svc.forgetMemory({ ...arg, reason: body.reason || "" }, ctx));
    }

    // GET|POST /api/v1/memories
    if (pathname === "/api/v1/memories") {
      if (method === "GET") {
        return jsonResponse({
          memories: await svc.recallMemories({
            query: url.searchParams.get("q") || undefined,
            path_prefix: url.searchParams.get("path_prefix") || url.searchParams.get("path") || undefined,
            category: url.searchParams.get("category") || undefined,
            salience: url.searchParams.get("salience") || undefined,
            scope: url.searchParams.get("scope") || undefined,
            enforcement: url.searchParams.get("enforcement") || undefined,
            approval_status: url.searchParams.get("approval_status") || undefined,
            include_proposed: url.searchParams.get("include_proposed") === "true",
            include_links: url.searchParams.get("include_links") !== "false",
            include_expired: url.searchParams.get("include_expired") === "true",
            include_archived: url.searchParams.get("include_archived") === "true",
            limit: url.searchParams.get("limit") || undefined,
          }),
        });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.remember(body, ctx), 201);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // POST /api/v1/claims/:id/release
    const claimReleaseMatch = /^\/api\/v1\/claims\/([^/]+)\/release$/.exec(pathname);
    if (claimReleaseMatch) {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request, { optional: true });
      return jsonResponse(await svc.releaseClaim({ ...body, id: decodeURIComponent(claimReleaseMatch[1]) }, ctx));
    }

    // GET|POST /api/v1/claims
    if (pathname === "/api/v1/claims") {
      if (method === "GET") {
        return jsonResponse({
          claims: await svc.listClaims({
            status: url.searchParams.get("status") || "active",
            project_slug: url.searchParams.get("project") || undefined,
            owner_actor: url.searchParams.get("owner") || undefined,
            target_type: url.searchParams.get("target_type") || undefined,
            limit: url.searchParams.get("limit") || undefined,
          }),
        });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.claimWork(body, ctx), 201);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // POST /api/v1/loops/:id/runs (heartbeat — zero LLM tokens for GitHub Actions / Cloudflare crons)
    const loopRunsMatch = /^\/api\/v1\/loops\/([^/]+)\/runs$/.exec(pathname);
    if (loopRunsMatch) {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request);
      return jsonResponse(
        await svc.recordLoopRun({ ...body, loop_id: decodeURIComponent(loopRunsMatch[1]) }, ctx),
        201,
      );
    }

    // POST /api/v1/loops/:id/retire
    const loopRetireMatch = /^\/api\/v1\/loops\/([^/]+)\/retire$/.exec(pathname);
    if (loopRetireMatch) {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request, { optional: true });
      return jsonResponse(
        await svc.retireLoop({ ...body, id: decodeURIComponent(loopRetireMatch[1]) }, ctx),
      );
    }

    // GET|PUT /api/v1/loops/:id
    const loopMatch = /^\/api\/v1\/loops\/([^/]+)$/.exec(pathname);
    if (loopMatch) {
      const id = decodeURIComponent(loopMatch[1]);
      if (method === "GET") {
        const loop = await svc.getLoop(id, { runsLimit: url.searchParams.get("runs_limit") || 20 });
        if (url.searchParams.get("format") === "yaml") {
          return textResponse(formatLoopYaml(loop), 200, { "Content-Type": "text/yaml; charset=utf-8" });
        }
        return jsonResponse({ loop });
      }
      if (method === "PUT") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.upsertLoop({ ...body, id }, ctx));
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, PUT" });
    }

    // GET|POST /api/v1/loops
    if (pathname === "/api/v1/loops") {
      if (method === "GET") {
        const loops = await svc.listLoops({
          project_slug: url.searchParams.get("project") || undefined,
          status: url.searchParams.get("status") || "active",
          stale_only: url.searchParams.get("stale_only") === "true",
          include_runs: url.searchParams.get("include_runs") === "true",
          limit: url.searchParams.get("limit") || undefined,
        });
        if (url.searchParams.get("format") === "yaml") {
          return textResponse(formatLoopsYamlBundle(loops), 200, { "Content-Type": "text/yaml; charset=utf-8" });
        }
        return jsonResponse({ loops, meta_diagram: buildMetaLoopDiagram(loops, null, { ownerShort: config.ownerShort }) });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        return jsonResponse(await svc.upsertLoop(body, ctx), 201);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    }

    // GET /api/v1/search?q=...
    if (pathname === "/api/v1/search") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return jsonResponse(
        await svc.search(url.searchParams.get("q") || "", { limit: url.searchParams.get("limit") || undefined }),
      );
    }

    // POST /api/v1/audit/:id/revert
    const revertMatch = /^\/api\/v1\/audit\/([^/]+)\/revert$/.exec(pathname);
    if (revertMatch) {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request, { optional: true });
      return jsonResponse(await svc.revertAudit(decodeURIComponent(revertMatch[1]), ctx, body.reason || ""));
    }

    // GET /api/v1/audit
    if (pathname === "/api/v1/audit") {
      if (method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return jsonResponse({
        audit: await svc.listAudit({
          entity_type: url.searchParams.get("entity_type") || undefined,
          entity_id: url.searchParams.get("entity_id") || undefined,
          actor: url.searchParams.get("actor") || undefined,
          limit: url.searchParams.get("limit") || undefined,
        }),
      });
    }

    // POST /api/v1/quick (iPhone Shortcuts forgiving JSON capture)
    if (pathname === "/api/v1/quick") {
      if (method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      const body = await readJsonBody(request, { lenient: true });
      return jsonResponse(await svc.quickCapture(body, ctx), 201);
    }

    return jsonResponse({ error: "not_found" }, 404);
  } catch (err) {
    if (err instanceof HqValidationError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: "internal_error", message: "Unexpected HQ API error" }, 500);
  }
}
