// Pinned homepage quick-launch shortcuts (custom geometric SVG icons + artifact/project combos)
// and guaranteed back-to-HQ navigation chrome injected into portal pages and /artifacts/:slug.

import { escapeHtml as esc } from "../security.js";
import { FAVICON_LINK_TAG } from "./favicon.js";

// Built-in icon set. Pick one per pin with `icon`, or map your own slugs onto these names with the
// ICON_ALIASES config var (e.g. { "taxes": "castle", "podcast": "tv" }).
const ICON_META = Object.freeze({
  castle: {
    tone: "emerald",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16"/><path d="M6 20V9l2-2V4h2v2h4V4h2v3l2 2v11"/><path d="M10 20v-5a2 2 0 0 1 4 0v5"/></svg>`,
  },
  health: {
    tone: "mint",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>`,
  },
  overworld: {
    tone: "gold",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18M3.6 9h16.8M3.6 15h16.8"/></svg>`,
  },
  rings: {
    tone: "rose",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9.2" cy="13" r="5.2"/><circle cx="14.8" cy="13" r="5.2"/><path d="M12 4.2l1.2 2.4-1.2 1.2-1.2-1.2L12 4.2Z"/></svg>`,
  },
  chart: {
    tone: "sky",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19h16"/><path d="M7 15v-5M7 8V6M7 15v2"/><rect x="5.5" y="10" width="3" height="5" rx="0.6"/><path d="M12 13V7M12 5v2M12 13v4"/><rect x="10.5" y="7" width="3" height="6" rx="0.6"/><path d="M17 11V6M17 4v2M17 11v5"/><rect x="15.5" y="6" width="3" height="5" rx="0.6"/></svg>`,
  },
  robotics: {
    tone: "indigo",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19h14"/><path d="M8 19l3-7 5-4"/><circle cx="11" cy="12" r="1.8"/><circle cx="16" cy="8" r="1.8"/><path d="M17.5 6.5l2.5-1M17.5 9.5l2.5 1"/></svg>`,
  },
  language: {
    tone: "violet",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h10M9 4v2m-3 0c0 4.5 3.2 7.8 7 9.5M12 6c-.8 3.6-3.2 6.8-7 8.5"/><path d="M14 19l3-8 3 8M15 16.5h4"/></svg>`,
  },
  tv: {
    tone: "coral",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M8 21h8M10 10l5 2-5 2v-4Z"/></svg>`,
  },
  hq: {
    tone: "indigo",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5C12.7 8.8 15.2 11.3 21.5 12C15.2 12.7 12.7 15.2 12 21.5C11.3 15.2 8.8 12.7 2.5 12C8.8 11.3 11.3 8.8 12 2.5Z"/></svg>`,
  },
  artifact: {
    tone: "indigo",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 3.5 7.5 12 12l8.5-4.5L12 3Z"/><path d="M3.5 12 12 16.5l8.5-4.5"/><path d="M3.5 16.5 12 21l8.5-4.5"/></svg>`,
  },
  project: {
    tone: "slate",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4.2l2 2h6.8a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9.5Z"/></svg>`,
  },
});

const HQ_STAR_MINI_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true" style="flex-shrink:0"><path d="M12 2.5C12.8 8.8 15.2 11.2 21.5 12C15.2 12.8 12.8 15.2 12 21.5C11.2 15.2 8.8 12.8 2.5 12C8.8 11.2 11.2 8.8 12 2.5Z"/></svg>`;

export function prettyTitle(slug) {
  return String(slug || "")
    .split("-")
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ""))
    .join(" ");
}

export function pickIconMeta(iconKey, slug, kind, aliases = {}) {
  const candidates = [iconKey, slug, kind === "project" ? "project" : "artifact"];
  for (const c of candidates) {
    if (!c) continue;
    if (Object.hasOwn(ICON_META, c)) return ICON_META[c];
    const alias = Object.hasOwn(aliases, c) ? aliases[c] : null;
    if (alias && Object.hasOwn(ICON_META, alias)) return ICON_META[alias];
  }
  return ICON_META.artifact;
}

export function fmtShortDueDate(raw) {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = Number(raw.slice(5, 7));
  const d = Number(raw.slice(8, 10));
  if (!m || !d || m > 12) return raw.slice(0, 10);
  return `${months[m - 1]} ${d}`;
}

