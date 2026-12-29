import type { Permission } from "../rbac/permissions";

/** Any of these opens the Calendar. What stands in it is decided for each kind of item. */
export const CALENDAR_PERMISSIONS = [
  "blog.view",
  "social.draft",
  "social.schedule",
  "social.approve",
  "social.accounts",
] as const satisfies readonly Permission[];
