// /authorize: owner-password OAuth 2.1 consent page for MCP clients (Claude, ChatGPT, Gemini, etc.).
// Displays who is asking, where access redirects, and which scopes (hq:read, hq:write) are requested.
// Stamps the verified actor name + granted scopes into OAuth props for audit_log attribution.

import { AuthorizationError, CimdFetchError } from "@cloudflare/workers-oauth-provider";
import { resolveHqConfig } from "./config.js";
import { CSP_AUTHORIZE, checkOwnerPassword, escapeHtml, htmlResponse } from "./security.js";
import { FAVICON_LINK_TAG } from "./ui/favicon.js";

function renderConsentHtml(title, innerHtml) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · HQ</title>
${FAVICON_LINK_TAG}
<style>
  :root { color-scheme: dark light; }
  body { font: 15px/1.5 -apple-system, system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1.25rem; background: #080A0F; color: #E8EAEE; }
  @media (prefers-color-scheme: light) { body { background: #F6F6F3; color: #12151C; } .card { background: #FFF; } }
  .card { background: #0D1017; border: 1px solid rgba(128,128,128,0.22); border-radius: 12px; padding: 1.5rem; }
  h1 { margin: 0 0 .75rem; font-size: 1.35rem; font-weight: 500; }
  label { display: block; font-size: .88rem; margin-top: .9rem; color: #9AA1AD; }
  label.check { display: flex; align-items: center; gap: .55rem; color: inherit; cursor: pointer; }
  label.check input { width: auto; margin: 0; }
  input[type=password], input[type=text] { width: 100%; padding: .6rem .75rem; font-size: 1rem; margin-top: .3rem; box-sizing: border-box; border-radius: 8px; border: 1px solid rgba(128,128,128,0.35); background: transparent; color: inherit; }
  .actions { display: flex; gap: .6rem; margin-top: 1.25rem; }
  button { padding: .6rem 1.15rem; font-size: .95rem; border-radius: 8px; border: 1px solid rgba(128,128,128,0.35); cursor: pointer; }
  button[value=approve] { background: #5B5FE6; color: #FFF; border-color: #5B5FE6; }
  button[value=deny] { background: transparent; color: inherit; }
  .warn { background: rgba(229,166,59,0.14); border: 1px solid rgba(229,166,59,0.4); padding: .65rem .8rem; border-radius: 8px; font-size: .9rem; }
  .muted { color: #8A909A; font-size: .88rem; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: .88em; }
</style>
</head>
<body><div class="card">${innerHtml}</div></body>
</html>`;
}

function consentBody(details, handle, message = "", privateFolders = []) {
  const privateList = privateFolders.map((p) => `<code>${escapeHtml(p)}/</code>`).join(", ");
  const name = escapeHtml(details.clientName || "Unknown MCP client");
  const origin = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : "This app registered itself (DCR), so its name isn't independently verified.";
  const scopes = details.scope.length ? details.scope.map((s) => `<code>${escapeHtml(s)}</code>`).join(", ") : "none";
  const defaultActor = escapeHtml((details.clientName || details.clientDomain || "mcp-client").slice(0, 60));

  return `
<h1>Connect ${name} to HQ?</h1>
<p>${origin} Access redirects to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${details.redirectIsLoopback ? '<p class="warn"><strong>Loopback redirect:</strong> this sends access to a local app on your computer. Continue only if you just started connecting from it.</p>' : ""}
<p class="muted">Requested scopes: ${scopes}</p>
<p class="muted">HQ never stores raw secrets${privateList ? ` or ${privateList} notes` : ""}. Standing rule edits from agents start as proposals.</p>
${message ? `<p class="warn">${escapeHtml(message)}</p>` : ""}
<form method="post">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <input type="hidden" name="allow_write_present" value="1">
  <label>Actor label (for audit log)
    <input type="text" name="actor" value="${defaultActor}" maxlength="60">
  </label>
  <label class="check">
    <input type="checkbox" name="allow_write" value="1" checked>
    <span>Allow writes (<code>hq:write</code>) — uncheck for read-only</span>
  </label>
  <label class="check">
    <input type="checkbox" name="allow_artifacts" value="1" checked>
    <span>Allow artifact publishing &amp; upload tickets (<code>artifacts:publish</code>)</span>
  </label>
  <label>Owner password
    <input type="password" name="password" autocomplete="current-password" required>
  </label>
  <div class="actions">
    <button name="decision" value="approve">Allow</button>
    <button name="decision" value="deny" formnovalidate>Deny</button>
  </div>
</form>`;
}

export async function handleAuthorize(request, env) {
  const oauth = env?.OAUTH_PROVIDER;
  if (!oauth) {
    return htmlResponse(renderConsentHtml("Unavailable", "<p class=\"warn\">OAuth provider is not initialized.</p>"), 503, CSP_AUTHORIZE);
  }
  try {
    if (request.method === "GET") {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return htmlResponse(renderConsentHtml("Allow access", consentBody(details, consent.handle, "", resolveHqConfig(env).forbiddenPathPrefixes)), 200, CSP_AUTHORIZE, consent.headers);
    }
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    const verdict = await checkOwnerPassword(env, String(form.get("password") ?? ""));
    if (verdict === "unconfigured") {
      return htmlResponse(renderConsentHtml("Not configured", "<p class=\"warn\">OWNER_PASSWORD is not configured on this Worker.</p>"), 503, CSP_AUTHORIZE);
    }
    if (verdict === "locked") {
      const denied = await oauth.denyConsent(request, handle, { description: "too many wrong passwords" });
      return new Response(null, { status: 302, headers: denied.headers });
    }
    if (verdict === "wrong") {
      const actorVal = escapeHtml(String(form.get("actor") ?? "").slice(0, 60));
      const writeChecked = form.get("allow_write_present") ? Boolean(form.get("allow_write")) : true;
      const artChecked = Boolean(form.get("allow_artifacts"));
      return htmlResponse(
        renderConsentHtml(
          "Wrong password",
          `<h1>Wrong password</h1>
<p class="warn">That owner password didn't match. Try again.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <input type="hidden" name="allow_write_present" value="1">
  <label>Actor label (for audit log)<input type="text" name="actor" value="${actorVal}" maxlength="60"></label>
  <label class="check"><input type="checkbox" name="allow_write" value="1"${writeChecked ? " checked" : ""}><span>Allow writes (<code>hq:write</code>) — uncheck for read-only</span></label>
  <label class="check"><input type="checkbox" name="allow_artifacts" value="1"${artChecked ? " checked" : ""}><span>Allow artifact publishing &amp; upload tickets (<code>artifacts:publish</code>)</span></label>
  <label>Owner password<input type="password" name="password" autocomplete="current-password" required></label>
  <div class="actions">
    <button name="decision" value="approve">Allow</button>
    <button name="decision" value="deny" formnovalidate>Deny</button>
  </div>
</form>`,
        ),
        401,
        CSP_AUTHORIZE,
      );
    }

    const approved = await oauth.approveConsent(request, handle);
    const actorRaw = String(form.get("actor") ?? "").trim().slice(0, 60);
    const actor = actorRaw || approved.request.clientId.slice(0, 60) || "mcp-client";
    const allowWrite = form.get("allow_write_present") ? Boolean(form.get("allow_write")) : true;
    const requested = Array.isArray(approved.request.scope) ? approved.request.scope : [];
    const allowArtifacts = form.get("allow_write_present")
      ? Boolean(form.get("allow_artifacts"))
      : requested.includes("artifacts:publish");
    const scopeSet = new Set(requested.length > 0 ? requested : ["hq:read"]);
    scopeSet.add("hq:read");
    if (allowWrite) scopeSet.add("hq:write");
    else scopeSet.delete("hq:write");
    if (allowArtifacts) scopeSet.add("artifacts:publish");
    else scopeSet.delete("artifacts:publish");
    const scopes = [...scopeSet];

    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: "owner",
      metadata: { label: actor, allowWrite, allowArtifacts },
      scope: scopes,
      props: { userId: "owner", actor, clientId: approved.request.clientId, scopes, allowWrite, allowArtifacts },
    });
    approved.headers.set("Location", redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return Response.redirect(error.redirectTo, 302);
    }
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const message = error instanceof AuthorizationError ? error.description : "This app could not be verified.";
      return htmlResponse(
        renderConsentHtml("Can't continue", `<h1>Can't continue</h1><p class="warn">${escapeHtml(message ?? "Start again from your MCP client.")}</p>`),
        400,
        CSP_AUTHORIZE,
      );
    }
    throw error;
  }
}
