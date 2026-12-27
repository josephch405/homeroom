// General guarded Artifact Store backed by HQ_KV.
//
// Design:
// - Agents with dedicated `artifacts:publish` scope publish self-contained static HTML
//   and/or structured JSON sidecars via PUT /api/v1/artifacts/:slug.
// - An enabled portal can own a "native" slug (see src/portals/registry.js): its artifact then maps
//   onto the portal's own KV keys, URLs and validators instead of the generic artifact:<slug>:* keys.
// - Every write runs through guard.js (blocks raw secrets and private-folder paths), validates
//   HTML/JSON structure and size bounds, updates `artifact:_index`, and logs metadata
//   (never raw HTML blobs) into D1 audit_log when available.

import { resolveHqConfig } from "./config.js";
import {
  assertSafePayload,
  cleanActor,
  cleanSlug,
  cleanString,
  guardPolicyFromConfig,
  HqValidationError,
} from "./core/guard.js";
import { portalArtifact, portalArtifacts } from "./portals/registry.js";
import { sha256Hex } from "./security.js";

export const MAX_ARTIFACT_HTML_BYTES = 1024 * 1024; // 1 MiB
export const MAX_ARTIFACT_DATA_BYTES = 256 * 1024; // 256 KiB
export const MAX_ARTIFACT_REQUEST_BYTES = 1300 * 1024; // ~1.27 MiB JSON envelope

const ARTIFACT_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const RESERVED_SLUGS = new Set(["index"]);
const INDEX_KEY = "artifact:_index";
const utf8 = new TextEncoder();

function byteLength(str) {
  return utf8.encode(str).byteLength;
}

export function cleanArtifactSlug(rawSlug) {
  const slug = cleanString(rawSlug, 48, "slug", true).toLowerCase();
  if (!ARTIFACT_SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
    throw new HqValidationError(
      "invalid_input",
      "Artifact slug must be 1-48 lowercase alphanumeric chars or '-' (starting with a letter or digit)",
      400,
    );
  }
  return slug;
}

export function artifactHtmlKey(slug, native = null) {
  return native?.htmlKey || `artifact:${slug}:html`;
}

export function artifactDataKey(slug, native = null) {
  return native?.dataKey || `artifact:${slug}:data`;
}

export function artifactMetaKey(slug) {
  return `artifact:${slug}:meta`;
}

export function artifactPublicUrls(slug, native = null) {
  if (native?.urls) return { html_url: native.urls.html_url, data_url: native.urls.data_url };
  return { html_url: `/artifacts/${slug}`, data_url: `/artifacts/${slug}/data.json` };
}

function defaultTitle(slug) {
  return slug
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function requireKv(env) {
  if (!env?.HQ_KV) {
    throw new HqValidationError("storage_unconfigured", "Artifact storage (HQ_KV) is not configured", 503);
  }
  return env.HQ_KV;
}

function validateHtml(html, native = null) {
  if (typeof html !== "string" || !html.trim()) {
    throw new HqValidationError("invalid_input", "html must be a non-empty string", 400);
  }
  const bytes = byteLength(html);
  if (bytes > MAX_ARTIFACT_HTML_BYTES) {
    throw new HqValidationError("too_large", `Artifact html exceeds ${MAX_ARTIFACT_HTML_BYTES} byte limit`, 413);
  }
  const head = html.trimStart().slice(0, 512).toLowerCase();
  if (!head.startsWith("<!doctype html>")) {
    throw new HqValidationError("invalid_input", "Artifact html must start with <!DOCTYPE html>", 400);
  }
  if (!html.slice(0, 1024).toLowerCase().includes('<meta charset="utf-8">')) {
    throw new HqValidationError("invalid_input", 'Artifact html must declare <meta charset="utf-8">', 400);
  }
  native?.validateHtml?.(html);
  return bytes;
}

export function extractArtifactGlance(data) {
  const g = data?.glance;
  if (!g || typeof g !== "object" || Array.isArray(g)) return null;
  const rawVal = g.value;
  const value =
    typeof rawVal === "string" || (typeof rawVal === "number" && Number.isFinite(rawVal))
      ? String(rawVal).trim().slice(0, 32)
      : "";
  if (!value) return null;
  const label = typeof g.label === "string" ? g.label.trim().slice(0, 32) : "";
  const delta = typeof g.delta === "string" ? g.delta.trim().slice(0, 48) : "";
  const rawTone = typeof g.tone === "string" ? g.tone.trim().toLowerCase() : "neutral";
  const tone = ["good", "warn", "bad", "neutral"].includes(rawTone) ? rawTone : "neutral";
  const sensitive = typeof g.sensitive === "boolean" ? g.sensitive : /\$/.test(value) || /\$/.test(delta);
  return { value, label, delta, tone, sensitive };
}

function validateData(data, native = null) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HqValidationError("invalid_input", "data must be a JSON object", 400);
  }
  const normalized = native?.normalizeData ? native.normalizeData(data) ?? data : data;
  const serialized = JSON.stringify(normalized);
  const bytes = byteLength(serialized);
  if (bytes > MAX_ARTIFACT_DATA_BYTES) {
    throw new HqValidationError("too_large", `Artifact data exceeds ${MAX_ARTIFACT_DATA_BYTES} byte limit`, 413);
  }
  return { serialized, bytes };
}

