// Pure loops.v1 validation, duration parsing, health evaluation, and YAML export.
// Mirrors the loops.v1 format (spec/loop.proto v0.1 + tools/check.py) plus HQ's guardrails.

import { assertSafePayload, cleanSlug, cleanString, HqValidationError, OPEN_GUARD_POLICY } from "./guard.js";

export const LOOP_STATUSES = Object.freeze(["ACTIVE", "PAUSED", "RETIRED"]);
export const LOOP_RUNNER_KINDS = Object.freeze([
  "AGENT_ROUTINE",
  "GITHUB_ACTION",
  "CLOUDFLARE_CRON",
  "GCP_SCHEDULER",
  "LOCAL",
  "HQ_CRON",
]);
export const LOOP_EFFECT_LEVELS = Object.freeze([
  "READ_ONLY",
  "WRITES_OWN_DATA",
  "PUBLISHES",
  "MESSAGES_PEOPLE",
  "MOVES_MONEY",
]);
export const LOOP_NOTIFY_WHEN = Object.freeze(["NEVER", "ON_FAILURE", "ON_CHANGE", "EVERY_RUN"]);
export const LOOP_PROBE_KINDS = Object.freeze([
  "heartbeat",
  "routine_last_run",
  "gh_workflow_runs",
  "git_path_mtime",
  "artifact_updated",
  "url_json_field",
]);
export const LOOP_RUN_RESULTS = Object.freeze(["OK", "NOOP", "FAILED", "SKIPPED"]);

const LOOP_ID_RE = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const DURATION_RE = /^(\d+)([mhd])$/;

export function cleanUpperEnum(val, allowed, fieldName, fallback) {
  if (val === undefined || val === null || String(val).trim() === "") {
    if (fallback !== undefined) return fallback;
    throw new HqValidationError("invalid_input", `${fieldName} is required`, 400);
  }
  const s = String(val).trim().toUpperCase();
  if (!allowed.includes(s)) {
    throw new HqValidationError("invalid_input", `${fieldName} must be one of: ${allowed.join(", ")}`, 400);
  }
  return s;
}

export function cleanLowerEnum(val, allowed, fieldName, fallback) {
  if (val === undefined || val === null || String(val).trim() === "") {
    if (fallback !== undefined) return fallback;
    throw new HqValidationError("invalid_input", `${fieldName} is required`, 400);
  }
  const s = String(val).trim().toLowerCase();
  if (!allowed.includes(s)) {
    throw new HqValidationError("invalid_input", `${fieldName} must be one of: ${allowed.join(", ")}`, 400);
  }
  return s;
}

export function parseLoopDuration(raw, fieldName = "stale_after") {
  const s = cleanString(raw, 16, fieldName, true).toLowerCase();
  const m = DURATION_RE.exec(s);
  if (!m) {
    throw new HqValidationError("invalid_input", `${fieldName} must look like 30m, 26h, or 8d`, 400);
  }
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) {
    throw new HqValidationError("invalid_input", `${fieldName} must be a positive duration`, 400);
  }
  const mult = m[2] === "m" ? 60 : m[2] === "h" ? 3600 : 86400;
  return { text: `${n}${m[2]}`, seconds: n * mult };
}

export function formatSecondsAsDuration(sec) {
  const n = Math.max(60, Math.round(Number(sec) || 0));
  if (n % 86400 === 0) return `${n / 86400}d`;
  if (n % 3600 === 0) return `${n / 3600}h`;
  return `${Math.max(1, Math.round(n / 60))}m`;
}

function cleanIoList(raw, fieldName) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new HqValidationError("invalid_input", `${fieldName} must be an array`, 400);
  }
  if (raw.length > 32) {
    throw new HqValidationError("invalid_input", `${fieldName} exceeds max 32 entries`, 400);
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new HqValidationError("invalid_input", `${fieldName}[${idx}] must be an object`, 400);
    }
    const kind = cleanString(item.kind, 40, `${fieldName}[${idx}].kind`, true).toLowerCase();
    const ref = cleanString(item.ref, 300, `${fieldName}[${idx}].ref`, true);
    const note = cleanString(item.note ?? "", 200, `${fieldName}[${idx}].note`, false);
    return note ? { kind, ref, note } : { kind, ref };
  });
}

function cleanOptionalDate(raw, fieldName) {
  const s = cleanString(raw ?? "", 40, fieldName, false);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) {
    throw new HqValidationError("invalid_input", `${fieldName} must start with YYYY-MM-DD`, 400);
  }
  return s;
}

