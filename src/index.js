// Guarded personal HQ request handler:
//   - /api/v1/* & /api/openapi.json  -> Per-client Bearer tokens (api_clients)
//   - portal public routes           -> Each enabled portal authenticates its own (src/portals/registry.js)
//   - /, /projects/*, /artifacts/*, /inbox, /memory, /tasks, /audit, /clients, /ui/api/*, portal pages
//                                    -> Fail-closed Cloudflare Access human JWT
//
// OAuth 2.1 (/mcp, /authorize, /oauth/*, /.well-known/*) wraps this handler in src/worker.js
// so this module stays 100% pure Web APIs (runnable directly in Node 24 unit tests).

import { countNavigation, navigationUsage } from "./core/navigation.js";
import { electivePage, ownerAction } from "./electives/dashboard.js";
import { connectionRequest, manageConnection } from "./electives/connections.js";
import { handleApiRequest } from "./api.js";
import { getArtifactData, getArtifactHtml, getArtifactMeta, listArtifacts } from "./artifacts.js";
import { handleArtifactMapTileRequest, listMapTileProviders } from "./map-tiles.js";
import { requireAccessUser } from "./auth.js";
import { resolveHqConfig } from "./config.js";
import { HqValidationError } from "./core/guard.js";
import { formatLoopsYamlBundle, formatLoopYaml } from "./core/loops.js";
import { computeEffectiveOAuthPolicy, createHqService } from "./core/service.js";
import { defaultPinnedShortcuts, iconAliases, loadPortalTiles, runPortalHook } from "./portals/registry.js";
import {
  CSP_HQ_APP,
  CSP_HUB,
  baseUrl,
  buildArtifactCsp,
  htmlResponse,
  jsonResponse,
  textResponse,
  withSecurityHeaders,
} from "./security.js";
import { areaDecisionIds, buildAreas } from "./ui/areas.js";
import { FAVICON_SVG } from "./ui/favicon.js";
import { getArtifactAssetResponse, getFileResponse, handleTicketRequest } from "./tickets.js";
import {
  renderArtifactsPage,
  renderAuditPage,
  renderClientsPage,
  renderContextPage,
  renderInboxPage,
  renderLoopsPage,
  renderMemoryPage,
  renderProjectDetailPage,
  renderProjectsPage,
  renderTasksPage,
  renderUsagePage,
} from "./ui/hq_pages.js";
import { renderHubPage } from "./ui/hub.js";
import { formatProjectTaskGlance, injectHqHomeChrome, pickIconMeta, resolvePinnedShortcuts } from "./ui/pins.js";
import { siteFromConfig } from "./ui/site.js";

function safeUrlHost(raw) {
  if (typeof raw !== "string" || !raw) return "";
  try {
    return new URL(raw).host;
  } catch {
    return "";
  }
}

async function listOwnerOAuthGrants(oauthProvider) {
  if (!oauthProvider || typeof oauthProvider.listUserGrants !== "function") {
    return { available: false, grants: [] };
  }
  const items = [];
  let cursor;
  for (let page = 0; page < 5; page += 1) {
    const res = await oauthProvider.listUserGrants("owner", { limit: 100, ...(cursor ? { cursor } : {}) });
    if (Array.isArray(res?.items)) items.push(...res.items);
    if (!res?.cursor) break;
    cursor = res.cursor;
  }
  items.sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
  return { available: true, grants: items };
}

function injectArtifactDataScript(html, dataObj) {
  if (!dataObj || typeof html !== "string" || html.includes('id="hq-data"') || html.includes("id='hq-data'")) {
    return html;
  }
  const safeJson = JSON.stringify(dataObj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const tag = `<script type="application/json" id="hq-data">${safeJson}</script>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${tag}</head>`);
  if (/<body[^>]*>/i.test(html)) return html.replace(/<body[^>]*>/i, (m) => `${m}${tag}`);
  return `${html}${tag}`;
}

/** Everything an agent has proposed that still needs the owner's yes, whatever its type. */
function pendingProposals(svc) {
  return svc.recallMemories({ approval_status: "proposed", include_expired: true, limit: 100 });
}