export function formatProjectTaskGlance(projSlug, taskStats, proj) {
  const st = projSlug && taskStats?.by_project ? taskStats.by_project[projSlug] : null;
  if (st && st.active > 0) {
    const subParts = [];
    if (st.next_due) subParts.push(`next ${fmtShortDueDate(st.next_due)}`);
    if (st.waiting > 0) subParts.push(`${st.waiting} waiting`);
    return {
      value: `${st.active} open`,
      label: "Tasks",
      delta: subParts.join(" · "),
      tone: "neutral",
      sensitive: false,
    };
  }
  if (proj?.stale_context_count > 0) {
    return {
      value: "All clear",
      label: "Tasks",
      delta: `${proj.stale_context_count} stale note${proj.stale_context_count === 1 ? "" : "s"}`,
      tone: "warn",
      sensitive: false,
    };
  }
  return {
    value: "All clear",
    label: "Tasks",
    delta: proj?.last_known_sha ? `@ ${proj.last_known_sha.slice(0, 7)}` : "active",
    tone: "good",
    sensitive: false,
  };
}

/**
 * Resolves saved (or default) pinned shortcuts against live HQ artifacts, projects, and live glance adapters
 * so every pinned tile renders its live URL, companion project link, icon, and glanceable headline stat.
 *
 * `portalTiles` are the live tiles of enabled portals (src/portals/registry.js loadPortalTiles): a portal
 * owns its artifact slug's link, label, status and glance, and can lend them to its companion project.
 */