function assertWordsOnlySecretsNote(raw, guardPolicy = OPEN_GUARD_POLICY) {
  const s = cleanString(raw ?? "", 300, "runner.secrets", false);
  if (!s) return "";
  assertSafePayload(s, "$.runner.secrets", guardPolicy);
  if (/^[A-Za-z0-9+/=_-]{36,}$/.test(s) && !/\s/.test(s)) {
    throw new HqValidationError(
      "secret_detected",
      "runner.secrets must describe where secrets live in words, never an opaque raw secret.",
      422,
    );
  }
  return s;
}

function parseJsonSafe(raw, fallback) {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Normalizes and validates either nested loops.v1 shape or flat convenience fields,
 * merging with `existingRow` when updating an existing loop.
 */
export function normalizeLoopWrite(
  input,
  existingRow = null,
  nowIso = new Date().toISOString(),
  guardPolicy = OPEN_GUARD_POLICY,
) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HqValidationError("invalid_input", "Loop payload must be an object", 400);
  }
  assertSafePayload(input, "$", guardPolicy);

  const existingSchedule = existingRow ? parseJsonSafe(existingRow.schedule_json, {}) : null;
  const existingNotify = existingRow ? parseJsonSafe(existingRow.notify_json, {}) : null;
  const existingProbe = existingRow ? parseJsonSafe(existingRow.probe_json, {}) : null;
  const existingInputs = existingRow ? parseJsonSafe(existingRow.inputs_json, []) : [];
  const existingOutputs = existingRow ? parseJsonSafe(existingRow.outputs_json, []) : [];

  const id = cleanString(input.id ?? existingRow?.id, 100, "id", true).toLowerCase();
  if (!LOOP_ID_RE.test(id)) {
    throw new HqValidationError("invalid_input", `id "${id}" must be "<project>.<name>" (lowercase alphanumeric and '-')`, 400);
  }
  const idPrefix = id.split(".")[0];
  const project = cleanSlug(input.project ?? input.project_slug ?? existingRow?.project ?? idPrefix, "project", true);
  if (project !== idPrefix) {
    throw new HqValidationError("invalid_input", `id "${id}" must start with "${project}."`, 400);
  }

  const name = cleanString(input.name ?? existingRow?.name, 120, "name", true);
  const purpose = cleanString(input.purpose ?? existingRow?.purpose, 400, "purpose", true);
  const status = cleanUpperEnum(input.status ?? existingRow?.status ?? "ACTIVE", LOOP_STATUSES, "status");

  // Schedule: supports nested `schedule` OR flat `schedule_cron` / `schedule_once_at` / `schedule_on_event` / `schedule_tz` / `schedule_slack`.
  const hasSchedulePatch =
    input.schedule !== undefined ||
    input.schedule_cron !== undefined ||
    input.schedule_once_at !== undefined ||
    input.schedule_on_event !== undefined ||
    input.schedule_tz !== undefined ||
    input.schedule_slack !== undefined;
  let scheduleObj;
  if (hasSchedulePatch) {
    const rawSched = input.schedule && typeof input.schedule === "object" && !Array.isArray(input.schedule)
      ? input.schedule
      : {};
    const cron = cleanString(rawSched.cron ?? input.schedule_cron ?? "", 80, "schedule.cron", false);
    const onceAt = cleanString(rawSched.once_at ?? input.schedule_once_at ?? "", 60, "schedule.once_at", false);
    const onEvent = cleanString(rawSched.on_event ?? input.schedule_on_event ?? "", 160, "schedule.on_event", false);
    const whenCount = [cron, onceAt, onEvent].filter(Boolean).length;
    if (whenCount !== 1) {
      throw new HqValidationError("invalid_input", "schedule needs exactly one of cron, once_at, or on_event", 400);
    }
    if (cron && cron.split(/\s+/).length !== 5) {
      throw new HqValidationError("invalid_input", "schedule.cron must have 5 whitespace-separated fields", 400);
    }
    const extra = rawSched.extra_crons ?? [];
    if (!Array.isArray(extra) || extra.length > 8 || (extra.length && !cron) ||
        extra.some(c => typeof c !== "string" || c.length > 80 || c.trim().split(/\s+/).length !== 5)) {
      throw new HqValidationError("invalid_input", "extra_crons requires cron and up to eight additional 5-field schedules", 400);
    }
    const tz = cleanString(rawSched.tz ?? input.schedule_tz ?? existingSchedule?.tz ?? "UTC", 64, "schedule.tz", false) || "UTC";
    const slackRaw = rawSched.slack ?? input.schedule_slack;
    let slack = "";
    if (slackRaw !== undefined && slackRaw !== null && String(slackRaw).trim() !== "") {
      slack = parseLoopDuration(slackRaw, "schedule.slack").text;
    }
    scheduleObj = {
      ...(cron ? { cron } : {}),
      ...(extra.length ? { extra_crons: extra.map(c => c.trim()) } : {}),
      ...(onceAt ? { once_at: onceAt } : {}),
      ...(onEvent ? { on_event: onEvent } : {}),
      tz,
      ...(slack ? { slack } : {}),
    };
  } else if (existingSchedule) {
    scheduleObj = existingSchedule;
  } else {
    throw new HqValidationError("invalid_input", "schedule is required (cron, once_at, or on_event)", 400);
  }

  // Runner
  const rawRunner = input.runner && typeof input.runner === "object" && !Array.isArray(input.runner) ? input.runner : {};
  const runner_kind = cleanUpperEnum(
    rawRunner.kind ?? input.runner_kind ?? existingRow?.runner_kind,
    LOOP_RUNNER_KINDS,
    "runner.kind",
  );
  const runner_ref = cleanString(rawRunner.ref ?? input.runner_ref ?? existingRow?.runner_ref, 300, "runner.ref", true);
  const secrets_note = assertWordsOnlySecretsNote(
    rawRunner.secrets ?? input.secrets_note ?? input.runner_secrets ?? existingRow?.secrets_note ?? "",
  );

  // Inputs / Outputs
  const inputs = input.inputs !== undefined ? cleanIoList(input.inputs, "inputs") : existingInputs;
  const outputs = input.outputs !== undefined ? cleanIoList(input.outputs, "outputs") : existingOutputs;

  // Effects + check.py guardrail invariant
  const rawEffects = input.effects && typeof input.effects === "object" && !Array.isArray(input.effects) ? input.effects : {};
  const effects_level = cleanUpperEnum(
    rawEffects.level ?? input.effects_level ?? existingRow?.effects_level,
    LOOP_EFFECT_LEVELS,
    "effects.level",
  );
  const guardrails = cleanString(
    rawEffects.guardrails ?? input.guardrails ?? existingRow?.guardrails ?? "",
    500,
    "effects.guardrails",
    false,
  );
  if (LOOP_EFFECT_LEVELS.indexOf(effects_level) >= 2 && !guardrails) {
    throw new HqValidationError(
      "invalid_input",
      "a loop with effects.level PUBLISHES, MESSAGES_PEOPLE, or MOVES_MONEY requires non-empty guardrails",
      400,
    );
  }

  // Notify
  const rawNotify = input.notify && typeof input.notify === "object" && !Array.isArray(input.notify) ? input.notify : null;
  let notifyObj = existingNotify || {};
  if (rawNotify || input.notify_when !== undefined || input.notify_where !== undefined) {
    const whenVal = rawNotify?.when ?? input.notify_when ?? notifyObj.when ?? "ON_FAILURE";
    const when = cleanUpperEnum(whenVal, LOOP_NOTIFY_WHEN, "notify.when");
    const where = cleanString(rawNotify?.where ?? input.notify_where ?? notifyObj.where ?? "", 160, "notify.where", false);
    notifyObj = where ? { when, where } : { when };
  }

  // Health (stale_after + probe)
  const rawHealth = input.health && typeof input.health === "object" && !Array.isArray(input.health) ? input.health : {};
  let stale_after;
  let stale_after_sec;
  const rawStale = rawHealth.stale_after ?? input.stale_after;
  if (rawStale !== undefined && rawStale !== null && String(rawStale).trim() !== "") {
    const parsed = parseLoopDuration(rawStale, "health.stale_after");
    stale_after = parsed.text;
    stale_after_sec = parsed.seconds;
  } else if (input.stale_after_sec !== undefined && input.stale_after_sec !== null && input.stale_after_sec !== "") {
    const sec = Number(input.stale_after_sec);
    if (!Number.isFinite(sec) || sec < 60) {
      throw new HqValidationError("invalid_input", "stale_after_sec must be >= 60 seconds", 400);
    }
    stale_after_sec = Math.round(sec);
    stale_after = formatSecondsAsDuration(stale_after_sec);
  } else if (existingRow) {
    stale_after = existingRow.stale_after;
    stale_after_sec = Number(existingRow.stale_after_sec);
  } else {
    throw new HqValidationError("invalid_input", "health.stale_after is required (e.g. '26h' or '8d')", 400);
  }

  const rawProbe = rawHealth.probe && typeof rawHealth.probe === "object" && !Array.isArray(rawHealth.probe)
    ? rawHealth.probe
    : {};
  const probeKind = cleanLowerEnum(
    rawProbe.kind ?? input.probe_kind ?? existingProbe?.kind ?? "heartbeat",
    LOOP_PROBE_KINDS,
    "health.probe.kind",
  );
  const probeRef = cleanString(
    rawProbe.ref ?? input.probe_ref ?? existingProbe?.ref ?? "",
    300,
    "health.probe.ref",
    false,
  );
  const probeObj = probeRef ? { kind: probeKind, ref: probeRef } : { kind: probeKind };

  // Lifecycle (asked_by required per check.py)
  const rawLife = input.lifecycle && typeof input.lifecycle === "object" && !Array.isArray(input.lifecycle) ? input.lifecycle : {};
  const lifecycle_created = cleanString(
    rawLife.created ?? input.lifecycle_created ?? existingRow?.lifecycle_created ?? nowIso.slice(0, 10),
    40,
    "lifecycle.created",
    true,
  );
  const asked_by = cleanString(
    rawLife.asked_by ?? input.asked_by ?? existingRow?.asked_by,
    120,
    "lifecycle.asked_by",
    true,
  );
  const review_at =
    rawLife.review_at !== undefined || input.review_at !== undefined
      ? cleanOptionalDate(rawLife.review_at ?? input.review_at, "lifecycle.review_at")
      : existingRow?.review_at ?? null;
  const ends_at =
    rawLife.ends_at !== undefined || input.ends_at !== undefined
      ? cleanOptionalDate(rawLife.ends_at ?? input.ends_at, "lifecycle.ends_at")
      : existingRow?.ends_at ?? null;
  const end_rule = cleanString(
    rawLife.end_rule ?? input.end_rule ?? existingRow?.end_rule ?? "",
    300,
    "lifecycle.end_rule",
    false,
  );

  // Cost
  const rawCost = input.cost && typeof input.cost === "object" && !Array.isArray(input.cost) ? input.cost : {};
  const rawRpw = rawCost.runs_per_week ?? input.runs_per_week ?? existingRow?.runs_per_week ?? 0;
  const runs_per_week = Number(rawRpw);
  if (!Number.isFinite(runs_per_week) || runs_per_week < 0 || runs_per_week > 100000) {
    throw new HqValidationError("invalid_input", "cost.runs_per_week must be a non-negative number", 400);
  }
  const rawAgentSession = rawCost.agent_session ?? input.agent_session;
  const agent_session =
    rawAgentSession !== undefined
      ? rawAgentSession === true || rawAgentSession === 1 || rawAgentSession === "1" || rawAgentSession === "true"
        ? 1
        : 0
      : Number(existingRow?.agent_session ?? 0);
  const cost_notes = cleanString(
    rawCost.notes ?? input.cost_notes ?? existingRow?.cost_notes ?? "",
    300,
    "cost.notes",
    false,
  );

  const rawManaged = input.managed;
  const managed =
    rawManaged !== undefined
      ? rawManaged === true || rawManaged === 1 || rawManaged === "1" || rawManaged === "true"
        ? 1
        : 0
      : Number(existingRow?.managed ?? 0);

  return {
    id,
    name,
    project,
    purpose,
    status,
    schedule_json: JSON.stringify(scheduleObj),
    runner_kind,
    runner_ref,
    secrets_note,
    inputs_json: JSON.stringify(inputs),
    outputs_json: JSON.stringify(outputs),
    effects_level,
    guardrails,
    notify_json: JSON.stringify(notifyObj),
    stale_after,
    stale_after_sec,
    probe_json: JSON.stringify(probeObj),
    lifecycle_created,
    review_at,
    ends_at,
    end_rule,
    asked_by,
    runs_per_week,
    agent_session,
    cost_notes,
    managed,
  };
}

