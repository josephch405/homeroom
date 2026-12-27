// Cloudflare Worker entrypoint for people who run HQ from a clone of this repo.

import { createHomeroom } from "./homeroom.js";
import { portals } from "./portals/index.js";

export default createHomeroom({ portals });
