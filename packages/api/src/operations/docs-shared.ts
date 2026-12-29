import { DOC_PERMISSION } from "@studio/core/docs/access";
import { readableDoc } from "@studio/core/docs/docs";
import { DOC_MESSAGES } from "@studio/core/docs/messages";
import { DOC_LIMITS } from "@studio/core/docs/schema";
import { z } from "zod";
import { OperationError, type Operation, type OperationContext } from "../operation";

/** What the operations for docs and for tables have in common. */

export const message = z.string().describe("What happened, in words for people.");
export const title = z.string().max(DOC_LIMITS.title).describe("The title, at most 200 characters.");
export const parent = z.uuid().nullable().describe("The ID of the doc it goes into, or null for the top.");
export const opensAt = z.string().describe("Where a person opens it in the Studio.");
export const locked = z.boolean().describe("true: nobody can change it until it is unlocked.");
export const onlyMe = z
  .boolean()
  .describe(
    "true: only the member sees it. Connected tools never get such a doc, the assistant in the Studio does.",
  );

export const DOC_DATA = {
  data: "docs",
  permissions: [DOC_PERMISSION],
} as const satisfies Partial<Operation>;

export const optionsOf = (ctx: OperationContext) => ({ ip: ctx.actor.ip, now: ctx.studio.now() });

export async function docOf(ctx: OperationContext, id: string) {
  const row = await readableDoc(ctx.studio.db, ctx.session, id);
  if (!row) throw new OperationError(404, "not_found", DOC_MESSAGES.notFound);
  return row;
}
