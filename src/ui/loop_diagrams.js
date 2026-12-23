// Pure zero-dependency inline SVG renderers for HQ's Loop Primitives (/loops):
// 1. renderMetaLoopDiagramSvg(loops, summary): live two-tier Meta-Loop governance architecture diagram
// 2. renderLoopCycleSvg(loop): live closed-cycle diagram for any individual loops.v1 loop
// Uses HQ's CSS custom properties so dark and light modes stay crisp under strict CSP.

import { escapeHtml as esc } from "../security.js";

function clip(str, max) {
  const s = String(str ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 1))}…`;
}

function healthColorVar(state) {
  if (state === "OK") return "var(--good)";
  if (state === "STALE" || state === "UNREPORTED") return "var(--warn)";
  if (state === "FAILING") return "var(--bad)";
  if (state === "PAUSED" || state === "RETIRED") return "var(--fg-3)";
  return "var(--accent)";
}

function effectColorVar(level) {
  if (level === "MOVES_MONEY" || level === "MESSAGES_PEOPLE") return "var(--bad)";
  if (level === "PUBLISHES") return "var(--warn)";
  if (level === "WRITES_OWN_DATA") return "var(--accent)";
  return "var(--good)";
}

function formatTriggerShort(schedule) {
  if (!schedule || typeof schedule !== "object") return "unscheduled";
  if (schedule.cron) return `cron ${schedule.cron}`;
  if (schedule.once_at) return `once ${schedule.once_at.slice(0, 16)}`;
  if (schedule.on_event) return `on ${schedule.on_event}`;
  return "unscheduled";
}

function shortRunnerKind(kind) {
  switch (kind) {
    case "GITHUB_ACTION":
      return "GH Action";
    case "AGENT_ROUTINE":
      return "Agent";
    case "CLOUDFLARE_CRON":
      return "CF Cron";
    case "GCP_SCHEDULER":
      return "GCP";
    case "HQ_CRON":
      return "HQ Cron";
    default:
      return "Local";
  }
}

/**
 * Renders the live Meta-Loop Architecture diagram at the top of /loops:
 * - Outer Ring (Governance Meta-Loop): Observe Telemetry -> Simplifier Audit -> Owner Approval Gate -> Pause/Retire/Tune
 * - Inner Ring (Operational Loops): Schedules & Runners -> Effects & Guardrails -> Outputs & Heartbeats -> feeds back to Observe
 */
export function renderMetaLoopDiagramSvg(loops = [], summary = null, { ownerShort = "Owner" } = {}) {
  const list = Array.isArray(loops) ? loops : [];
  const activeLoops = list.filter((l) => l.status === "ACTIVE");
  const activeCount = summary?.active_count ?? activeLoops.length;
  const failingCount = summary?.failing_count ?? activeLoops.filter((l) => l.health?.is_failing).length;
  const staleCount = summary?.stale_count ?? activeLoops.filter((l) => !l.health?.is_failing && l.health?.is_stale).length;
  const reviewCount = summary?.due_for_review_count ?? activeLoops.filter((l) => l.lifecycle?.due_for_review).length;
  const sunsetCount = summary?.past_end_count ?? activeLoops.filter((l) => l.lifecycle?.past_end).length;
  const agentSessCount = summary?.agent_session_count ?? activeLoops.filter((l) => l.cost?.agent_session).length;
  const okCount = activeLoops.filter((l) => l.health?.state === "OK").length;
  const pendingCount = activeLoops.filter((l) => l.health?.state === "PENDING").length;

  const simplifier = list.find((l) => l.id === "hq.weekly-simplifier") || null;
  const simpHealth = simplifier ? simplifier.health?.state || "PENDING" : "UNSET";
  const simpSched = simplifier ? formatTriggerShort(simplifier.schedule) : "Sun 20:00 PT";

  const runnerCounts = new Map();
  const effectCounts = new Map();
  for (const l of activeLoops) {
    const rk = shortRunnerKind(l.runner?.kind);
    runnerCounts.set(rk, (runnerCounts.get(rk) ?? 0) + 1);
    const ef = l.effects?.level || "READ_ONLY";
    effectCounts.set(ef, (effectCounts.get(ef) ?? 0) + 1);
  }
  const runnerSummary =
    runnerCounts.size > 0
      ? [...runnerCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([k, n]) => `${n} ${k}`)
          .join(" · ")
      : "No active runners yet";
  const effectSummary =
    effectCounts.size > 0
      ? [...effectCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([k, n]) => `${n} ${k.replace("_", " ").toLowerCase()}`)
          .join(" · ")
      : "READ_ONLY -> MOVES_MONEY";

  const observeTone = failingCount > 0 ? "var(--bad)" : staleCount > 0 || reviewCount > 0 || sunsetCount > 0 ? "var(--warn)" : "var(--good)";
  const simpTone = healthColorVar(simpHealth);
  const attnTotal = failingCount + staleCount + reviewCount + sunsetCount;

  return `<svg class="loop-svg meta-loop-svg" viewBox="0 0 920 282" role="img" aria-label="HQ Meta-Loop Governance Architecture Diagram">
  <defs>
    <marker id="ml-arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--fg-3)"/>
    </marker>
    <marker id="ml-arr-acc" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
  </defs>

  <!-- Outer Meta-Loop Frame -->
  <rect x="8" y="8" width="904" height="110" rx="14" fill="var(--surface-2)" fill-opacity="0.45" stroke="var(--accent)" stroke-opacity="0.35" stroke-dasharray="5 4"/>
  <text x="22" y="25" class="ls-kicker" fill="var(--accent)">OUTER META-LOOP · GOVERNANCE &amp; SIMPLIFICATION</text>

  <!-- Node 1: Observe -->
  <rect x="22" y="34" width="198" height="72" rx="10" fill="var(--surface)" stroke="${observeTone}" stroke-width="1.3"/>
  <circle cx="36" cy="50" r="4" fill="${observeTone}"/>
  <text x="46" y="54" class="ls-title">1. OBSERVE · HQ D1</text>
  <text x="34" y="74" class="ls-mono">${esc(`${activeCount} active · ${agentSessCount} LLM`)}</text>
  <text x="34" y="92" class="ls-sub">${esc(`${failingCount} failing · ${staleCount} stale · ${reviewCount + sunsetCount} review`)}</text>

  <!-- Arrow 1 -> 2 -->
  <line x1="220" y1="70" x2="254" y2="70" stroke="var(--accent)" stroke-width="1.5" marker-end="url(#ml-arr-acc)"/>

  <!-- Node 2: Simplifier Meta-Loop -->
  <rect x="258" y="34" width="224" height="72" rx="10" fill="var(--surface)" stroke="${simpTone}" stroke-width="1.3"/>
  <circle cx="272" cy="50" r="4" fill="${simpTone}"/>
  <text x="282" y="54" class="ls-title">2. hq.weekly-simplifier</text>
  <text x="270" y="74" class="ls-mono">${esc(`READ_ONLY · ${simpHealth}`)}</text>
  <text x="270" y="92" class="ls-sub">${esc(clip(`${simpSched} · top 5-8 prune list`, 34))}</text>

  <!-- Arrow 2 -> 3 -->
  <line x1="482" y1="70" x2="516" y2="70" stroke="var(--accent)" stroke-width="1.5" marker-end="url(#ml-arr-acc)"/>

  <!-- Node 3: Human Approval Gate -->
  <rect x="520" y="34" width="184" height="72" rx="10" fill="var(--surface)" stroke="var(--warn)" stroke-width="1.3"/>
  <text x="534" y="54" class="ls-title">3. HUMAN GATE · ${esc(String(ownerShort).toUpperCase().slice(0, 14))}</text>
  <text x="534" y="74" class="ls-mono">Board checklist</text>
  <text x="534" y="92" class="ls-sub">Confirm before mutate</text>

  <!-- Arrow 3 -> 4 -->
  <line x1="704" y1="70" x2="738" y2="70" stroke="var(--accent)" stroke-width="1.5" marker-end="url(#ml-arr-acc)"/>

  <!-- Node 4: Govern / Prune -->
  <rect x="742" y="34" width="156" height="72" rx="10" fill="var(--surface)" stroke="var(--line-strong)" stroke-width="1.2"/>
  <text x="756" y="54" class="ls-title">4. GOVERN</text>
  <text x="756" y="74" class="ls-mono">Keep · Pause · Retire</text>
  <text x="756" y="92" class="ls-sub">Reversible in /audit</text>

  <!-- Right feedback down: Govern -> Inner Operational Ring -->
  <path d="M 820 106 L 820 156" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ml-arr-acc)"/>
  <text x="828" y="137" class="ls-edge" fill="var(--accent)">tune / prune</text>

  <!-- Left feedback up: Inner Operational Ring -> Observe -->
  <path d="M 121 160 L 121 110" fill="none" stroke="var(--accent)" stroke-width="1.5" marker-end="url(#ml-arr-acc)"/>
  <text x="130" y="137" class="ls-edge" fill="var(--accent)">LoopRun heartbeats &amp; probes</text>

  <!-- Inner Operational Ring Frame -->
  <rect x="8" y="160" width="904" height="114" rx="14" fill="var(--surface-2)" fill-opacity="0.35" stroke="var(--line-strong)"/>
  <text x="22" y="177" class="ls-kicker">INNER RING · REGISTERED OPERATIONAL LOOPS (loops.v1)</text>

  <!-- Inner 1: Schedules & Runners -->
  <rect x="22" y="188" width="262" height="72" rx="10" fill="var(--surface)" stroke="var(--line-strong)"/>
  <text x="36" y="208" class="ls-title">SCHEDULES &amp; RUNNERS</text>
  <text x="36" y="228" class="ls-mono">${esc(clip(runnerSummary, 34))}</text>
  <text x="36" y="246" class="ls-sub">cron / once_at / on_event · words-only secrets</text>

  <line x1="284" y1="224" x2="322" y2="224" stroke="var(--fg-3)" stroke-width="1.5" marker-end="url(#ml-arr)"/>

  <!-- Inner 2: Effects & Guardrails -->
  <rect x="326" y="188" width="268" height="72" rx="10" fill="var(--surface)" stroke="var(--line-strong)"/>
  <text x="340" y="208" class="ls-title">EFFECT CEILINGS &amp; GUARDRAILS</text>
  <text x="340" y="228" class="ls-mono">${esc(clip(effectSummary, 35))}</text>
  <text x="340" y="246" class="ls-sub">check.py rule: PUBLISHES+ requires guardrails</text>

  <line x1="594" y1="224" x2="632" y2="224" stroke="var(--fg-3)" stroke-width="1.5" marker-end="url(#ml-arr)"/>

  <!-- Inner 3: Outputs & Health -->
  <rect x="636" y="188" width="262" height="72" rx="10" fill="var(--surface)" stroke="var(--line-strong)"/>
  <text x="650" y="208" class="ls-title">OUTPUTS &amp; TELEMETRY</text>
  <text x="650" y="228" class="ls-mono">${esc(`${okCount} OK · ${pendingCount} pending · ${attnTotal} attn`)}</text>
  <text x="650" y="246" class="ls-sub">POST /api/v1/loops/:id/runs (latest 50)</text>
