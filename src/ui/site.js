// Per-deployment dashboard chrome (brand text, owner label, privacy footer), derived from src/config.js.
// Kept free of imports so every page renderer can default to DEFAULT_SITE in unit tests.

function plain(text, max) {
  // Values land inside HTML attributes and inline JS string literals, so keep them to plain text.
  return String(text ?? "")
    .replace(/[<>&"'`\\\r\n]/g, "")
    .trim()
    .slice(0, max);
}

function privateNotice(prefixes, verb) {
  const list = (prefixes ?? []).map((p) => `${p}/`).join(", ");
  return list ? `${verb} raw secrets or ${list} notes` : `${verb} raw secrets`;
}

export function siteFromConfig(config) {
  const prefixes = config?.forbiddenPathPrefixes ?? [];
  return Object.freeze({
    title: plain(config?.title, 60) || "HQ",
    ownerName: plain(config?.ownerName, 40) || "the owner",
    ownerShort: plain(config?.ownerShort, 40) || "Owner",
    ownerHandle: plain(config?.ownerHandle, 40).toLowerCase() || "owner",
    privateFolders: Object.freeze(prefixes.map((p) => `${p}/`)),
    // "Never stores raw secrets or journal/ notes" (footer) / "never raw secrets or journal/ notes" (hints)
    privateNotice: privateNotice(prefixes, "Never stores"),
    privateHint: privateNotice(prefixes, "never"),
    artifactLabels: config?.artifactLabels ?? {},
  });
}

export const DEFAULT_SITE = siteFromConfig(null);
