// Everything a deployment's own tests may import: `import { ... } from "homeroom/testing"`.
//
// Lets a repo that installs Homeroom run its portals and its real config against the installed core.
// Test code only. Never import this from a Worker.

export { getArtifactHtml, getArtifactMeta, listArtifacts } from "../src/artifacts.js";
export { clearJwksCache } from "../src/auth.js";
export { createHqHandler } from "../src/index.js";
export { buildHqMcpServer, requestServer } from "../src/mcp.js";
export * from "../src/portal.js";
export { defaultPinnedShortcuts, enabledPortals, setPortals } from "../src/portals/registry.js";
export { VERSION } from "../src/version.js";
export * from "./helpers.mjs";
