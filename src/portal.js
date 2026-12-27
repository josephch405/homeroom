// Everything a portal may import from core: `import { ... } from "homeroom/portal"`.
//
// This list is a promise. Removing or changing one of these is a breaking release; anything else in
// src/ can change at any time. Add to it when a portal needs something new.

export { getArtifactData, publishArtifact } from "./artifacts.js";
export { requireWidgetAuth } from "./auth.js";
export { resolveHqConfig } from "./config.js";
export { HqValidationError } from "./core/guard.js";
export { createHqService } from "./core/service.js";
export {
  CSP_HUB,
  CSP_STATIC_SNAPSHOT,
  htmlResponse,
  jsonResponse,
  sha256Hex,
  textResponse,
  withSecurityHeaders,
} from "./security.js";
export { FAVICON_LINK_TAG } from "./ui/favicon.js";
export { buildArtifactTopBarStyle, injectHqHomeChrome, renderArtifactTopBar } from "./ui/pins.js";