function isDateDue(dateStr, nowIso) {
  if (!dateStr) return false;
  if (dateStr.length === 10) return dateStr <= nowIso.slice(0, 10);
  return dateStr <= nowIso;
}

export function computeLoopHealth(row, nowIso) {
  const status = String(row.status || "ACTIVE").toUpperCase();
  if (status === "RETIRED") {
    return { health_state: "RETIRED", is_stale: false, is_failing: false, is_unreported: false, due_for_review: false, past_end: false };
  }
  if (status === "PAUSED") {
    return { health_state: "PAUSED", is_stale: false, is_failing: false, is_unreported: false, due_for_review: false, past_end: false };
  }

  const nowMs = Date.parse(nowIso);
  const staleMs = Math.max(60, Number(row.stale_after_sec || 0)) * 1000;
  const isFailing = Number(row.consecutive_failures || 0) > 0 || row.last_result === "FAILED";
  const dueForReview = isDateDue(row.review_at, nowIso);
  const pastEnd = isDateDue(row.ends_at, nowIso);

  // A one-shot loop is not due before once_at, and is finished after one good run.
  const onceMs = Date.parse(parseJsonSafe(row.schedule_json, {}).once_at || "");
  const isOneShot = Number.isFinite(onceMs);
  const refMs = isOneShot ? onceMs : Date.parse(row.last_ok_at || row.created_at || "");
  const isOverdue =
    Number.isFinite(nowMs) && Number.isFinite(refMs) && !(isOneShot && row.last_ok_at) && nowMs - refMs > staleMs;
  // STALE means "used to report and stopped". A loop that has never reported tells us nothing about
  // whether it runs, so it gets its own state instead of a false STALE alarm.
  const isUnreported = isOverdue && !row.last_run_at;
  const isStale = isOverdue && !isUnreported;

  let health_state = "OK";
  if (isFailing) health_state = "FAILING";
  else if (isStale) health_state = "STALE";
  else if (isUnreported) health_state = "UNREPORTED";
  else if (!row.last_run_at) health_state = "PENDING";

  return {
    health_state,
    is_stale: isStale,
    is_failing: isFailing,
    is_unreported: isUnreported,
    due_for_review: dueForReview,
    past_end: pastEnd,
  };
}