</svg>`;
}

/**
 * Renders an individual loop's closed-cycle SVG diagram directly from its loops.v1 fields.
 */
export function renderLoopCycleSvg(loop) {
  const idSlug = String(loop.id || "loop").replace(/[^a-z0-9]/gi, "_");
  const markerId = `lc_arr_${idSlug}`;
  const state = loop.health?.state || "PENDING";
  const hColor = healthColorVar(state);
  const eColor = effectColorVar(loop.effects?.level || "READ_ONLY");
  const isInactive = loop.status === "PAUSED" || loop.status === "RETIRED";

  const trigMain = clip(formatTriggerShort(loop.schedule), 24);
  const trigSub = clip(
    [loop.schedule?.tz || "UTC", loop.schedule?.slack ? `±${loop.schedule.slack}` : ""].filter(Boolean).join(" · "),
    24,
  );

  const runKind = `${loop.runner?.kind || "LOCAL"}${loop.cost?.agent_session ? " · LLM" : ""}`;
  const runRef = clip(loop.runner?.ref || "—", 28);
  const inNote =
    Array.isArray(loop.inputs) && loop.inputs.length
      ? clip(`in: ${loop.inputs[0].ref}${loop.inputs.length > 1 ? ` (+${loop.inputs.length - 1})` : ""}`, 28)
      : clip(loop.runner?.secrets ? `sec: ${loop.runner.secrets}` : "inputs: none declared", 28);

  const effLevel = loop.effects?.level || "READ_ONLY";
  const outLine =
    Array.isArray(loop.outputs) && loop.outputs.length
      ? clip(`out: ${loop.outputs[0].ref}${loop.outputs.length > 1 ? ` (+${loop.outputs.length - 1})` : ""}`, 26)
      : "out: state / log";
  const guardLine = clip(loop.effects?.guardrails || "within declared ceiling", 26);

  const probeLine = clip(`probe: ${loop.health?.probe?.kind || "heartbeat"}`, 22);
  const staleLine = clip(`stale > ${loop.health?.stale_after || "—"}`, 22);

  const cadence = loop.cost?.runs_per_week ? `${loop.cost.runs_per_week}/wk` : "event/manual";
  const notifyTxt = loop.notify?.when ? `notify: ${loop.notify.when}` : "notify: default";
  const sunsetTxt = loop.lifecycle?.ends_at
    ? `ends ${loop.lifecycle.ends_at}`
    : loop.lifecycle?.review_at
      ? `review ${loop.lifecycle.review_at}`
      : "permanent";
  const feedbackLabel = isInactive
    ? `${loop.status} · cycle halted (resume in /loops)`
    : `closed cycle · ${cadence} · ${notifyTxt} · ${sunsetTxt}`;

  return `<svg class="loop-svg loop-cycle-svg" viewBox="0 0 840 156" role="img" aria-label="Loop cycle diagram for ${esc(loop.id)}">
  <defs>
    <marker id="${esc(markerId)}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="${isInactive ? "var(--fg-3)" : "var(--accent)"}"/>
    </marker>
  </defs>

  <!-- 1. Trigger -->
  <rect x="10" y="14" width="176" height="74" rx="10" fill="var(--surface)" stroke="var(--line-strong)"/>
  <text x="22" y="33" class="ls-kicker">TRIGGER</text>
  <text x="22" y="54" class="ls-mono">${esc(trigMain)}</text>
  <text x="22" y="73" class="ls-sub">${esc(trigSub)}</text>

  <line x1="186" y1="51" x2="216" y2="51" stroke="${isInactive ? "var(--fg-3)" : "var(--accent)"}" stroke-width="1.5" marker-end="url(#${esc(markerId)})"/>

  <!-- 2. Runner & Inputs -->
  <rect x="220" y="14" width="200" height="74" rx="10" fill="var(--surface)" stroke="${loop.cost?.agent_session ? "var(--accent)" : "var(--line-strong)"}"/>
  <text x="232" y="33" class="ls-kicker" fill="${loop.cost?.agent_session ? "var(--accent)" : "var(--fg-3)"}">${esc(runKind)}</text>
  <text x="232" y="54" class="ls-mono">${esc(runRef)}</text>
  <text x="232" y="73" class="ls-sub">${esc(inNote)}</text>

  <line x1="420" y1="51" x2="450" y2="51" stroke="${isInactive ? "var(--fg-3)" : "var(--accent)"}" stroke-width="1.5" marker-end="url(#${esc(markerId)})"/>

  <!-- 3. Effects & Outputs -->
  <rect x="454" y="14" width="192" height="74" rx="10" fill="var(--surface)" stroke="${eColor}" stroke-opacity="0.75"/>
  <text x="466" y="33" class="ls-kicker" fill="${eColor}">${esc(effLevel)}</text>
  <text x="466" y="54" class="ls-mono">${esc(outLine)}</text>
  <text x="466" y="73" class="ls-sub">${esc(guardLine)}</text>

  <line x1="646" y1="51" x2="676" y2="51" stroke="${isInactive ? "var(--fg-3)" : "var(--accent)"}" stroke-width="1.5" marker-end="url(#${esc(markerId)})"/>

  <!-- 4. Probe & Health -->
  <rect x="680" y="14" width="150" height="74" rx="10" fill="var(--surface)" stroke="${hColor}" stroke-width="1.4"/>
  <circle cx="694" cy="29" r="4" fill="${hColor}"/>
  <text x="704" y="33" class="ls-kicker" fill="${hColor}">${esc(`HEALTH · ${state}`)}</text>
  <text x="692" y="54" class="ls-mono">${esc(probeLine)}</text>
  <text x="692" y="73" class="ls-sub">${esc(staleLine)}</text>

  <!-- Closed-loop return arc -->
  <path d="M 755 88 L 755 128 Q 755 138 745 138 L 108 138 Q 98 138 98 128 L 98 92"
        fill="none" stroke="${isInactive ? "var(--fg-3)" : "var(--accent)"}" stroke-width="1.4"
        stroke-dasharray="${isInactive ? "5 5" : "4 3"}" marker-end="url(#${esc(markerId)})"/>

  <!-- Feedback pill on return rail -->
  <rect x="196" y="124" width="460" height="24" rx="12" fill="var(--surface-2)" stroke="var(--line-strong)"/>
  <text x="426" y="140" text-anchor="middle" class="ls-edge">${esc(clip(feedbackLabel, 68))}</text>
</svg>`;
}
