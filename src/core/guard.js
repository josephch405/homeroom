// Write-time safety guards for HQ:
// 1. NEVER allow raw secrets (API keys, tokens, PEM keys, JWTs, high-entropy credential values) to be stored.
// 2. NEVER allow references to the deployment's private folders into HQ. Which folders count is
//    per-deployment config (FORBIDDEN_PATH_PREFIXES / FORBIDDEN_KEY_TERMS, see src/config.js);
//    with none configured only the secret guard applies.
// 3. Validate slugs, actors, and bounded string lengths.

export class HqValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "HqValidationError";
    this.code = code;
    this.status = status;
  }
}

// Known secret prefixes & formats (deliberately conservative to avoid storing raw secrets).
const SECRET_PATTERNS = [
  { name: "private_key", re: /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY-----/ },
  { name: "openai_or_anthropic_key", re: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: "github_token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: "github_pat", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: "aws_access_key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "slack_token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "google_api_key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "stripe_key", re: /\b(?:rk|sk)_(?:live|test)_[0-9a-zA-Z]{20,}\b/ },
  { name: "bearer_token", re: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}\b/i },
  { name: "jwt_token", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: "hq_api_token", re: /\bhq_[A-Za-z0-9_-]{24,}\b/ },
  {
    name: "inline_secret_assignment",
    re: /(?:^|[\s,{])(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|owner[_-]?password|ingest[_-]?token|password|passwd|secret[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9._/+=-]{16,}["']?/i,
  },
];

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds the private-folder policy for a deployment.
 * - `forbiddenPathPrefixes`: folder names (e.g. "journal") whose path references ("journal/...") are rejected.
 * - `forbiddenKeyTerms`: extra terms rejected as object keys, memory path segments, scopes and file key segments.
 *   Folder names are always treated as key terms too.
 */
export function buildGuardPolicy({ forbiddenPathPrefixes = [], forbiddenKeyTerms = [] } = {}) {
  const prefixes = [...new Set(forbiddenPathPrefixes.map((p) => String(p).toLowerCase()).filter(Boolean))];
  const terms = [...new Set([...prefixes, ...forbiddenKeyTerms.map((t) => String(t).toLowerCase())].filter(Boolean))];
  const alt = (items) => items.map(escapeRe).join("|");
  return Object.freeze({
    prefixes: Object.freeze(prefixes),
    terms: Object.freeze(terms),
    keyRe: terms.length ? new RegExp(`(?:^|[_-])(?:${alt(terms)})(?:$|[_-])`, "i") : null,
    valueRe: prefixes.length ? new RegExp(`(?:^|[\\s"'(\\\\/])(${alt(prefixes)})[\\\\/]`, "i") : null,
    segmentRe: terms.length ? new RegExp(`(?:^|/)(?:${alt(terms)})(?:$|/)`, "i") : null,
  });
}

/** Policy with no private folders configured: only the raw-secret guard applies. */
export const OPEN_GUARD_POLICY = buildGuardPolicy();

/** Builds the guard policy from a resolved HQ config (src/config.js). */
export function guardPolicyFromConfig(config) {
  if (!config?.forbiddenPathPrefixes?.length && !config?.forbiddenKeyTerms?.length) return OPEN_GUARD_POLICY;
  return buildGuardPolicy(config);
}

const SECRET_ENV_VAR_KEY_RE = /(?:secret|token|password|passwd|private_key|api_key|apikey|credential|auth_key)/i;

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MEMORY_PATH_SEGMENT_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const SHA_RE = /^[0-9a-f]{7,40}$/i;

/**
 * Recursively scans any incoming write payload for raw secrets or private-folder references.
 * Throws HqValidationError(422) without echoing the offending value.
 */
export function assertSafePayload(value, path = "$", policy = OPEN_GUARD_POLICY) {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    const hit = policy.valueRe ? policy.valueRe.exec(value) : null;
    if (hit) {
      throw new HqValidationError(
        "forbidden_private_data",
        `Rejected ${hit[1].toLowerCase()}/ path reference at ${path}. That folder is configured to stay out of HQ.`,
        422,
      );
    }
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(value)) {
        throw new HqValidationError(
          "secret_detected",
          `Rejected raw secret (${pat.name}) at ${path}. Store only credential references, never values.`,
          422,
        );
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertSafePayload(value[i], `${path}[${i}]`, policy);
    }
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (policy.keyRe && policy.keyRe.test(k)) {
        throw new HqValidationError(
          "forbidden_private_data",
          `Rejected forbidden private key "${k}" at ${path}.`,
          422,
        );
      }
      assertSafePayload(v, `${path}.${k}`, policy);
    }
  }
}

/** Additional guard for env_manifests.env_vars: rejects secret-looking env var keys. */
export function assertNonSecretEnvVars(envVars) {
  if (!envVars || typeof envVars !== "object" || Array.isArray(envVars)) {
    throw new HqValidationError("invalid_input", "env_vars must be a key-value object", 400);
  }
  for (const [k, v] of Object.entries(envVars)) {
    if (SECRET_ENV_VAR_KEY_RE.test(k)) {
      throw new HqValidationError(
        "secret_detected",
        `Env var "${k}" looks like a secret. Put it in credential_refs as a reference instead.`,
        422,
      );
    }
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") {
      throw new HqValidationError("invalid_input", `env_vars.${k} must be a scalar string/number/boolean`, 400);
    }
  }
}