/** True when a loop promises alerts (or moves money) but names nowhere to send them. */
export function loopAlertsUnrouted(row) {
  const notify = parseJsonSafe(row.notify_json, {});
  if (notify.where) return false;
  return row.effects_level === "MOVES_MONEY" || Boolean(notify.when && notify.when !== "NEVER");
}

function mermaidSafe(text, max = 56) {
  const s = String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/"/g, "'")
    .replace(/[<>]/g, "")
    .trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/**
 * Builds a structured closed-cycle diagram (nodes, edges, and Mermaid flowchart)
 * directly from any hydrated loops.v1 loop.
 */
export function buildLoopDiagram(loop) {
  const schedLabel = loop.schedule?.cron
    ? `cron: ${loop.schedule.cron} (${loop.schedule.tz || "UTC"})`
    : loop.schedule?.once_at
      ? `once: ${loop.schedule.once_at}`
      : loop.schedule?.on_event
        ? `on: ${loop.schedule.on_event}`
        : "unscheduled";
  const runnerLabel = `${loop.runner?.kind || "LOCAL"}${loop.cost?.agent_session ? " [LLM]" : ""}: ${mermaidSafe(loop.runner?.ref || "", 44)}`;
  const effLabel = `${loop.effects?.level || "READ_ONLY"}${loop.effects?.guardrails ? ` — ${mermaidSafe(loop.effects.guardrails, 40)}` : ""}`;
  const outLabel =
    Array.isArray(loop.outputs) && loop.outputs.length
      ? mermaidSafe(loop.outputs.map((o) => o.ref).join(", "), 48)
      : "Run telemetry";
  const healthLabel = `${loop.health?.state || "PENDING"} (probe: ${loop.health?.probe?.kind || "heartbeat"}, stale > ${loop.health?.stale_after || "—"})`;
  const cadenceLabel =
    loop.status === "ACTIVE"
      ? `${loop.cost?.runs_per_week ? `${loop.cost.runs_per_week}/wk` : "repeat"}${loop.lifecycle?.ends_at ? ` · ends ${loop.lifecycle.ends_at}` : loop.lifecycle?.review_at ? ` · review ${loop.lifecycle.review_at}` : ""}`
      : loop.status;

  const nodes = [
    { id: "trigger", role: "trigger", label: schedLabel },
    { id: "runner", role: "runner", label: runnerLabel },
    { id: "effects", role: "effects", label: effLabel },
    { id: "outputs", role: "outputs", label: outLabel },
    { id: "health", role: "health", label: healthLabel, state: loop.health?.state || "PENDING" },
  ];
  const edges = [
    { from: "trigger", to: "runner", label: "fires" },
    { from: "runner", to: "effects", label: "runs" },
    { from: "effects", to: "outputs", label: "emits" },
    { from: "outputs", to: "health", label: "probes" },
    { from: "health", to: "trigger", label: cadenceLabel, style: "dashed" },
  ];

  const lines = [
    "flowchart LR",
    `  trigger["Trigger: ${mermaidSafe(schedLabel, 50)}"]`,
    `  runner["Runner: ${mermaidSafe(runnerLabel, 54)}"]`,
    `  effects["Effects: ${mermaidSafe(effLabel, 54)}"]`,
    `  outputs["Outputs: ${mermaidSafe(outLabel, 50)}"]`,
    `  health["Health: ${mermaidSafe(healthLabel, 52)}"]`,
    "  trigger --> runner --> effects --> outputs --> health",
    `  health -. "${mermaidSafe(cadenceLabel, 40)}" .-> trigger`,
  ];
  if (loop.notify?.when && loop.notify.when !== "NEVER") {
    const nLabel = `${loop.notify.when}${loop.notify.where ? `: ${loop.notify.where}` : ""}`;
    nodes.push({ id: "notify", role: "notify", label: nLabel });
    edges.push({ from: "health", to: "notify", label: "alerts" });
    lines.push(`  notify["Notify: ${mermaidSafe(nLabel, 44)}"]`);
    lines.push("  health --> notify");
  }
  return {
    kind: "cycle",
    nodes,
    edges,
    mermaid: lines.join("\n"),
  };
}

/**
 * Builds the system-wide Meta-Loop governance diagram (nodes, edges, counts, Mermaid)
 * describing how operational loops feed HQ telemetry into hq.weekly-simplifier and the owner's approval gate.
 */
export function buildMetaLoopDiagram(loops = [], summary = null, { ownerShort = "Owner" } = {}) {
  const list = Array.isArray(loops) ? loops : [];
  const active = list.filter((l) => l.status === "ACTIVE");
  const activeCount = summary?.active_count ?? active.length;
  const failingCount = summary?.failing_count ?? active.filter((l) => l.health?.is_failing).length;
  const staleCount = summary?.stale_count ?? active.filter((l) => !l.health?.is_failing && l.health?.is_stale).length;
  const reviewCount = summary?.due_for_review_count ?? active.filter((l) => l.lifecycle?.due_for_review).length;
  const sunsetCount = summary?.past_end_count ?? active.filter((l) => l.lifecycle?.past_end).length;
  const agentSessCount = summary?.agent_session_count ?? active.filter((l) => l.cost?.agent_session).length;
  const simplifier = list.find((l) => l.id === "hq.weekly-simplifier") || null;

  const nodes = [
    { id: "inner_loops", role: "inner_ring", label: `Operational Loops (${activeCount} active, ${agentSessCount} LLM)` },
    { id: "observe", role: "telemetry", label: `HQ D1 Telemetry (${failingCount} failing, ${staleCount} stale, ${reviewCount + sunsetCount} review)` },
    { id: "simplifier", role: "meta_loop", label: `hq.weekly-simplifier (READ_ONLY · ${simplifier?.health?.state || "UNSET"})` },
    { id: "human_gate", role: "gate", label: `${ownerShort} Approval Gate (Board checklist)` },
    { id: "govern", role: "governance", label: "Keep / Pause / Retire (/loops + /audit)" },
  ];
  const edges = [
    { from: "inner_loops", to: "observe", label: "LoopRun heartbeats & probes" },
    { from: "observe", to: "simplifier", label: "hq_brief.loops_summary" },
    { from: "simplifier", to: "human_gate", label: "top 5-8 prune list" },
    { from: "human_gate", to: "govern", label: "explicit yes" },
    { from: "govern", to: "inner_loops", label: "tune / pause / retire", style: "dashed" },
  ];
  const mermaid = [
    "flowchart TB",
    "  subgraph meta[\"Outer Meta-Loop (Governance)\"]",
    "    direction LR",
    `    observe["1. Observe: HQ D1 (${activeCount} active · ${failingCount} failing · ${staleCount} stale)"]`,
    `    simplifier["2. hq.weekly-simplifier (READ_ONLY · ${simplifier?.health?.state || "UNSET"})"]`,
    `    gate["3. Human Gate: ${mermaidSafe(ownerShort, 40)} (confirm before mutate)"]`,
    "    govern[\"4. Govern: Keep · Pause · Retire (/audit)\"]",
    "    observe --> simplifier --> gate --> govern",
    "  end",
    "  subgraph inner[\"Inner Ring (Operational Loops)\"]",
    "    direction LR",
    `    runners["Schedules & Runners (${activeCount} active · ${agentSessCount} LLM)"]`,
    "    effects[\"Effects & Guardrails (check.py)\"]",
    "    outputs[\"Outputs & Heartbeats (loop_runs)\"]",
    "    runners --> effects --> outputs",
    "  end",
    "  outputs -- \"heartbeats & probes\" --> observe",
    "  govern -. \"tune / prune\" .-> runners",
  ].join("\n");

  return {
    kind: "meta_loop",
    counts: {
      active: activeCount,
      failing: failingCount,
      stale: staleCount,
      due_for_review: reviewCount,
      past_end: sunsetCount,
      agent_sessions: agentSessCount,
    },
    nodes,
    edges,
    mermaid,
  };
}

export function hydrateLoop(row, nowIso, runs = null) {
  const schedule = parseJsonSafe(row.schedule_json, {});
  const inputs = parseJsonSafe(row.inputs_json, []);
  const outputs = parseJsonSafe(row.outputs_json, []);
  const notify = parseJsonSafe(row.notify_json, {});
  const probe = parseJsonSafe(row.probe_json, { kind: "heartbeat" });
  const computed = computeLoopHealth(row, nowIso);

  const out = {
    id: row.id,
    name: row.name,
    project: row.project,
    project_slug: row.project_slug || null,
    purpose: row.purpose,
    status: row.status,
    schedule,
    runner: {
      kind: row.runner_kind,
      ref: row.runner_ref,
      ...(row.secrets_note ? { secrets: row.secrets_note } : {}),
    },
    inputs,
    outputs,
    effects: {
      level: row.effects_level,
      ...(row.guardrails ? { guardrails: row.guardrails } : {}),
    },
    notify,
    health: {
      stale_after: row.stale_after,
      stale_after_sec: Number(row.stale_after_sec),
      probe,
      state: computed.health_state,
      is_stale: computed.is_stale,
      is_failing: computed.is_failing,
      is_unreported: computed.is_unreported,
      last_run_at: row.last_run_at || null,
      last_ok_at: row.last_ok_at || null,
      last_result: row.last_result || null,
      last_summary: row.last_summary || "",
      consecutive_failures: Number(row.consecutive_failures || 0),
    },
    lifecycle: {
      created: row.lifecycle_created,
      ...(row.review_at ? { review_at: row.review_at } : {}),
      ...(row.ends_at ? { ends_at: row.ends_at } : {}),
      ...(row.end_rule ? { end_rule: row.end_rule } : {}),
      asked_by: row.asked_by,
      due_for_review: computed.due_for_review,
      past_end: computed.past_end,
    },
    cost: {
      runs_per_week: Number(row.runs_per_week || 0),
      agent_session: Boolean(row.agent_session),
      ...(row.cost_notes ? { notes: row.cost_notes } : {}),
    },
    managed: Boolean(row.managed),
    created_by: row.created_by,
    updated_by: row.updated_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  out.diagram = buildLoopDiagram(out);
  if (Array.isArray(runs)) out.runs = runs;
  return out;
}

export function hydrateLoopRun(row) {
  return {
    id: row.id,
    loop_id: row.loop_id,
    started_at: row.started_at,
    finished_at: row.finished_at,
    result: row.result,
    summary: row.summary || "",
    outputs: parseJsonSafe(row.outputs_json, []),
    run_ref: row.run_ref || "",
    recorded_by: row.recorded_by,
    created_at: row.created_at,
  };
}

function yamlScalar(val) {
  if (typeof val === "boolean" || typeof val === "number") return String(val);
  const s = String(val ?? "");
  if (
    s === "" ||
    /[:#\[\]{}&*!|>'"%@`,?]/.test(s) ||
    /^\s|\s$/.test(s) ||
    /^(?:true|false|yes|no|on|off|null|~)$/i.test(s) ||
    /^\d/.test(s) ||
    /[\r\n]/.test(s)
  ) {
    return JSON.stringify(s);
  }
  return s;
}

/**
 * Formats a hydrated loop into YAML matching the loops.v1 format (spec/loop.proto + tools/check.py).
 */
export function formatLoopYaml(loop) {
  const lines = [
    `id: ${yamlScalar(loop.id)}`,
    `name: ${yamlScalar(loop.name)}`,
    `project: ${yamlScalar(loop.project)}`,
    `purpose: ${yamlScalar(loop.purpose)}`,
    `status: ${yamlScalar(loop.status)}`,
    "schedule:",
  ];
  if (loop.schedule?.cron) lines.push(`  cron: ${yamlScalar(loop.schedule.cron)}`);
  if (loop.schedule?.extra_crons?.length) {
    lines.push("  extra_crons:");
    for (const c of loop.schedule.extra_crons) lines.push(`    - ${yamlScalar(c)}`);
  }
  if (loop.schedule?.once_at) lines.push(`  once_at: ${yamlScalar(loop.schedule.once_at)}`);
  if (loop.schedule?.on_event) lines.push(`  on_event: ${yamlScalar(loop.schedule.on_event)}`);
  if (loop.schedule?.tz) lines.push(`  tz: ${yamlScalar(loop.schedule.tz)}`);
  if (loop.schedule?.slack) lines.push(`  slack: ${yamlScalar(loop.schedule.slack)}`);

  lines.push("runner:");
  lines.push(`  kind: ${yamlScalar(loop.runner.kind)}`);
  lines.push(`  ref: ${yamlScalar(loop.runner.ref)}`);
  if (loop.runner.secrets) lines.push(`  secrets: ${yamlScalar(loop.runner.secrets)}`);

  if (Array.isArray(loop.inputs) && loop.inputs.length) {
    lines.push("inputs:");
    for (const io of loop.inputs) {
      lines.push(`  - kind: ${yamlScalar(io.kind)}`);
      lines.push(`    ref: ${yamlScalar(io.ref)}`);
      if (io.note) lines.push(`    note: ${yamlScalar(io.note)}`);
    }
  }
  if (Array.isArray(loop.outputs) && loop.outputs.length) {
    lines.push("outputs:");
    for (const io of loop.outputs) {
      lines.push(`  - kind: ${yamlScalar(io.kind)}`);
      lines.push(`    ref: ${yamlScalar(io.ref)}`);
      if (io.note) lines.push(`    note: ${yamlScalar(io.note)}`);
    }
  }

  lines.push("effects:");
  lines.push(`  level: ${yamlScalar(loop.effects.level)}`);
  if (loop.effects.guardrails) lines.push(`  guardrails: ${yamlScalar(loop.effects.guardrails)}`);

  if (loop.notify?.when) {
    lines.push("notify:");
    lines.push(`  when: ${yamlScalar(loop.notify.when)}`);
    if (loop.notify.where) lines.push(`  where: ${yamlScalar(loop.notify.where)}`);
  }

  lines.push("health:");
  lines.push(`  stale_after: ${yamlScalar(loop.health.stale_after)}`);
  lines.push("  probe:");
  lines.push(`    kind: ${yamlScalar(loop.health.probe?.kind || "heartbeat")}`);
  if (loop.health.probe?.ref) lines.push(`    ref: ${yamlScalar(loop.health.probe.ref)}`);

  lines.push("lifecycle:");
  lines.push(`  created: ${yamlScalar(loop.lifecycle.created)}`);
  if (loop.lifecycle.review_at) lines.push(`  review_at: ${yamlScalar(loop.lifecycle.review_at)}`);
  if (loop.lifecycle.ends_at) lines.push(`  ends_at: ${yamlScalar(loop.lifecycle.ends_at)}`);
  if (loop.lifecycle.end_rule) lines.push(`  end_rule: ${yamlScalar(loop.lifecycle.end_rule)}`);
  lines.push(`  asked_by: ${yamlScalar(loop.lifecycle.asked_by)}`);

  if (loop.cost && (loop.cost.runs_per_week || loop.cost.agent_session || loop.cost.notes)) {
    lines.push("cost:");
    if (loop.cost.runs_per_week) lines.push(`  runs_per_week: ${loop.cost.runs_per_week}`);
    if (loop.cost.agent_session) lines.push("  agent_session: true");
    if (loop.cost.notes) lines.push(`  notes: ${yamlScalar(loop.cost.notes)}`);
  }
  if (loop.managed) {
    lines.push("managed: true");
  }
  return `${lines.join("\n")}\n`;
}

export function formatLoopsYamlBundle(loops) {
  if (!Array.isArray(loops) || loops.length === 0) return "# No loops registered in HQ yet.\n";
  return loops.map((l) => `# ${l.id}.yaml\n${formatLoopYaml(l)}`).join("---\n");
}
