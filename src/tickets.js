// Single-use short-lived Upload/Download Tickets (backed by atomic D1 consumption)
// for zero-token-burn Artifact publishing (HQ_KV + optional HQ_R2 versioning) and private R2 files.

import {
  cleanArtifactSlug,
  getArtifactData,
  getArtifactHtml,
  MAX_ARTIFACT_REQUEST_BYTES,
  publishArtifact,
} from "./artifacts.js";
import { resolveHqConfig } from "./config.js";
import {
  assertSafePayload,
  cleanActor,
  cleanEnum,
  cleanSlug,
  cleanString,
  guardPolicyFromConfig,
  HqValidationError,
  OPEN_GUARD_POLICY,
} from "./core/guard.js";
import { createHqService } from "./core/service.js";
import { defaultPinnedShortcuts } from "./portals/registry.js";
import { jsonResponse, newId, randomToken, sha256Hex, withSecurityHeaders } from "./security.js";

const DEFAULT_TTL_SECONDS = 300;
const MAX_TTL_SECONDS = 900;
const DEFAULT_FILE_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB
const HARD_FILE_MAX_BYTES = 50 * 1024 * 1024; // 50 MiB
export const ARTIFACT_FILE_PREFIX = "artifacts/";
const FILE_KEY_RE = /^[a-z0-9][a-z0-9._/-]{0,199}$/;
const DOT_SEGMENT_RE = /(?:^|\/)\.\.?(?:$|\/)/;

function guardFor(env) {
  return guardPolicyFromConfig(resolveHqConfig(env));
}
const TEXT_MIME_RE = /^(?:text\/|application\/(?:json|xml|javascript|x-yaml)|image\/svg\+xml)/i;
const SAFE_INLINE_ASSET_MIME_RE =
  /^(?:image\/(?:webp|png|jpeg|gif|avif)|audio\/(?:mpeg|mp4|ogg|wav|webm)|video\/(?:mp4|webm))$/i;

function safeJson(raw, fallback = {}) {
  try {
    const p = JSON.parse(raw);
    return p && typeof p === "object" && !Array.isArray(p) ? p : fallback;
  } catch {
    return fallback;
  }
}

export function cleanFileKey(rawKey, policy = OPEN_GUARD_POLICY) {
  const key = cleanString(rawKey, 200, "key", true).replace(/\\/g, "/");
  if (!FILE_KEY_RE.test(key) || key.includes("..") || key.includes("//") || key.startsWith("/") || key.endsWith("/")) {
    throw new HqValidationError(
      "invalid_input",
      "File key must be 1-200 lowercase chars (a-z, 0-9, '.', '_', '-', '/') with no '..' or leading/trailing '/'",
      400,
    );
  }
  if (DOT_SEGMENT_RE.test(key) || (policy.segmentRe && policy.segmentRe.test(key))) {
    throw new HqValidationError("forbidden_private_data", "Rejected forbidden private path segment in file key.", 422);
  }
  return key;
}

export function cleanFilePrefix(rawPrefix, policy = OPEN_GUARD_POLICY) {
  const prefix = cleanString(rawPrefix, 200, "prefix", true).replace(/\\/g, "/");
  if (!FILE_KEY_RE.test(prefix) || prefix.includes("..") || prefix.includes("//") || prefix.startsWith("/")) {
    throw new HqValidationError(
      "invalid_input",
      "File prefix must be 1-200 lowercase chars (a-z, 0-9, '.', '_', '-', '/') with no '..' or leading '/'",
      400,
    );
  }
  if (DOT_SEGMENT_RE.test(prefix) || (policy.segmentRe && policy.segmentRe.test(prefix))) {
    throw new HqValidationError("forbidden_private_data", "Rejected forbidden private path segment in file prefix.", 422);
  }
  return prefix;
}

function clampTtl(raw) {
  if (raw === undefined || raw === null || raw === "") return DEFAULT_TTL_SECONDS;
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n) || n < 30 || n > MAX_TTL_SECONDS) {
    throw new HqValidationError("invalid_input", `ttl_seconds must be between 30 and ${MAX_TTL_SECONDS}`, 400);
  }
  return n;
}