export function resolvePinnedShortcuts({
  shortcuts = [],
  isDefault = true,
  artifacts = [],
  projects = [],
  portalTiles = [],
  taskStats = null,
  iconAliases = {},
  artifactLabels = {},
} = {}) {
  const artBySlug = new Map((artifacts ?? []).map((a) => [a.slug, a]));
  const artByProject = new Map();
  for (const a of artifacts ?? []) {
    if (a.project_slug && a.has_html && !artByProject.has(a.project_slug)) {
      artByProject.set(a.project_slug, a);
    }
  }
  const projBySlug = new Map((projects ?? []).map((p) => [p.slug, p]));
  const tileBySlug = new Map((portalTiles ?? []).map((t) => [t.slug, t]));
  const tileByProject = new Map();
  for (const t of portalTiles ?? []) {
    if (t.projectSlug && !tileByProject.has(t.projectSlug)) tileByProject.set(t.projectSlug, t);
  }

  const resolved = [];
  const seen = new Set();

  for (const raw of shortcuts ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const kind = raw.kind === "project" ? "project" : "artifact";
    const slug = String(raw.slug || "").trim().toLowerCase();
    if (!slug) continue;
    const dedupeKey = `${kind}:${slug}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    if (kind === "artifact") {
      const art = artBySlug.get(slug);
      const tile = tileBySlug.get(slug) ?? null;
      // Hide uncreated optional default artifacts (e.g. in fresh installs) unless explicitly pinned.
      if (isDefault && !tile && !art) continue;

      const href = tile?.href || art?.html_url || `/artifacts/${slug}`;
      const projectSlug =
        art?.project_slug || tile?.projectSlug || (slug === "overworld" ? "hq" : projBySlug.has(slug) ? slug : null);
      const label =
        raw.label ||
        tile?.label ||
        (slug === "overworld" ? "Overworld" : artifactLabels[slug] || art?.title || prettyTitle(slug));
      const iconMeta = pickIconMeta(raw.icon, slug, "artifact", iconAliases);
      const statusOk = tile ? Boolean(tile.statusOk?.(art)) : Boolean(art?.has_html);

      const hasProject = Boolean(projectSlug && (projects.length === 0 || projBySlug.has(projectSlug)));
      let glance = null;
      if (tile) {
        glance = tile.glance;
      } else if (slug === "overworld") {
        if (art?.glance) {
          glance = art.glance;
        } else if (taskStats) {
          const waitText = taskStats.total_waiting > 0 ? `${taskStats.total_waiting} waiting` : "0 waiting";
          const realmsText = projects.length > 0 ? `${projects.length} realms` : "";
          glance = {
            value: `${taskStats.total_active} open`,
            label: "Active tasks",
            delta: [waitText, realmsText].filter(Boolean).join(" · "),
            tone: "neutral",
            sensitive: false,
          };
        } else {
          glance = { value: "Live", label: "Overworld", delta: "spatial map", tone: "neutral", sensitive: false };
        }
      } else if (art?.glance) {
        glance = art.glance;
      } else if (projectSlug && (taskStats || projBySlug.has(projectSlug))) {
        glance = formatProjectTaskGlance(projectSlug, taskStats, projBySlug.get(projectSlug));
      } else {
        glance = {
          value: art?.has_html ? "Live" : "—",
          label: "Artifact",
          delta: art?.updated_at ? `upd ${fmtShortDueDate(art.updated_at)}` : "",
          tone: "neutral",
          sensitive: false,
        };
      }

      resolved.push({
        kind: "artifact",
        slug,
        label,
        href,
        project_slug: hasProject ? projectSlug : null,
        project_href: hasProject ? `/projects/${projectSlug}` : null,
        tone: iconMeta.tone,
        icon_svg: iconMeta.svg,
        status_ok: statusOk,
        glance,
      });
    } else {
      const proj = projBySlug.get(slug);
      const tile = tileByProject.get(slug) ?? null;
      const comboArt = artByProject.get(slug) || (tile?.projectCombo ? artBySlug.get(tile.slug) : null);
      const href = comboArt ? comboArt.html_url || `/artifacts/${comboArt.slug}` : `/projects/${slug}`;
      const label = raw.label || proj?.name?.split(" (")[0] || prettyTitle(slug);
      const iconMeta = pickIconMeta(raw.icon, tile?.projectIcon || slug, "project", iconAliases);
      let glance = null;
      if (tile?.hasLive) {
        glance = tile.liveGlance;
      } else if (comboArt?.glance) {
        glance = comboArt.glance;
      } else {
        glance = formatProjectTaskGlance(slug, taskStats, proj);
      }

      resolved.push({
        kind: "project",
        slug,
        label,
        href,
        project_slug: slug,
        project_href: comboArt ? `/projects/${slug}` : null,
        sub_label: comboArt ? `${slug} · dashboard` : `/${slug}`,
        tone: iconMeta.tone,
        icon_svg: iconMeta.svg,
        status_ok: Boolean(proj && proj.status === "active"),
        glance,
      });
    }
  }

  return resolved;
}

function isFullViewportCanvasApp(html, slug) {
  if (slug === "overworld") return true;
  return /overflow\s*:\s*hidden/i.test(html) && /position\s*:\s*fixed\s*;\s*inset\s*:\s*0/i.test(html);
}

export function buildArtifactTopBarStyle() {
  return `<style id="hq-home-style">
#hq-home-bar,#hq-home-bar *{box-sizing:border-box}
#hq-home-bar{position:relative;z-index:9999;width:100%;min-height:44px;margin:0;padding:0;background:rgba(13,16,23,0.96);border-bottom:1px solid rgba(255,255,255,0.09);color:#9AA1AD;font:500 13px/1.2 'Plus Jakarta Sans',system-ui,-apple-system,sans-serif !important;letter-spacing:0 !important;text-transform:none !important;-webkit-font-smoothing:antialiased}
#hq-home-bar .hq-hb-inner{max-width:1040px;width:100%;min-height:44px;margin:0 auto;padding:6px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
#hq-home-bar .hq-hb-left,#hq-home-bar .hq-hb-right{display:inline-flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
#hq-home-bar a{color:#9AA1AD;text-decoration:none !important;display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border-radius:7px;font:500 13px/1.2 'Plus Jakarta Sans',system-ui,-apple-system,sans-serif !important;transition:background 140ms ease,color 140ms ease,border-color 140ms ease}
#hq-home-bar a:hover{background:rgba(255,255,255,0.08);color:#FFF}
#hq-home-bar .hq-hb-brand{color:#E8EAEE;font-weight:600 !important;letter-spacing:0.04em !important;padding-left:4px}
#hq-home-bar .hq-hb-sep{color:rgba(255,255,255,0.22);user-select:none;font-size:12px}
#hq-home-bar .hq-hb-title{color:#E8EAEE;font-weight:500;padding:4px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px}
#hq-home-bar .hq-hb-proj{color:#9AA1AD;font:500 11.5px/1.2 'JetBrains Mono',ui-monospace,Menlo,monospace !important;border:1px solid rgba(255,255,255,0.13);padding:4px 9px;border-radius:999px}
#hq-home-bar .hq-hb-proj:hover{color:#FFF;border-color:rgba(255,255,255,0.28);background:rgba(255,255,255,0.07)}
#hq-home-bar .hq-hb-btn{appearance:none;background:rgba(255,255,255,0.06);color:#E8EAEE;border:1px solid rgba(255,255,255,0.16);border-radius:999px;padding:4px 11px;min-height:26px;font:600 11.5px/1 'Plus Jakarta Sans',system-ui,-apple-system,sans-serif !important;cursor:pointer;transition:background 140ms ease,border-color 140ms ease}
#hq-home-bar .hq-hb-btn:hover{background:rgba(255,255,255,0.12);border-color:rgba(255,255,255,0.3)}
#hq-home-bar .hq-hb-btn:disabled{opacity:0.45;cursor:default}
@media (max-width:560px){#hq-home-bar .hq-hb-inner{padding:6px 14px}#hq-home-bar .hq-hb-title,#hq-home-bar .hq-hb-sep-title{display:none}}
@media (prefers-color-scheme: light){
  :root:not([data-theme="dark"]) #hq-home-bar{background:#FFFFFF;border-bottom-color:rgba(12,16,24,0.09);color:#5A616D}
  :root:not([data-theme="dark"]) #hq-home-bar a{color:#5A616D}
  :root:not([data-theme="dark"]) #hq-home-bar a:hover{background:rgba(12,16,24,0.06);color:#12151C}
  :root:not([data-theme="dark"]) #hq-home-bar .hq-hb-brand,:root:not([data-theme="dark"]) #hq-home-bar .hq-hb-title{color:#12151C}
  :root:not([data-theme="dark"]) #hq-home-bar .hq-hb-sep{color:rgba(12,16,24,0.22)}
  :root:not([data-theme="dark"]) #hq-home-bar .hq-hb-proj{color:#5A616D;border-color:rgba(12,16,24,0.14)}
  :root:not([data-theme="dark"]) #hq-home-bar .hq-hb-proj:hover{color:#12151C;border-color:rgba(12,16,24,0.3);background:rgba(12,16,24,0.05)}
  :root:not([data-theme="dark"]) #hq-home-bar .hq-hb-btn{background:rgba(12,16,24,0.05);color:#12151C;border-color:rgba(12,16,24,0.16)}
  :root:not([data-theme="dark"]) #hq-home-bar .hq-hb-btn:hover{background:rgba(12,16,24,0.1);border-color:rgba(12,16,24,0.3)}
}
:root[data-theme="light"] #hq-home-bar{background:#FFFFFF;border-bottom-color:rgba(12,16,24,0.09);color:#5A616D}
:root[data-theme="light"] #hq-home-bar a{color:#5A616D}
:root[data-theme="light"] #hq-home-bar a:hover{background:rgba(12,16,24,0.06);color:#12151C}
:root[data-theme="light"] #hq-home-bar .hq-hb-brand,:root[data-theme="light"] #hq-home-bar .hq-hb-title{color:#12151C}
:root[data-theme="light"] #hq-home-bar .hq-hb-sep{color:rgba(12,16,24,0.22)}
:root[data-theme="light"] #hq-home-bar .hq-hb-proj{color:#5A616D;border-color:rgba(12,16,24,0.14)}
:root[data-theme="light"] #hq-home-bar .hq-hb-proj:hover{color:#12151C;border-color:rgba(12,16,24,0.3);background:rgba(12,16,24,0.05)}
:root[data-theme="light"] #hq-home-bar .hq-hb-btn{background:rgba(12,16,24,0.05);color:#12151C;border-color:rgba(12,16,24,0.16)}
:root[data-theme="light"] #hq-home-bar .hq-hb-btn:hover{background:rgba(12,16,24,0.1);border-color:rgba(12,16,24,0.3)}
</style>`;
}

export function renderArtifactTopBar({ title = "", projectSlug = null, extraRightHtml = "" } = {}) {
  const projectHref = projectSlug ? `/projects/${encodeURIComponent(projectSlug)}` : "";
  const rightProj = projectHref
    ? `<a class="hq-hb-proj" href="${projectHref}">/${esc(projectSlug)} →</a>`
    : "";
  return `<nav class="hqnav" id="hq-home-bar" data-hq-home-link="1" aria-label="HQ navigation"><div class="hq-hb-inner"><div class="hq-hb-left"><a class="hq-hb-brand" href="/" title="Back to HQ Overview">${HQ_STAR_MINI_SVG}<span>← HQ</span></a><span class="hq-hb-sep">/</span><a class="hq-hb-crumb" href="/artifacts">Artifacts</a>${title ? `<span class="hq-hb-sep hq-hb-sep-title">/</span><span class="hq-hb-title">${esc(title)}</span>` : ""}</div><div class="hq-hb-right">${rightProj}${extraRightHtml}</div></div></nav>`;
}

/**
 * Ensures every served HQ artifact (portal pages and /artifacts/:slug) has:
 * 1. HQ's geometric north-star favicon (if the page didn't specify one)
 * 2. A uniform, unobtrusive top navigation bar back to HQ Overview (/) and Artifacts (/artifacts)
 *    plus an optional link to its parent HQ project page (/projects/:projectSlug).
 *
 * Adapts automatically:
 * - Full-viewport canvas apps (e.g. Overworld): compact HQ glass pill matching HQ's palette that
 *   docks cleanly inside `#top-ribbon` when present, or floats top-left.
 * - Normal scrolling dashboards (reports, trackers, portal pages, etc.): identical 44px
 *   in-flow full-bleed top bar (`#hq-home-bar`) with max-width 1040px inner alignment.
 * - Skips injection if the artifact explicitly opts in via `data-hq-home-link`.
 */
export function injectHqHomeChrome(html, { slug = "", title = "", projectSlug = null } = {}) {
  if (typeof html !== "string" || !html) return html;

  let out = html;

  // 1. Add HQ favicon if the artifact doesn't already declare an icon link.
  if (!/<link[^>]+rel=["'][^"']*icon/i.test(out)) {
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${FAVICON_LINK_TAG}</head>`);
    } else if (/<meta[^>]+charset=[^>]*>/i.test(out)) {
      out = out.replace(/<meta[^>]+charset=[^>]*>/i, (m) => `${m}\n${FAVICON_LINK_TAG}`);
    }
  }

  // 2. Skip home chrome if the page already renders its own HQ home link.
  if (out.includes("data-hq-home-link") || out.includes('id="hq-home-bar"') || out.includes('id="hq-home-pill"')) {
    return out;
  }

  if (isFullViewportCanvasApp(out, slug)) {
    const style = `<style id="hq-home-style">
#hq-home-pill{position:fixed;top:12px;left:12px;z-index:2147483647;display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:8px;background:rgba(13,16,23,0.9);border:1px solid rgba(255,255,255,0.16);color:#E8EAEE;font:600 12.5px/1.1 'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;text-decoration:none;letter-spacing:0.02em;backdrop-filter:blur(10px);box-shadow:0 4px 14px rgba(0,0,0,0.38);transition:border-color 140ms ease,background 140ms ease}
#hq-home-pill:hover{background:rgba(24,29,40,0.96);border-color:rgba(139,143,245,0.65);color:#fff}
#hq-home-pill.hq-docked{position:static;top:auto;left:auto;z-index:auto;padding:3px 9px;border-radius:6px;background:rgba(13,16,23,0.65);border:1px solid rgba(255,255,255,0.2);color:#E8EAEE;box-shadow:none;backdrop-filter:none}
#hq-home-pill.hq-docked:hover{background:rgba(139,143,245,0.22);border-color:rgba(139,143,245,0.6);color:#fff}
</style>`;
    const pill = `<a id="hq-home-pill" data-hq-home-link="1" href="/" title="Back to HQ Overview">${HQ_STAR_MINI_SVG}<span>← HQ</span></a>`;
    const dockScript = `<script>(function(){function d(){var p=document.getElementById('hq-home-pill');var r=document.getElementById('top-ribbon');if(!p||!r||p.parentNode===r)return;p.classList.add('hq-docked');var sep=document.createElement('span');sep.className='ribbon-sep';r.insertBefore(sep,r.firstChild);r.insertBefore(p,sep);}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',d);else d();})();</script>`;

    if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `${style}</head>`);
    else out = `${style}${out}`;

    if (/<\/body>/i.test(out)) return out.replace(/<\/body>/i, `${pill}${dockScript}</body>`);
    return `${out}${pill}${dockScript}`;
  }

  const barStyle = buildArtifactTopBarStyle();
  const barHtml = renderArtifactTopBar({ title: title || prettyTitle(slug), projectSlug });

  if (/<body[^>]*>/i.test(out)) {
    if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `${barStyle}</head>`);
    else out = out.replace(/<body[^>]*>/i, (m) => `${barStyle}${m}`);
    return out.replace(/<body[^>]*>/i, (m) => `${m}${barHtml}`);
  }

  // Handle valid HTML5 documents that omit <head>/<body> (e.g. minimal HTML5 snapshots)
  // while keeping <meta charset> and <title> safely inside the implied <head>.
  if (/<\/style>/i.test(out)) {
    return out.replace(/<\/style>/i, (m) => `${m}\n${barStyle}\n${barHtml}`);
  }
  if (/<\/title>/i.test(out)) {
    return out.replace(/<\/title>/i, (m) => `${m}\n${barStyle}\n${barHtml}`);
  }
  if (/<meta[^>]+charset=[^>]*>/i.test(out)) {
    return out.replace(/<meta[^>]+charset=[^>]*>/i, (m) => `${m}\n${barStyle}\n${barHtml}`);
  }
  if (/<!doctype html>/i.test(out)) {
    return out.replace(/<!doctype html>/i, (m) => `${m}\n${barStyle}\n${barHtml}`);
  }
  return `${barStyle}${barHtml}${out}`;
}
