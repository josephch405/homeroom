// Cloudflare Worker entrypoint for HQ.
// Wraps createHqHandler (Access-protected UI + portal pages + /api/v1/*) inside
// @cloudflare/workers-oauth-provider so /mcp, /authorize, /oauth/*, and /.well-known/* run
// full OAuth 2.1 + PKCE + DCR + Client ID Metadata Documents (CIMD).

import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { handleAuthorize } from "./authorize.js";
import { createHqHandler } from "./index.js";
import { mcpApiHandler } from "./mcp.js";
import { baseUrl } from "./security.js";

const hqHandler = createHqHandler();

const defaultHandler = {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === "/authorize") {
      return handleAuthorize(request, env);
    }
    return hqHandler(request, env, ctx);
  },
};

const providers = new Map();

function getProvider(base) {
  const cached = providers.get(base);
  if (cached) return cached;
  const provider = new OAuthProvider({
    apiRoute: "/mcp",
    apiHandler: mcpApiHandler,
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: ["hq:read", "hq:write", "artifacts:publish", "offline_access"],
    requiredScopes: ["hq:read", "hq:write"],
    resourceMetadata: { resource: `${base}/mcp`, authorization_servers: [base] },
    accessTokenTTL: 3600,
    refreshTokenIdleTTL: 60 * 60 * 24 * 90,
  });
  providers.set(base, provider);
  return provider;
}

export default {
  fetch(request, env, ctx) {
    return getProvider(baseUrl(env, request)).fetch(request, env, ctx);
  },
};
