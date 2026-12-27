// The one place HQ reads its version from: package.json.

import pkg from "../package.json" with { type: "json" };

export const VERSION = pkg.version;