function redirect(location) {
  return new Response(null, {
    status: 302,
    headers: withSecurityHeaders({ Location: location }),
  });
}

function verifySameOriginPost(request) {
  const reqOrigin = new URL(request.url).origin;
  const origin = request.headers.get("Origin");
  if (!origin || origin !== reqOrigin) return false;
  if (request.headers.get("X-Requested-With") !== "hq-ui") return false;
  return true;
}

async function parseUiJson(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createHqHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => Date.now());
  const nowIso = () => new Date(now()).toISOString();
  const tileCache = deps.tileCache;

  return async function handleRequest(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    // 0. Single-use Upload/Download Ticket Redemption (/t/upload/:token and /t/download/:token)
    // Authenticated exclusively by atomic single-use 256-bit SHA-256 token in D1 `tickets` (short TTL).
    if (pathname.startsWith("/t/upload/")) {
      const rawToken = decodeURIComponent(pathname.slice("/t/upload/".length));
      return handleTicketRequest(request, env, { action: "upload", rawToken, now: nowIso });
    }
    if (pathname.startsWith("/t/download/")) {
      const rawToken = decodeURIComponent(pathname.slice("/t/download/".length));
      return handleTicketRequest(request, env, { action: "download", rawToken, now: nowIso });
    }

    // 1. Thin REST API (/api/v1/* and /api/openapi.json) — Bearer token auth (api_clients)
    if (pathname === "/api/openapi.json" || pathname.startsWith("/api/v1/")) {
      return handleApiRequest(request, env, { fetchImpl, now: nowIso, nowMs: now });
    }

    // Per-deployment config (branding, owner, private folders, default pins) and enabled portals.
    const config = resolveHqConfig(env);
    const site = siteFromConfig(config);
    const defaultPins = defaultPinnedShortcuts(env, config);
    const pinIcons = iconAliases(env, config);
    const hqService = () => createHqService(env.DB, { now: nowIso, config, defaultPins });

    // 2. Portal routes that carry their own scoped auth (machine clients that can't do browser Access login).
    if (pathname.startsWith("/oauth/connections/")) return connectionRequest({ request, env, pathname, now });
    const publicPortalRes = await runPortalHook(env, "handlePublicRoute", { request, env, url, pathname, fetchImpl, now });
    if (publicPortalRes) return publicPortalRes;

    // 3. All other routes require a human Cloudflare Access JWT (strict fail-closed).
    const auth = await requireAccessUser(request, env, { fetchImpl, now });
    if (!auth.ok) return auth.response;
    const humanCtx = { actor: auth.principal.email, via: "ui", isHuman: true };

    // Authenticated redirects (only ever issued AFTER verifying Access JWT).
    if (pathname === "/favicon.svg" || pathname === "/favicon.ico") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      return new Response(FAVICON_SVG, {
        status: 200,
        headers: withSecurityHeaders({ "Content-Type": "image/svg+xml; charset=utf-8" }),
      });
    }

    // Pages and same-origin APIs of enabled portals (human Access session already verified above).
    const portalRes = await runPortalHook(env, "handleRoute", {
      request,
      env,
      url,
      pathname,
      now,
      principal: auth.principal,
      verifySameOriginPost,
    });
    if (portalRes) return portalRes;

    if (pathname === "/board" || pathname === "/board/") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      return redirect("/inbox");
    }
    if (pathname === "/work" || pathname === "/work/") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      return redirect("/tasks");
    }
    if (pathname === "/admin" || pathname === "/admin/") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      return redirect("/audit");
    }

    if (pathname === "/electives" || pathname.startsWith("/electives/")) {
      return electivePage({ env, request, pathname, site, email: auth.principal.email, now: now() });
    }

    // Hub index
    if (pathname === "/") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      const nowMs = now();

      const artifactsPromise = env?.HQ_KV ? listArtifacts(env).catch(() => []) : Promise.resolve([]);
      const dbPromise = env?.DB
        ? (() => {
            const svc = hqService();
            const loadAreas = async () => {
              const memories = await svc.recallMemories({ path_prefix: "areas", children_only: true, include_expired: true, include_links: false, limit: 100 });
              const ids = areaDecisionIds(memories);
              // Only the owner's own open tasks count as "needs you".
              return { memories, decisions: ids.length ? await svc.listTasks({ ids, owner: config.ownerHandle, limit: 100 }) : [] };
            };
            return Promise.all([
              svc.getBrief({ limit: 5 }).catch(() => null),
              svc.getPinnedShortcuts().catch(() => ({ shortcuts: defaultPins, is_default: true })),
              svc.getTaskGlanceStats().catch(() => null),
              loadAreas().catch(() => ({})),
            ]);
          })()
        : Promise.resolve([null, { shortcuts: defaultPins, is_default: true }, null, {}]);

      const [artifacts, [brief, savedPins, taskStats, areas], portalTiles] = await Promise.all([
        artifactsPromise,
        dbPromise,
        loadPortalTiles(env, { nowMs }),
      ]);

      const pinnedShortcuts = resolvePinnedShortcuts({
        shortcuts: savedPins.shortcuts,
        isDefault: savedPins.is_default,
        artifacts,
        projects: brief?.projects ?? [],
        portalTiles,
        taskStats,
        iconAliases: pinIcons,
        artifactLabels: config.artifactLabels,
      });
      return htmlResponse(
        renderHubPage({
          site,
          email: auth.principal.email,
          brief,
          pinnedShortcuts,
          areas: buildAreas({ ...areas, artifacts, nowIso: new Date(nowMs).toISOString() }),
        }),
        200,
        CSP_HUB,
      );
    }

    // ── HQ Dashboard Pages (backed by D1) ────────────────────────────────────
    if (pathname === "/projects" || pathname.startsWith("/projects/") || ["/memory", "/context", "/loops", "/inbox", "/rules", "/tasks", "/audit", "/clients", "/usage"].includes(pathname)) {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      if (!env?.DB) return textResponse("HQ D1 database binding (DB) is not configured", 503);
      const svc = hqService();
      try {
        if (pathname === "/projects") {
          const [projects, savedPins] = await Promise.all([svc.listProjects(), svc.getPinnedShortcuts()]);
          const pinnedKeys = new Set(savedPins.shortcuts.map((s) => `${s.kind}:${s.slug}`));
          return htmlResponse(renderProjectsPage({ site, email: auth.principal.email, projects, pinnedKeys }), 200, CSP_HQ_APP);
        }
        if (pathname.startsWith("/projects/")) {
          const slug = decodeURIComponent(pathname.slice("/projects/".length));
          const detail = await svc.getProject(slug, { includeArchived: url.searchParams.get("all") === "1" });
          return htmlResponse(renderProjectDetailPage({ site, email: auth.principal.email, detail }), 200, CSP_HQ_APP);
        }
        if (pathname === "/memory") {
          const query = url.searchParams.get("q") || "";
          const filterPath = url.searchParams.get("path") || "";
          const filterCategory = url.searchParams.get("category") || "all";
          const filterSalience = url.searchParams.get("salience") || "all";
          const filterScope = url.searchParams.get("scope") || "";
          const filterEnforcement = url.searchParams.get("enforcement") || "all";
          const showArchived = url.searchParams.get("show") === "archived";
          const limit = 100;
          const onlyRules = filterCategory === "rule";
          const filters = {
            query: query || undefined,
            path_prefix: filterPath || undefined,
            category: onlyRules ? "all" : filterCategory,
            salience: filterSalience,
            scope: filterScope || undefined,
            enforcement: filterEnforcement,
            limit,
          };
          // Rules and other memories are separate queries so a long list of one can't push out the other.
          const [rules, memories, archived, proposals, tree] = await Promise.all([
            showArchived ? [] : svc.recallMemories({ ...filters, governed: true }),
            showArchived || onlyRules ? [] : svc.recallMemories({ ...filters, governed: false }),
            showArchived ? svc.recallMemories({ ...filters, inactive: true, ...(onlyRules ? { governed: true } : {}) }) : null,
            pendingProposals(svc),
            svc.getMemoryTree(),
          ]);
          return htmlResponse(
            renderMemoryPage({
              site,
              email: auth.principal.email,
              rules,
              memories,
              proposals,
              archived,
              tree,
              query,
              filterPath,
              filterCategory,
              filterSalience,
              filterScope,
              filterEnforcement,
              limit,
            }),
            200,
            CSP_HQ_APP,
          );
        }
        if (pathname === "/rules") {
          // Rules are part of the Memory page now. Old filtered links keep their exact filter.
          const enforcement = url.searchParams.get("enforcement");
          const to = new URLSearchParams(enforcement && enforcement !== "all" ? { enforcement } : { category: "rule" });
          const scope = url.searchParams.get("scope");
          if (scope) to.set("scope", scope);
          return redirect(`/memory?${to}`);
        }
        if (pathname === "/context") {
          const filterLifecycle = url.searchParams.get("lifecycle") || "active";
          const filterKind = url.searchParams.get("kind") || "all";
          const filterProject = url.searchParams.get("project") || "";
          const staleOnly = url.searchParams.get("stale") === "1";
          const [items, proposedRules] = await Promise.all([
            svc.listContext({
              project_slug: filterProject || undefined,
              kind: filterKind,
              lifecycle: filterLifecycle,
              stale_only: staleOnly,
              limit: 150,
            }),
            pendingProposals(svc),
          ]);
          return htmlResponse(
            renderContextPage({
              site,
              email: auth.principal.email,
              items,
              filterLifecycle,
              filterKind,
              filterProject,
              staleOnly,
              pendingRuleProposals: proposedRules.length,
            }),
            200,
            CSP_HQ_APP,
          );
        }
        if (pathname === "/loops") {
          const format = url.searchParams.get("format") || "";
          const oneId = url.searchParams.get("id") || "";
          if (format === "yaml" && oneId) {
            const loop = await svc.getLoop(oneId);
            return textResponse(formatLoopYaml(loop), 200, { "Content-Type": "text/yaml; charset=utf-8" });
          }
          const filterStatus = url.searchParams.get("status") || "active";
          const filterProject = url.searchParams.get("project") || "";
          const [loops, brief] = await Promise.all([
            svc.listLoops({
              project_slug: filterProject || undefined,
              status: filterStatus,
              include_runs: format !== "yaml",
              limit: 200,
            }),
            format === "yaml" ? Promise.resolve(null) : svc.getBrief({ limit: 1 }),
          ]);
          if (format === "yaml") {
            return textResponse(formatLoopsYamlBundle(loops), 200, { "Content-Type": "text/yaml; charset=utf-8" });
          }
          return htmlResponse(
            renderLoopsPage({
              site,
              email: auth.principal.email,
              loops,
              summary: brief?.loops_summary ?? null,
              filterStatus,
              filterProject,
            }),
            200,
            CSP_HQ_APP,
          );
        }
        if (pathname === "/inbox") {
          const filterState = url.searchParams.get("state") || "active";
          const messages = await svc.listMessages({ state: filterState, limit: 50 });
          return htmlResponse(renderInboxPage({ site, email: auth.principal.email, messages, filterState }), 200, CSP_HQ_APP);
        }
        if (pathname === "/tasks") {
          const statusParam = (url.searchParams.get("status") || "").toLowerCase();
          const viewParam = (url.searchParams.get("view") || "").toLowerCase();
          const initialView =
            viewParam ||
            (statusParam === "done" || statusParam === "cancelled"
              ? "done"
              : statusParam === "waiting" || statusParam === "backlog"
                ? statusParam
                : statusParam === "open" || statusParam === "active"
                  ? "active"
                  : "");
          const [tasks, projects, brief] = await Promise.all([
            svc.listTasks({
              status: "all",
              include_snoozed: true,
              limit: 1000,
            }),
            svc.listProjects().catch(() => []),
            svc.getBrief({ limit: 1 }).catch(() => null),
          ]);
          const ls = brief?.loops_summary;
          const loopsAttentionCount =
            ls?.attention_count ??
            (ls
              ? Number(ls.failing_count || 0) +
                Number(ls.stale_count || 0) +
                Number(ls.unreported_count || 0) +
                Number(ls.due_for_review_count || 0) +
                Number(ls.past_end_count || 0)
              : 0);
          return htmlResponse(
            renderTasksPage({
              site,
              email: auth.principal.email,
              tasks,
              projects,
              loopsAttentionCount,
              nowIso: new Date(now()).toISOString(),
              initialView,
              initialProject: url.searchParams.get("project") || "",
              initialQuery: url.searchParams.get("q") || "",
            }),
            200,
            CSP_HQ_APP,
          );
        }
        if (pathname === "/usage") {
          const usage = await navigationUsage(env.DB, now());
          return htmlResponse(renderUsagePage({ site, email: auth.principal.email, usage }), 200, CSP_HQ_APP);
        }
        if (pathname === "/audit") {
          const entries = await svc.listAudit({ limit: 60 });
          return htmlResponse(renderAuditPage({ site, email: auth.principal.email, entries }), 200, CSP_HQ_APP);
        }
        if (pathname === "/clients") {
          const [clients, policies, grantResult] = await Promise.all([
            svc.listApiClients(),
            svc.listOAuthPolicies(),
            listOwnerOAuthGrants(env?.OAUTH_PROVIDER),
          ]);
          const policyByKey = new Map(policies.map((p) => [p.policy_key, p]));
          const oauthClients = grantResult.grants.map((g) => {
            const actorLabel = typeof g?.metadata?.label === "string" && g.metadata.label.trim() ? g.metadata.label.trim() : "";
            const grantPolicy = policyByKey.get(`grant:${g.id}`) ?? null;
            const actorPolicy = actorLabel ? policyByKey.get(`actor:${actorLabel}`) ?? null : null;
            const effective = computeEffectiveOAuthPolicy({
              props: {
                scopes: Array.isArray(g?.scope) ? g.scope : [],
                allowWrite: g?.metadata?.allowWrite,
                allowArtifacts: g?.metadata?.allowArtifacts,
              },
              grantPolicy,
              actorPolicy,
            });
            return {
              id: g.id,
              client_id: g.clientId || "",
              label: grantPolicy?.label || actorLabel || safeUrlHost(g.clientId) || g.clientId || "MCP Client",
              actor_label: actorLabel,
              redirect_host: safeUrlHost(g.redirectUri),
              scopes: Array.isArray(g?.scope) ? g.scope : [],
              created_at: g?.createdAt ? new Date(Number(g.createdAt) * 1000).toISOString() : "",
              effective,
              policy: grantPolicy,
            };
          });
          const origin = baseUrl(env, request);
          return htmlResponse(
            renderClientsPage({
              site,
              email: auth.principal.email,
              clients,
              oauthAvailable: grantResult.available,
              oauthClients,
              origin,
              openApiUrl: `${origin}/api/openapi.json`,
            }),
            200,
            CSP_HQ_APP,
          );
        }
      } catch (err) {
        if (err instanceof HqValidationError) return textResponse(err.message, err.status);
        throw err;
      }
    }

    // ── HQ Dashboard Same-Origin Mutation Endpoints (/ui/api/*) ──────────────
    if (pathname.startsWith("/ui/api/")) {
      if (request.method !== "POST") return textResponse("Method not allowed", 405, { Allow: "POST" });
      if (!verifySameOriginPost(request)) {
        return jsonResponse({ error: "csrf_rejected", message: "Invalid Origin or CSRF header" }, 403);
      }
      if (!env?.DB) return jsonResponse({ error: "storage_unconfigured", message: "HQ D1 binding unavailable" }, 503);
      const body = await parseUiJson(request);
      if (!body) return jsonResponse({ error: "invalid_json", message: "Invalid JSON body" }, 400);

      const svc = hqService();
      try {
        if (pathname.startsWith("/ui/api/connections/")) {
          return await manageConnection(env, pathname, body, { ...humanCtx, now: now() });
        }
        if (pathname.startsWith("/ui/api/electives/")) {
          return await ownerAction(env, pathname, body, { ...humanCtx, now: now() });
        }
        switch (pathname) {
          case "/ui/api/navigation":
            return await countNavigation(env.DB, body.section, now())
              ? jsonResponse({ ok: true })
              : jsonResponse({ error: "invalid_section" }, 400);
          case "/ui/api/projects":
            return jsonResponse(await svc.upsertProject(body, humanCtx));
          case "/ui/api/context":
            return jsonResponse(await svc.saveContext(body, humanCtx));
          case "/ui/api/messages":
            return jsonResponse(await svc.postMessage(body, humanCtx));
          case "/ui/api/messages/ack":
            return jsonResponse(await svc.ackMessage(body, humanCtx));
          case "/ui/api/rules":
            return jsonResponse(await svc.upsertRule(body, humanCtx));
          case "/ui/api/rules/approve":
            return jsonResponse(await svc.approveRule(body.id, humanCtx));
          case "/ui/api/rules/reject":
            return jsonResponse(await svc.rejectRule(body.id, humanCtx, body.reason || ""));
          case "/ui/api/memories":
            return jsonResponse(await svc.remember(body, humanCtx));
          case "/ui/api/memories/links":
            return jsonResponse(await svc.linkMemories(body, humanCtx));
          case "/ui/api/memories/forget":
            return jsonResponse(await svc.forgetMemory(body, humanCtx));
          case "/ui/api/claims":
            return jsonResponse(await svc.claimWork(body, humanCtx), 201);
          case "/ui/api/claims/release":
            return jsonResponse(await svc.releaseClaim(body, humanCtx));
          case "/ui/api/pins":
            return jsonResponse(await svc.updatePinnedShortcut(body, humanCtx));
          case "/ui/api/loops":
            return jsonResponse(await svc.upsertLoop(body, humanCtx));
          case "/ui/api/loops/status":
            return jsonResponse(await svc.retireLoop(body, humanCtx));
          case "/ui/api/loops/runs":
            return jsonResponse(await svc.recordLoopRun(body, humanCtx), 201);
          case "/ui/api/tasks":
            return jsonResponse(await svc.upsertTask(body, humanCtx));
          case "/ui/api/audit/revert":
            return jsonResponse(await svc.revertAudit(body.audit_id, humanCtx, body.reason || ""));
          case "/ui/api/clients":
            return jsonResponse(await svc.createApiClient(body, humanCtx), 201);
          case "/ui/api/clients/revoke":
            return jsonResponse(await svc.revokeApiClient(body.id, humanCtx));
          case "/ui/api/oauth-clients/policy":
            return jsonResponse(await svc.upsertOAuthPolicy(body, humanCtx));
          case "/ui/api/oauth-clients/revoke": {
            if (!env?.OAUTH_PROVIDER || typeof env.OAUTH_PROVIDER.revokeGrant !== "function") {
              return jsonResponse({ error: "oauth_unavailable", message: "OAuth provider is not initialized" }, 503);
            }
            const grantId = typeof body.grant_id === "string" ? body.grant_id.trim() : "";
            if (!grantId || grantId.length > 140 || grantId.includes(":")) {
              return jsonResponse({ error: "invalid_grant_id", message: "Valid grant_id is required" }, 400);
            }
            await env.OAUTH_PROVIDER.revokeGrant(grantId, "owner");
            await svc.deleteOAuthPolicy(`grant:${grantId}`);
            const label = typeof body.label === "string" ? body.label.trim().slice(0, 100) : grantId;
            const auditId = await svc.recordAudit({
              actor: humanCtx.actor,
              via: "ui",
              action: "revoke",
              entity_type: "oauth_grant",
              entity_id: grantId,
              before: { grant_id: grantId, label },
              after: null,
              reason: `Revoked OAuth MCP grant (${label})`,
            });
            return jsonResponse({ ok: true, grant_id: grantId, audit_id: auditId });
          }
          default:
            return jsonResponse({ error: "not_found" }, 404);
        }
      } catch (err) {
        if (err instanceof HqValidationError) {
          return jsonResponse({ error: err.code, message: err.message }, err.status);
        }
        return jsonResponse({ error: "internal_error", message: "Unexpected HQ error" }, 500);
      }
    }

    // ── General Artifact Store Browser Routes (Access human JWT, strict static CSP) ─

    if (pathname === "/artifacts" || pathname === "/artifacts/") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      try {
        const nowMs = now();

        const artifactsPromise = env?.HQ_KV ? listArtifacts(env) : Promise.resolve([]);
        const dbPromise = env?.DB
          ? (() => {
              const svc = hqService();
              return Promise.all([
                svc.getPinnedShortcuts().catch(() => ({ shortcuts: defaultPins, is_default: true })),
                svc.getTaskGlanceStats().catch(() => null),
              ]);
            })()
          : Promise.resolve([{ shortcuts: defaultPins, is_default: true }, null]);

        const [rawArtifacts, [savedPins, taskStats], portalTiles] = await Promise.all([
          artifactsPromise,
          dbPromise,
          loadPortalTiles(env, { nowMs }),
        ]);
        const tileBySlug = new Map(portalTiles.map((t) => [t.slug, t]));

        // Check for optional R2 cover images (artifacts/:slug/preview.webp or overworld plate.webp) in parallel.
        const previewBySlug = new Map();
        if (env?.HQ_R2 && typeof env.HQ_R2.head === "function") {
          await Promise.all(
            rawArtifacts.map(async (a) => {
              const candidates =
                a.slug === "overworld"
                  ? [`artifacts/${a.slug}/preview.webp`, `artifacts/${a.slug}/plate.webp`]
                  : [`artifacts/${a.slug}/preview.webp`, `artifacts/${a.slug}/preview.png`];
              for (const key of candidates) {
                try {
                  const hit = await env.HQ_R2.head(key);
                  if (hit) {
                    const asset = key.slice(`artifacts/${a.slug}/`.length);
                    previewBySlug.set(a.slug, `/artifacts/${encodeURIComponent(a.slug)}/${asset}`);
                    break;
                  }
                } catch {
                  // ignore R2 head error
                }
              }
            }),
          );
        }

        const pinnedKeys = new Set(savedPins.shortcuts.map((s) => `${s.kind}:${s.slug}`));

        const enriched = rawArtifacts.map((a) => {
          const iconMeta = pickIconMeta(a.slug, a.project_slug || a.slug, "artifact", pinIcons);
          const tile = tileBySlug.get(a.slug) ?? null;
          let glance = a.glance || null;
          if (tile?.hasLive) {
            glance = tile.liveGlance;
          } else if (a.slug === "overworld" && !glance && taskStats) {
            glance = {
              value: `${taskStats.total_active} open`,
              label: "Active tasks",
              delta: taskStats.total_waiting > 0 ? `${taskStats.total_waiting} waiting` : "0 waiting",
              tone: "neutral",
              sensitive: false,
            };
          } else if (!glance && a.project_slug && taskStats?.by_project?.[a.project_slug]) {
            glance = formatProjectTaskGlance(a.project_slug, taskStats, null);
          }
          return {
            ...a,
            tone: iconMeta.tone,
            icon_svg: iconMeta.svg,
            glance,
            preview_url: previewBySlug.get(a.slug) || null,
            sparkline_svg: tile?.sparklineSvg || "",
            ...(tile?.label ? { short_label: tile.label } : {}),
            ...(tile?.updatedLabel ? { updated_label: tile.updatedLabel } : {}),
          };
        });

        // Show pinned artifacts first, then most recently updated.
        enriched.sort((a, b) => {
          const pa = pinnedKeys.has(`artifact:${a.slug}`) ? 0 : 1;
          const pb = pinnedKeys.has(`artifact:${b.slug}`) ? 0 : 1;
          if (pa !== pb) return pa - pb;
          return String(b.updated_at || "").localeCompare(String(a.updated_at || "")) || a.slug.localeCompare(b.slug);
        });

        return htmlResponse(
          renderArtifactsPage({ site, email: auth.principal.email, artifacts: enriched, pinnedKeys }),
          200,
          CSP_HQ_APP,
        );
      } catch (err) {
        if (err instanceof HqValidationError) return textResponse(err.message, err.status);
        throw err;
      }
    }

    // Same-origin XYZ raster map tile proxy for artifacts (Access human JWT, opt-in via MAP_TILE_PROVIDERS)
    if (pathname === "/artifacts/_tiles") {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      return jsonResponse({ providers: listMapTileProviders(config.mapTileProviders) }, 200);
    }
    const artifactTileRoute = /^\/artifacts\/_tiles\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (artifactTileRoute) {
      let providerId, rawZ, rawX, rawY;
      try {
        providerId = decodeURIComponent(artifactTileRoute[1]);
        rawZ = decodeURIComponent(artifactTileRoute[2]);
        rawX = decodeURIComponent(artifactTileRoute[3]);
        rawY = decodeURIComponent(artifactTileRoute[4]);
      } catch {
        return textResponse("Invalid tile path encoding", 400);
      }
      return handleArtifactMapTileRequest(request, env, {
        providers: config.mapTileProviders,
        providerId,
        rawZ,
        rawX,
        rawY,
        fetchImpl,
        cache: tileCache,
        ctx,
      });
    }

    const artifactDataRoute = /^\/artifacts\/([^/]+)\/data\.json$/.exec(pathname);
    if (artifactDataRoute) {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      const slug = decodeURIComponent(artifactDataRoute[1]);
      try {
        if (slug === "overworld" && env?.DB && url.searchParams.get("static") !== "1") {
          let sidecar = null;
          let artifacts = [];
          try {
            [sidecar, artifacts] = await Promise.all([
              getArtifactData(env, slug).catch((err) => {
                if (err instanceof HqValidationError && err.code === "not_found") return null;
                throw err;
              }),
              env?.HQ_KV ? listArtifacts(env).catch(() => []) : Promise.resolve([]),
            ]);
          } catch (err) {
            if (!(err instanceof HqValidationError && err.code === "not_found")) throw err;
          }
          const live = await hqService().getOverworldData(sidecar, { artifacts });
          return jsonResponse(live, 200);
        }
        const data = await getArtifactData(env, slug);
        return jsonResponse(data, 200);
      } catch (err) {
        if (err instanceof HqValidationError) {
          return jsonResponse({ error: err.code, message: err.message }, err.status);
        }
        throw err;
      }
    }

    const artifactHtmlRoute = /^\/artifacts\/([^/]+)\/?$/.exec(pathname);
    if (artifactHtmlRoute) {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      const slug = decodeURIComponent(artifactHtmlRoute[1]);
      try {
        const [html, meta] = await Promise.all([
          getArtifactHtml(env, slug),
          getArtifactMeta(env, slug).catch(() => null),
        ]);
        let sidecar = null;
        try {
          sidecar = await getArtifactData(env, slug);
        } catch {
          sidecar = null;
        }
        const injectedData =
          slug === "overworld" && env?.DB
            ? await hqService().getOverworldData(sidecar, {
                artifacts: env?.HQ_KV ? await listArtifacts(env).catch(() => []) : [],
              })
            : sidecar;
        const withChrome = injectHqHomeChrome(html, {
          slug,
          title: meta?.title || "",
          projectSlug: meta?.project_slug || null,
        });
        return htmlResponse(
          injectArtifactDataScript(withChrome, injectedData),
          200,
          buildArtifactCsp(baseUrl(env, request), slug),
        );
      } catch (err) {
        if (err instanceof HqValidationError) return textResponse(err.message, err.status);
        throw err;
      }
    }

    // Artifact R2 Binary Assets (Access human JWT, inline safe raster/media only -> R2 key artifacts/:slug/:asset)
    const artifactAssetRoute = /^\/artifacts\/([^/]+)\/(.+)$/.exec(pathname);
    if (artifactAssetRoute) {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      const slug = decodeURIComponent(artifactAssetRoute[1]);
      const assetPath = decodeURIComponent(artifactAssetRoute[2]);
      try {
        return await getArtifactAssetResponse(env, slug, assetPath);
      } catch (err) {
        if (err instanceof HqValidationError) return textResponse(err.message, err.status);
        throw err;
      }
    }

    // Private R2 File Downloads (Access human JWT, Content-Disposition: attachment)
    if (pathname.startsWith("/files/")) {
      if (request.method !== "GET") return textResponse("Method not allowed", 405, { Allow: "GET" });
      const key = decodeURIComponent(pathname.slice("/files/".length));
      try {
        return await getFileResponse(env, key);
      } catch (err) {
        if (err instanceof HqValidationError) return textResponse(err.message, err.status);
        throw err;
      }
    }

    return textResponse("Not found", 404);
  };
}

const defaultHandler = createHqHandler();

export default {
  fetch(request, env, ctx) {
    return defaultHandler(request, env, ctx);
  },
};
