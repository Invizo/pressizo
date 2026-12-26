import type { Operation } from "./operation";
import { accountsOperations } from "./operations/accounts";
import { blogOperations } from "./operations/blog";
import { filesOperations } from "./operations/files";
import { planOperations } from "./operations/plan";
import { socialOperations } from "./operations/social";
import { studioOperations } from "./operations/studio";

/** Every operation a connected tool can call. MCP, the REST API, its description and the documentation come from here. */
export const CATALOGUE: readonly Operation[] = [
  ...studioOperations,
  ...blogOperations,
  ...socialOperations,
  ...planOperations,
  ...filesOperations,
  ...accountsOperations,
];
