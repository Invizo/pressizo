import type { AiDeps } from "@studio/core/ai/connection";
import type { AuthDeps } from "@studio/core/auth/deps";
import type { StorageDeps } from "@studio/core/backup/storages";
import type { Db } from "@studio/core/db/client";
import type { MediaDeps } from "@studio/core/media/service";
import type { Permission } from "@studio/core/rbac/permissions";
import { mayRun, type ToolCaller, type ToolRefusal } from "@studio/core/tools/guard";
import type { ActionScope, DataScope, ToolScope } from "@studio/core/tools/scopes";
import type { PostDeps } from "@studio/github/blog/save";
import type { AccountDeps } from "@studio/networks/accounts/types";
import type { PublishDeps } from "@studio/networks/publishing/types";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ZONE_NOT_CHOSEN } from "@studio/core/workspace/time-zone";

/** What the operations need from the process around them. The web app builds it; tests pass their own. */
export type StudioDeps = {
  db: Db;
  auth: AuthDeps;
  timeZone: string;
  /** True until an Owner has chosen the time zone: posts cannot be given a time then. */
  zoneMissing?: boolean;
  appUrl: string;
  media: () => MediaDeps;
  accounts: () => Promise<AccountDeps>;
  publishing: () => Promise<PublishDeps>;
  /** Saving to GitHub, or null while the GitHub App is not set up. */
  posts: () => Promise<PostDeps | null>;
  ai: () => Pick<AiDeps, "db" | "envModel">;
  /** The backup storages and the folder on this server. */
  backup: () => Promise<StorageDeps & { dir: string }>;
  now: () => Date;
};

export type Actor = { memberId: string; email: string; name: string; ip: string | null };

export type OperationContext = {
  caller: ToolCaller;
  /** The member with what this tool may not do already taken away. Pass it to the services. */
  session: ToolCaller["session"];
  /** The acting member, always as themselves. */
  actor: Actor;
  studio: StudioDeps;
};

type Shape = z.ZodObject;
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type Area =
  | "studio"
  | "blog"
  | "social"
  | "plan"
  | "docs"
  | "tables"
  | "tasks"
  | "files"
  | "accounts"
  // Only the assistant has something in these.
  | "my_account"
  | "team"
  | "workspace"
  | "connections"
  | "github"
  | "backup";

export type Operation<I extends Shape = Shape, O extends Shape = Shape> = {
  /** The tool's name over MCP and the operationId in the API description: list_posts. */
  name: string;
  title: string;
  /** What it does and what to know before calling it, in a few short sentences. */
  description: string;
  area: Area;
  /** What it does: reading, changing drafts, or changing what the public sees. */
  scope: ActionScope;
  /** Set for content with a scope of its own, which is then needed too (tools/scopes.ts). */
  data?: DataScope;
  /**
   * Set for what only the assistant does, where the member sees each change before it happens and applies it: what they
   * keep for themselves, and the people and settings of the workspace. Connected tools do not know these.
   */
  only?: "assistant";
  /** Any one of these; null for what every member may do. */
  permissions: readonly [Permission, ...Permission[]] | null;
  /** Below /api/v1. `{id}` parts are fields of the input; the rest comes from the query (GET) or the JSON body. */
  http: { method: HttpMethod; path: string };
  marks: {
    /** It can remove or replace something that is hard to get back. */
    destructive: boolean;
    /** The public can see the result: the site or a social network. */
    public: boolean;
    /** Somebody gets into the Studio, stays out of it, or may do other things in it. */
    access?: boolean;
  };
  input: I;
  /**
   * What comes back. For an operation that changes something it is also what a repeat key keeps for a day, so it
   * holds IDs, states, times and messages, never the text of a post.
   */
  output: O;
  run: (ctx: OperationContext, input: z.output<I>) => Promise<z.input<O>>;
};

/** Keeps the types of one entry and lets entries of different shapes live in one list. */
export function operation<I extends Shape, O extends Shape>(entry: Operation<I, O>): Operation {
  return entry as unknown as Operation;
}

export type Problem = { message: string; field?: string; network?: string };

/** A call that could not be done, in the words of the Studio. Services' refusals become this through `unwrap`. */
export class OperationError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problems: Problem[] | undefined;
  /** For `insufficient_scope`. */
  readonly scope: ToolScope | undefined;
  constructor(
    status: number,
    code: string,
    message: string,
    more: { problems?: Problem[]; scope?: ToolScope } = {},
  ) {
    super(message);
    this.name = "OperationError";
    this.status = status;
    this.code = code;
    this.problems = more.problems;
    this.scope = more.scope;
  }
}

type ServiceFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
  problems?: readonly { message: string; field?: string; network?: string }[];
};

