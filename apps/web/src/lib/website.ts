import { proxyTrust } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { createDb } from "@studio/core/db/client";
import { newWebsiteState, type WebsiteDeps } from "@studio/core/website/guard";
import { UsageMeter } from "@studio/core/website/usage";
import { mediaDeps } from "./media";

const CONNECTIONS = 4;
const STATEMENT_MS = 3_000;

type Shared = { studioWebsite?: Pick<WebsiteDeps, "db" | "state"> };

/**
 * What websites need from this process: four connections of their own and one set of counts. Next may load this file once
 * for each route, and three sets of limits would be three times the limit, so both live on the process.
 */
export function websiteDeps(): WebsiteDeps {
  const cfg = config();
  const shared = globalThis as Shared;
  if (!shared.studioWebsite) {
    const { db } = createDb(cfg.DATABASE_URL, CONNECTIONS, { statementMs: STATEMENT_MS });
    shared.studioWebsite = { db, state: newWebsiteState(new UsageMeter(db)) };
  }
  return {
    ...shared.studioWebsite,
    store: mediaDeps().store,
    secret: cfg.AUTH_SECRET,
    appUrl: cfg.APP_URL,
    trustProxy: proxyTrust(cfg),
    startZone: cfg.WORKSPACE_TIME_ZONE,
  };
}