function parseJsonObject(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readIndexMap(kv) {
  const parsed = parseJsonObject(await kv.get(INDEX_KEY));
  return parsed ?? {};
}

export async function listArtifacts(env) {
  const kv = requireKv(env);
  const indexMap = await readIndexMap(kv);
  const items = Object.values(indexMap).filter((item) => item && typeof item === "object" && typeof item.slug === "string");

  // Portal snapshots written straight to KV (or updated directly in KV) stay in sync with the artifact list.
  for (const native of portalArtifacts(env)) {
    if (indexMap[native.slug]) {
      if (typeof native.reconcileMeta === "function") {
        const idx = items.findIndex((item) => item.slug === native.slug);
        if (idx >= 0) {
          const reconciled = await native.reconcileMeta(items[idx], kv);
          if (reconciled) items[idx] = reconciled;
        }
      }
      continue;
    }
    if (typeof native.legacyMeta !== "function") continue;
    const legacy = await native.legacyMeta(kv);
    if (legacy) items.push(legacy);
  }

  items.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")) || a.slug.localeCompare(b.slug));
  return items;
}

export async function getArtifactMeta(env, rawSlug) {
  const slug = cleanArtifactSlug(rawSlug);
  const kv = requireKv(env);
  const meta = parseJsonObject(await kv.get(artifactMetaKey(slug)));
  const native = portalArtifact(env, slug);
  if (meta) {
    if (typeof native?.reconcileMeta === "function") {
      const reconciled = await native.reconcileMeta(meta, kv);
      if (reconciled) return reconciled;
    }
    return meta;
  }
  if (typeof native?.legacyMeta === "function") {
    const legacy = await native.legacyMeta(kv);
    if (legacy) return legacy;
  }
  throw new HqValidationError("not_found", `Artifact "${slug}" not found`, 404);
}

export async function getArtifactHtml(env, rawSlug) {
  const slug = cleanArtifactSlug(rawSlug);
  const kv = requireKv(env);
  const html = await kv.get(artifactHtmlKey(slug, portalArtifact(env, slug)));
  if (!html) {
    throw new HqValidationError("not_found", `No HTML published for artifact "${slug}"`, 404);
  }
  return html;
}

export async function getArtifactData(env, rawSlug, { includeHistory = true } = {}) {
  const slug = cleanArtifactSlug(rawSlug);
  const kv = requireKv(env);
  const native = portalArtifact(env, slug);
  const raw = await kv.get(artifactDataKey(slug, native));
  if (!raw) {
    const missing = native?.missingData;
    throw new HqValidationError(
      missing?.code ?? "not_found",
      missing?.message ?? `No JSON data published for artifact "${slug}"`,
      missing?.status ?? 404,
    );
  }
  const parsed = parseJsonObject(raw);
  if (!parsed) {
    throw new HqValidationError(
      "invalid_snapshot",
      native?.invalidDataMessage ?? `Stored JSON data for artifact "${slug}" is invalid`,
      500,
    );
  }
  if (includeHistory) return parsed;
  const { history, ...rest } = parsed;
  return {
    ...rest,
    history_count: Array.isArray(history) ? history.length : 0,
  };
}

export async function publishArtifact(env, rawSlug, input, { actor, via = "rest", now = () => new Date().toISOString(), auditSvc = null } = {}) {
  const slug = cleanArtifactSlug(rawSlug);
  const kv = requireKv(env);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HqValidationError("invalid_input", "Artifact payload must be a JSON object", 400);
  }
  if (input.html === undefined && input.data === undefined) {
    throw new HqValidationError("invalid_input", "At least one of html or data is required", 400);
  }
  const native = portalArtifact(env, slug);
  if (native?.htmlLockedMessage && input.html !== undefined) {
    throw new HqValidationError("invalid_input", native.htmlLockedMessage, 400);
  }

  // Enforce HQ safety invariants across metadata, HTML, and JSON sidecar (no raw secrets, no private folders).
  assertSafePayload(
    {
      title: input.title,
      description: input.description,
      project_slug: input.project_slug,
      reason: input.reason,
      html: input.html,
      data: input.data,
    },
    "$",
    guardPolicyFromConfig(resolveHqConfig(env)),
  );

  const existing = parseJsonObject(await kv.get(artifactMetaKey(slug)));
  const title = cleanString(
    input.title ?? existing?.title ?? native?.title ?? defaultTitle(slug),
    120,
    "title",
    true,
  );
  const description = cleanString(
    input.description ?? existing?.description ?? native?.description ?? "",
    400,
    "description",
    false,
  );
  const project_slug =
    input.project_slug !== undefined
      ? cleanSlug(input.project_slug, "project_slug", false) || null
      : existing?.project_slug ?? native?.projectSlug ?? null;
  const reason = cleanString(input.reason ?? "", 300, "reason", false);
  const cleanBy = cleanActor(actor);
  if (auditSvc && typeof auditSvc.assertNotClaimedByOther === "function") {
    await auditSvc.assertNotClaimedByOther(
      "artifact",
      slug,
      { actor: cleanBy, via, isHuman: via === "ui" },
      { force: Boolean(input.force) },
    );
  }
  const ts = now();

  let htmlBytes = existing?.html_bytes ?? 0;
  let htmlSha = existing?.html_sha256 ?? null;
  let hasHtml = native?.htmlLockedMessage ? true : Boolean(existing?.has_html);
  if (input.html !== undefined) {
    htmlBytes = validateHtml(input.html, native);
    htmlSha = await sha256Hex(input.html);
    hasHtml = true;
  }

  let dataBytes = existing?.data_bytes ?? 0;
  let dataSha = existing?.data_sha256 ?? null;
  let hasData = Boolean(existing?.has_data);
  let serializedData = null;
  let glance = existing?.glance ?? null;
  if (input.data !== undefined) {
    const validated = validateData(input.data, native);
    serializedData = validated.serialized;
    dataBytes = validated.bytes;
    dataSha = await sha256Hex(serializedData);
    hasData = true;
    glance = extractArtifactGlance(input.data);
  }

  const nextMeta = {
    slug,
    title,
    project_slug,
    description,
    has_html: hasHtml,
    has_data: hasData,
    html_bytes: htmlBytes,
    data_bytes: dataBytes,
    html_sha256: htmlSha,
    data_sha256: dataSha,
    ...(glance ? { glance } : {}),
    ...artifactPublicUrls(slug, native),
    updated_by: cleanBy,
    created_at: existing?.created_at ?? ts,
    updated_at: ts,
  };

  // Write payload keys first, then metadata + index so index never points to missing content.
  const writes = [];
  if (input.html !== undefined) writes.push(kv.put(artifactHtmlKey(slug, native), input.html));
  if (serializedData !== null) writes.push(kv.put(artifactDataKey(slug, native), serializedData));
  await Promise.all(writes);

  const indexMap = await readIndexMap(kv);
  indexMap[slug] = nextMeta;
  await Promise.all([kv.put(artifactMetaKey(slug), JSON.stringify(nextMeta)), kv.put(INDEX_KEY, JSON.stringify(indexMap))]);

  let auditId = null;
  if (auditSvc && typeof auditSvc.recordAudit === "function") {
    auditId = await auditSvc.recordAudit({
      actor: cleanBy,
      via,
      action: existing ? "update" : "create",
      entity_type: "artifact",
      entity_id: slug,
      before: existing ?? null,
      after: nextMeta,
      reason: reason || `Published artifact ${slug}`,
    });
  }

  return { artifact: nextMeta, audit_id: auditId };
}