/** Returns a service's success, or throws its refusal with the same status, code and message. */
export function unwrap<R extends { ok: true } | ServiceFailure>(result: R): Extract<R, { ok: true }> {
  if (result.ok) return result as Extract<R, { ok: true }>;
  const refused = result as ServiceFailure;
  throw new OperationError(refused.status, refused.code, refused.message, {
    problems: refused.problems?.map(({ message, field, network }) => ({
      message,
      ...(field ? { field } : {}),
      ...(network ? { network } : {}),
    })),
  });
}

export const notFound = (what: string) => new OperationError(404, "not_found", `${what} was not found.`);

/** For an operation that only sometimes changes what the public sees: asks for the publish scope at that point. */
export function requirePublish(ctx: OperationContext, permission: Permission | null = null): void {
  const refusal: ToolRefusal | null = mayRun(ctx.caller, {
    name: "publish",
    scope: "publish",
    permissions: permission ? [permission] : null,
  });
  if (refusal)
    throw new OperationError(refusal.status, refusal.code, refusal.message, { scope: refusal.scope });
}

/** Saving to GitHub, or the Studio's own message when the GitHub App is not set up. */
export async function postDepsOf(ctx: OperationContext): Promise<PostDeps> {
  const deps = await ctx.studio.posts();
  if (!deps) {
    const { GITHUB_MESSAGES } = await import("@studio/github/messages");
    throw new OperationError(503, "github_not_configured", GITHUB_MESSAGES.notConfigured);
  }
  return deps;
}

// Revisions

/** Changes with every save, autosave and change of state. Reading gives it, changing asks for it. */
export function revisionOf(row: {
  status?: string | null;
  updatedAt: Date;
  autosavedAt?: Date | null;
  /** Of a doc, which several people can change within the same moment. */
  version?: number;
}): string {
  return createHash("sha256")
    .update(
      [
        row.status ?? "",
        row.updatedAt.toISOString(),
        row.autosavedAt?.toISOString() ?? "",
        ...(row.version === undefined ? [] : [row.version]),
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 16);
}

export const CONFLICT_MESSAGE =
  "This was changed since you read it, so nothing was overwritten. Read it again, then send your change with the new revision.";

export function requireRevision(row: Parameters<typeof revisionOf>[0], given: string): void {
  if (revisionOf(row) !== given) throw new OperationError(409, "conflict", CONFLICT_MESSAGE);
}

export const revisionField = z
  .string()
  .describe("The revision from the last read. A newer item is not overwritten.");

// Lists in pages

export const MAX_PAGE = 100;
export const pageInput = {
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(50).describe("How many items, at most 100."),
  cursor: z.string().max(400).optional().describe("From the last answer's nextCursor, for the next page."),
};
export const pageOutput = {
  nextCursor: z.string().nullable().describe("Pass it as cursor for the next page. null: there are no more."),
};

/**
 * One page of a list. `keyOf` must give a value that never changes for an item and sorts it: its creation time and ID.
 * Newest first by default. The cursor names the last item seen, so an item added meanwhile moves nothing.
 */
export function pageOf<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  { limit, cursor }: { limit: number; cursor?: string | undefined },
  order: "newest" | "oldest" = "newest",
): { items: T[]; nextCursor: string | null } {
  const sign = order === "newest" ? -1 : 1;
  const compare = (a: string, b: string) => (a === b ? 0 : a < b ? -sign : sign) * 1;
  let after: string | null = null;
  if (cursor !== undefined) {
    after = Buffer.from(cursor, "base64url").toString("utf8");
    if (!after || Buffer.from(after, "utf8").toString("base64url") !== cursor)
      throw new OperationError(400, "invalid_input", "The cursor is not one of ours.", {
        problems: [{ field: "cursor", message: "Use nextCursor from the last answer." }],
      });
  }
  const sorted = [...items].sort((a, b) => compare(keyOf(a), keyOf(b)));
  const rest = after === null ? sorted : sorted.filter((item) => compare(keyOf(item), after) > 0);
  const page = rest.slice(0, limit);
  return {
    items: page,
    nextCursor: rest.length > limit ? Buffer.from(keyOf(page.at(-1)!), "utf8").toString("base64url") : null,
  };
}

/** The usual page key. */
export const createdKey = (row: { createdAt: Date; id: string }): string =>
  `${row.createdAt.toISOString()}|${row.id}`;

// Fields used in many places

export const idField = (what: string) => z.uuid().describe(`The ID of ${what}.`);
export const time = z.string().describe("UTC, ISO 8601.");
export const iso = (date: Date): string => date.toISOString();
export const isoOrNull = (date: Date | null | undefined): string | null => date?.toISOString() ?? null;

/** For operations that give a post a time. */
export function requireZone(ctx: OperationContext): void {
  if (ctx.studio.zoneMissing)
    throw new OperationError(ZONE_NOT_CHOSEN.status, ZONE_NOT_CHOSEN.code, ZONE_NOT_CHOSEN.message);
}