/** Additional guard for credential_refs.ref_pointer: ensures pointer looks like a reference, not a raw secret. */
export function assertCredRefPointer(refPointer, policy = OPEN_GUARD_POLICY) {
  const s = cleanString(refPointer, 240, "ref_pointer", true);
  assertSafePayload(s, "$.ref_pointer", policy);
  // Reject bare long high-entropy opaque strings with no provider/path structure (e.g. a pasted raw API key).
  if (/^[A-Za-z0-9+/=_-]{36,}$/.test(s) && !/[:/\\.]/.test(s)) {
    throw new HqValidationError(
      "secret_detected",
      "ref_pointer looks like an opaque raw secret instead of a provider pointer (e.g. cf:worker:VAR or gh:repo:SECRET).",
      422,
    );
  }
  return s;
}

export function cleanString(val, maxLen, fieldName, required = false) {
  if (val === undefined || val === null) {
    if (required) throw new HqValidationError("invalid_input", `${fieldName} is required`, 400);
    return "";
  }
  const s = String(val).trim();
  if (required && !s) throw new HqValidationError("invalid_input", `${fieldName} cannot be empty`, 400);
  if (s.length > maxLen) {
    throw new HqValidationError("invalid_input", `${fieldName} exceeds max length (${maxLen})`, 400);
  }
  return s;
}

export function cleanSlug(val, fieldName = "slug", required = true) {
  const s = cleanString(val, 64, fieldName, required).toLowerCase();
  if (!s) return "";
  if (!SLUG_RE.test(s)) {
    throw new HqValidationError(
      "invalid_input",
      `${fieldName} must be lowercase alphanumeric with '-' or '_' (1-64 chars)`,
      400,
    );
  }
  return s;
}

export function cleanMemoryPath(val, fieldName = "path", required = false, policy = OPEN_GUARD_POLICY) {
  const raw = cleanString(val, 180, fieldName, required).toLowerCase().replace(/^\/+|\/+$/g, "");
  if (!raw) {
    if (required) throw new HqValidationError("invalid_input", `${fieldName} is required`, 400);
    return "";
  }
  const segments = raw.split("/");
  if (segments.length < 1 || segments.length > 6) {
    throw new HqValidationError("invalid_input", `${fieldName} must have 1-6 slash-separated segments`, 400);
  }
  for (const seg of segments) {
    if (!MEMORY_PATH_SEGMENT_RE.test(seg)) {
      throw new HqValidationError(
        "invalid_input",
        `${fieldName} segment "${seg}" must be lowercase alphanumeric with '-' or '_' (1-48 chars)`,
        400,
      );
    }
    if (policy.keyRe && policy.keyRe.test(seg)) {
      throw new HqValidationError(
        "forbidden_private_data",
        `Rejected forbidden private path segment "${seg}" at $.${fieldName}.`,
        422,
      );
    }
  }
  return segments.join("/");
}

const SCOPED_VALUE_RE = /^(project|client|channel):([a-z0-9][a-z0-9_-]{0,63})$/;

export function cleanMemoryScope(val, fallback = "global", fieldName = "scope", policy = OPEN_GUARD_POLICY) {
  if (val === undefined || val === null || String(val).trim() === "") {
    return fallback;
  }
  const s = cleanString(val, 80, fieldName, true).toLowerCase();
  if (s === "global" || s === "channel" || s === "client") return s;
  const m = SCOPED_VALUE_RE.exec(s);
  if (!m) {
    throw new HqValidationError(
      "invalid_input",
      `${fieldName} must be "global", "project:<slug>", "client:<name>", or "channel:<name>"`,
      400,
    );
  }
  if (policy.keyRe && policy.keyRe.test(m[2])) {
    throw new HqValidationError("forbidden_private_data", `Rejected forbidden private scope "${s}".`, 422);
  }
  return `${m[1]}:${m[2]}`;
}

export function cleanSha(val) {
  const s = cleanString(val, 40, "revision_sha", false);
  if (!s) return "";
  if (!SHA_RE.test(s)) {
    throw new HqValidationError("invalid_input", "revision_sha must be a 7-40 character hex git SHA", 400);
  }
  return s.toLowerCase();
}

export function cleanEnum(val, allowed, fieldName, fallback) {
  if (val === undefined || val === null || val === "") {
    if (fallback !== undefined) return fallback;
    throw new HqValidationError("invalid_input", `${fieldName} is required`, 400);
  }
  const s = String(val).trim().toLowerCase();
  if (!allowed.includes(s)) {
    throw new HqValidationError("invalid_input", `${fieldName} must be one of: ${allowed.join(", ")}`, 400);
  }
  return s;
}

export function cleanActor(actor) {
  const s = cleanString(actor || "unknown", 80, "actor", true);
  return s.replace(/[\r\n\t]+/g, " ");
}