async function sha256BytesHex(buf) {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function requireDb(env) {
  if (!env?.DB) {
    throw new HqValidationError("storage_unconfigured", "HQ D1 database binding (DB) is not configured", 503);
  }
  return env.DB;
}

function requireR2(env) {
  if (!env?.HQ_R2) {
    throw new HqValidationError(
      "storage_unconfigured",
      "Private R2 file storage (HQ_R2) is not bound yet. Artifact tickets work via HQ_KV; bind HQ_R2 for general binary files.",
      503,
    );
  }
  return env.HQ_R2;
}

export async function createUploadTicket(env, input, { actor, via = "mcp", origin, nowMs = () => Date.now() }) {
  assertSafePayload(input, "$", guardFor(env));
  const db = requireDb(env);
  const target_kind = cleanEnum(input.target_kind ?? "artifact", ["artifact", "file"], "target_kind");
  const ttlSeconds = clampTtl(input.ttl_seconds);
  const tsMs = nowMs();
  const createdAt = new Date(tsMs).toISOString();
  const expiresAt = new Date(tsMs + ttlSeconds * 1000).toISOString();
  const cleanBy = cleanActor(actor);

  let target_key;
  let content_type;
  let max_bytes;
  let meta;

  if (target_kind === "artifact") {
    target_key = cleanArtifactSlug(input.slug ?? input.target_key);
    content_type = cleanString(input.content_type || "application/json", 120, "content_type", false);
    const reqMax = input.max_bytes !== undefined ? Math.trunc(Number(input.max_bytes)) : MAX_ARTIFACT_REQUEST_BYTES;
    if (!Number.isFinite(reqMax) || reqMax < 1024 || reqMax > MAX_ARTIFACT_REQUEST_BYTES) {
      throw new HqValidationError("invalid_input", `Artifact max_bytes must be between 1024 and ${MAX_ARTIFACT_REQUEST_BYTES}`, 400);
    }
    max_bytes = reqMax;
    meta = {
      ...(input.title ? { title: cleanString(input.title, 120, "title", false) } : {}),
      ...(input.description ? { description: cleanString(input.description, 400, "description", false) } : {}),
      ...(input.project_slug ? { project_slug: cleanSlug(input.project_slug, "project_slug", false) } : {}),
      ...(input.reason ? { reason: cleanString(input.reason, 300, "reason", false) } : {}),
    };
  } else {
    requireR2(env);
    target_key = cleanFileKey(input.key ?? input.target_key, guardFor(env));
    content_type = cleanString(input.content_type || "application/octet-stream", 120, "content_type", true);
    const reqMax = input.max_bytes !== undefined ? Math.trunc(Number(input.max_bytes)) : DEFAULT_FILE_MAX_BYTES;
    if (!Number.isFinite(reqMax) || reqMax < 1 || reqMax > HARD_FILE_MAX_BYTES) {
      throw new HqValidationError("invalid_input", `File max_bytes must be between 1 and ${HARD_FILE_MAX_BYTES}`, 400);
    }
    max_bytes = reqMax;
    meta = {
      ...(input.project_slug ? { project_slug: cleanSlug(input.project_slug, "project_slug", false) } : {}),
      ...(input.description ? { description: cleanString(input.description, 400, "description", false) } : {}),
    };
  }

  const id = newId("tkt");
  const rawToken = `tkt_${randomToken(32)}`;
  const token_hash = await sha256Hex(rawToken);

  await db
    .prepare(
      `INSERT INTO tickets
         (id, token_hash, action, target_kind, target_key, content_type, max_bytes, meta_json, actor, via, expires_at, created_at)
       VALUES (?1, ?2, 'upload', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    )
    .bind(id, token_hash, target_kind, target_key, content_type, max_bytes, JSON.stringify(meta), cleanBy, via, expiresAt, createdAt)
    .run();

  const base = String(origin || "https://hq.example.com").replace(/\/+$/, "");
  const upload_url = `${base}/t/upload/${rawToken}`;

  return {
    ticket_id: id,
    action: "upload",
    target_kind,
    target_key,
    method: "PUT",
    upload_url,
    content_type,
    max_bytes,
    expires_at: expiresAt,
    single_use: true,
    usage_hint:
      target_kind === "artifact"
        ? `PUT raw text/html (or JSON {html, data, title, description}) directly to upload_url within ${ttlSeconds}s.`
        : `PUT raw binary bytes (Content-Type: ${content_type}) directly to upload_url within ${ttlSeconds}s.`,
  };
}

export async function createDownloadTicket(env, input, { actor, via = "mcp", origin, nowMs = () => Date.now() }) {
  assertSafePayload(input, "$", guardFor(env));
  const db = requireDb(env);
  const target_kind = cleanEnum(input.target_kind ?? "artifact", ["artifact", "file"], "target_kind");
  const ttlSeconds = clampTtl(input.ttl_seconds);
  const tsMs = nowMs();
  const createdAt = new Date(tsMs).toISOString();
  const expiresAt = new Date(tsMs + ttlSeconds * 1000).toISOString();
  const cleanBy = cleanActor(actor);

  let target_key;
  let meta = {};
  if (target_kind === "artifact") {
    target_key = cleanArtifactSlug(input.slug ?? input.target_key);
    const part = cleanEnum(input.part ?? "html", ["html", "data"], "part");
    // Verify the requested artifact part exists before minting a download ticket.
    if (part === "html") await getArtifactHtml(env, target_key);
    else await getArtifactData(env, target_key);
    meta = { part };
  } else {
    const r2 = requireR2(env);
    target_key = cleanFileKey(input.key ?? input.target_key, guardFor(env));
    const head = await r2.head(target_key);
    if (!head) throw new HqValidationError("not_found", `File "${target_key}" not found in HQ_R2`, 404);
  }

  const id = newId("tkt");
  const rawToken = `tkt_${randomToken(32)}`;
  const token_hash = await sha256Hex(rawToken);

  await db
    .prepare(
      `INSERT INTO tickets
         (id, token_hash, action, target_kind, target_key, content_type, max_bytes, meta_json, actor, via, expires_at, created_at)
       VALUES (?1, ?2, 'download', ?3, ?4, '', 0, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(id, token_hash, target_kind, target_key, JSON.stringify(meta), cleanBy, via, expiresAt, createdAt)
    .run();

  const base = String(origin || "https://hq.example.com").replace(/\/+$/, "");
  return {
    ticket_id: id,
    action: "download",
    target_kind,
    target_key,
    method: "GET",
    download_url: `${base}/t/download/${rawToken}`,
    expires_at: expiresAt,
    single_use: true,
  };
}

export async function listFiles(env, { project_slug, prefix, limit = 50 } = {}) {
  const db = requireDb(env);
  const lim = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
  const clauses = [];
  const binds = [];
  if (project_slug) {
    const slug = cleanSlug(project_slug, "project_slug", true);
    binds.push(slug);
    clauses.push(`project_slug = ?${binds.length}`);
  }
  if (prefix) {
    const cleaned = cleanFilePrefix(prefix, guardFor(env));
    const escapedLike = cleaned.replace(/[\\%_]/g, "\\$&") + "%";
    binds.push(escapedLike);
    clauses.push(`key LIKE ?${binds.length} ESCAPE '\\'`);
  }
  binds.push(lim);
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")} ` : "";
  const res = await db
    .prepare(`SELECT * FROM files ${where}ORDER BY updated_at DESC LIMIT ?${binds.length}`)
    .bind(...binds)
    .all();
  return res.results ?? [];
}

export async function getFileResponse(env, rawKey) {
  const r2 = requireR2(env);
  const key = cleanFileKey(rawKey, guardFor(env));
  const obj = await r2.get(key);
  if (!obj) throw new HqValidationError("not_found", `File "${key}" not found`, 404);
  const contentType = obj.httpMetadata?.contentType || "application/octet-stream";
  const filename = key.split("/").pop() || "download";
  return new Response(obj.body, {
    status: 200,
    headers: withSecurityHeaders({
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
    }),
  });
}

/**
 * Serves a safe non-scriptable binary asset (WebP/PNG/JPEG/AVIF/GIF/audio/video) for an artifact
 * from R2 key `artifacts/<slug>/<assetPath>` behind Cloudflare Access with inline disposition.
 * Rejects scriptable types (HTML, SVG, JS) with 415 so untrusted scripts cannot run on the HQ origin.
 */
export async function getArtifactAssetResponse(env, rawSlug, rawAssetPath) {
  const r2 = requireR2(env);
  const slug = cleanArtifactSlug(rawSlug);
  const assetPath = cleanFileKey(rawAssetPath, guardFor(env));
  const key = `artifacts/${slug}/${assetPath}`;
  const obj = await r2.get(key);
  if (!obj) throw new HqValidationError("not_found", `Artifact asset "${slug}/${assetPath}" not found`, 404);
  const contentType = (obj.httpMetadata?.contentType || "application/octet-stream").split(";")[0].trim();
  if (!SAFE_INLINE_ASSET_MIME_RE.test(contentType)) {
    throw new HqValidationError(
      "unsupported_media_type",
      `Artifact asset "${assetPath}" has non-inline Content-Type "${contentType}"; download via /files/${key} instead.`,
      415,
    );
  }
  const filename = assetPath.split("/").pop() || "asset";
  return new Response(obj.body, {
    status: 200,
    headers: withSecurityHeaders({
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${filename.replace(/"/g, "")}"`,
    }),
  });
}

async function archiveArtifactVersionToR2(env, slug, payload, tsIso) {
  if (!env?.HQ_R2) return [];
  const tsSafe = tsIso.replace(/[:.]/g, "-");
  const keys = [];
  if (typeof payload.html === "string") {
    const sha8 = (await sha256Hex(payload.html)).slice(0, 8);
    const k = `versions/artifacts/${slug}/${tsSafe}-${sha8}.html`;
    await env.HQ_R2.put(k, payload.html, { httpMetadata: { contentType: "text/html; charset=utf-8" } });
    keys.push(k);
  }
  if (payload.data !== undefined) {
    const serialized = JSON.stringify(payload.data);
    const sha8 = (await sha256Hex(serialized)).slice(0, 8);
    const k = `versions/artifacts/${slug}/${tsSafe}-${sha8}.json`;
    await env.HQ_R2.put(k, serialized, { httpMetadata: { contentType: "application/json; charset=utf-8" } });
    keys.push(k);
  }
  return keys;
}

export async function handleTicketRequest(request, env, { action, rawToken, now = () => new Date().toISOString() }) {
  if (!env?.DB) return jsonResponse({ error: "storage_unconfigured", message: "HQ D1 binding unavailable" }, 503);
  if (action === "upload" && request.method !== "PUT" && request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "PUT, POST" });
  }
  if (action === "download" && request.method !== "GET") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  }
  if (!rawToken || rawToken.length < 24) {
    return jsonResponse({ error: "invalid_ticket", message: "Ticket is invalid or expired" }, 401);
  }

  const db = env.DB;
  const nowIso = now();
  const tokenHash = await sha256Hex(rawToken);
  const ticket = await db
    .prepare("SELECT * FROM tickets WHERE token_hash = ?1 AND action = ?2")
    .bind(tokenHash, action)
    .first();

  if (!ticket || ticket.consumed_at || ticket.expires_at <= nowIso) {
    return jsonResponse({ error: "invalid_ticket", message: "Ticket is invalid, already used, or expired" }, 401);
  }

  // Strictly atomic single-use consumption in SQLite D1.
  const consume = await db
    .prepare("UPDATE tickets SET consumed_at = ?1 WHERE id = ?2 AND action = ?3 AND consumed_at IS NULL AND expires_at > ?1")
    .bind(nowIso, ticket.id, action)
    .run();
  if ((consume.meta?.changes ?? 0) !== 1) {
    return jsonResponse({ error: "invalid_ticket", message: "Ticket has already been used" }, 401);
  }

  const meta = safeJson(ticket.meta_json, {});
  const config = resolveHqConfig(env);
  const auditSvc = createHqService(db, { now, config, defaultPins: defaultPinnedShortcuts(env, config) });

  try {
    if (action === "download") {
      if (ticket.target_kind === "artifact") {
        const part = meta.part === "data" ? "data" : "html";
        if (part === "data") {
          const data = await getArtifactData(env, ticket.target_key);
          return jsonResponse(data, 200);
        }
        const html = await getArtifactHtml(env, ticket.target_key);
        return new Response(html, {
          status: 200,
          headers: withSecurityHeaders({ "Content-Type": "text/html; charset=utf-8" }),
        });
      }
      return await getFileResponse(env, ticket.target_key);
    }

    // action === "upload"
    const declaredLen = Number(request.headers.get("content-length") ?? 0);
    if (declaredLen > ticket.max_bytes) {
      return jsonResponse({ error: "too_large", message: `Payload exceeds ticket limit (${ticket.max_bytes} bytes)` }, 413);
    }

    if (ticket.target_kind === "artifact") {
      const rawText = await request.text();
      const byteLen = new TextEncoder().encode(rawText).byteLength;
      if (byteLen > ticket.max_bytes) {
        return jsonResponse({ error: "too_large", message: `Payload exceeds ticket limit (${ticket.max_bytes} bytes)` }, 413);
      }
      const reqCt = (request.headers.get("content-type") ?? "").toLowerCase();
      let payload;
      if (reqCt.startsWith("text/html") || rawText.trimStart().toLowerCase().startsWith("<!doctype html>")) {
        payload = { ...meta, html: rawText };
      } else {
        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return jsonResponse({ error: "invalid_json", message: "Expected raw text/html or valid JSON artifact envelope" }, 400);
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return jsonResponse({ error: "invalid_json", message: "JSON body must be an object" }, 400);
        }
        payload = { ...meta, ...parsed };
      }

      const result = await publishArtifact(env, ticket.target_key, payload, {
        actor: ticket.actor,
        via: "ticket",
        now,
        auditSvc,
      });
      const version_keys = await archiveArtifactVersionToR2(env, ticket.target_key, payload, nowIso);
      return jsonResponse({ ok: true, ...result, version_keys }, 200);
    }

    // target_kind === "file" (R2 object upload)
    const r2 = requireR2(env);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0) {
      return jsonResponse({ error: "invalid_input", message: "Empty upload body" }, 400);
    }
    if (bytes.byteLength > ticket.max_bytes) {
      return jsonResponse({ error: "too_large", message: `Payload exceeds ticket limit (${ticket.max_bytes} bytes)` }, 413);
    }
    const contentType = ticket.content_type || request.headers.get("content-type") || "application/octet-stream";
    if (TEXT_MIME_RE.test(contentType)) {
      assertSafePayload(new TextDecoder().decode(bytes), "$.file_body", guardFor(env));
    }

    const sha256 = await sha256BytesHex(bytes);
    await r2.put(ticket.target_key, bytes, {
      httpMetadata: { contentType },
      customMetadata: { uploaded_by: ticket.actor, sha256 },
    });

    const existing = await db.prepare("SELECT * FROM files WHERE key = ?1").bind(ticket.target_key).first();
    const project_slug = meta.project_slug || existing?.project_slug || null;
    const description = meta.description || existing?.description || "";
    const fileRow = {
      key: ticket.target_key,
      project_slug,
      content_type: contentType,
      size_bytes: bytes.byteLength,
      sha256,
      description,
      uploaded_by: ticket.actor,
      created_at: existing?.created_at ?? nowIso,
      updated_at: nowIso,
    };

    await db
      .prepare(
        `INSERT INTO files (key, project_slug, content_type, size_bytes, sha256, description, uploaded_by, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(key) DO UPDATE SET
           project_slug=excluded.project_slug, content_type=excluded.content_type,
           size_bytes=excluded.size_bytes, sha256=excluded.sha256, description=excluded.description,
           uploaded_by=excluded.uploaded_by, updated_at=excluded.updated_at`,
      )
      .bind(
        fileRow.key,
        fileRow.project_slug,
        fileRow.content_type,
        fileRow.size_bytes,
        fileRow.sha256,
        fileRow.description,
        fileRow.uploaded_by,
        fileRow.created_at,
        fileRow.updated_at,
      )
      .run();

    const audit_id = await auditSvc.recordAudit({
      actor: ticket.actor,
      via: "ticket",
      action: existing ? "update" : "create",
      entity_type: "file",
      entity_id: ticket.target_key,
      before: existing ?? null,
      after: fileRow,
      reason: `Uploaded file via ticket ${ticket.id}`,
    });

    return jsonResponse({ ok: true, file: fileRow, url: `/files/${ticket.target_key}`, audit_id }, 200);
  } catch (err) {
    if (err instanceof HqValidationError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: "internal_error", message: "Ticket execution failed" }, 500);
  }
}
