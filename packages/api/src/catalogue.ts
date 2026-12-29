import type { Operation } from "./operation";
import { accountsOperations } from "./operations/accounts";
import { autopilotOperations } from "./operations/autopilot";
import { backupOperations } from "./operations/backup";
import { blogOperations } from "./operations/blog";
import { connectionsOperations } from "./operations/connections";
import { docsOperations } from "./operations/docs";
import { filesOperations } from "./operations/files";
import { githubOperations } from "./operations/github";
import { myAccountOperations } from "./operations/my-account";
import { planOperations } from "./operations/plan";
import { socialOperations } from "./operations/social";
import { studioOperations } from "./operations/studio";
import { tablesOperations } from "./operations/tables";
import { tasksOperations } from "./operations/tasks";
import { teamOperations } from "./operations/team";
import { workspaceOperations } from "./operations/workspace";

/** Everything that can be done without the pages. The assistant has all of it, for what its member may do. */
export const EVERYTHING: readonly Operation[] = [
  ...studioOperations,
  ...blogOperations,
  ...socialOperations,
  ...planOperations,
  ...autopilotOperations,
  ...docsOperations,
  ...tablesOperations,
  ...tasksOperations,
  ...filesOperations,
  ...accountsOperations,
  ...myAccountOperations,
  ...teamOperations,
  ...workspaceOperations,
  ...connectionsOperations,
  ...githubOperations,
  ...backupOperations,
];

/** What a connected tool can call. MCP, the REST API, its description and the documentation come from here. */
export const CATALOGUE: readonly Operation[] = EVERYTHING.filter((o) => o.only !== "assistant");
