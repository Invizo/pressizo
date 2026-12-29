import { neededScopes, TOOL_SCOPES, type ToolScope } from "@studio/core/tools/scopes";
import { CATALOGUE } from "./catalogue";

/** The scopes that do anything for a role: at least one operation asks for the scope and for something the role holds. */
export const reachableScopes = (permissions: readonly string[]): ToolScope[] =>
  TOOL_SCOPES.filter((scope) =>
    CATALOGUE.some(
      (o) => neededScopes(o).includes(scope) && (o.permissions?.some((p) => permissions.includes(p)) ?? true),
    ),
  );
