import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import type { KeyDeps } from "@studio/core/website/keys";

/** Making, listing and ending keys is the Studio's own work, on the Studio's connections. */
export const keyDeps = (): KeyDeps => ({
  db: db(),
  secret: config().AUTH_SECRET,
  appUrl: config().APP_URL,
});
