import { z } from "zod";
import { OperationError } from "../operation";

const KEY = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f-]{36})$/;

export const badCursor = () =>
  new OperationError(400, "invalid_input", "The cursor is not one of ours.", {
    problems: [{ field: "cursor", message: "Use nextCursor from the last answer." }],
  });

/** The time and ID behind a cursor that `pageOf` made from `createdKey`, for a list the database pages itself. */
export function createdCursor(cursor: string | undefined): { createdAt: string; id: string } | null {
  if (cursor === undefined) return null;
  const match = KEY.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  const [, createdAt = "", id = ""] = match ?? [];
  if (Number.isNaN(Date.parse(createdAt)) || !z.uuid().safeParse(id).success) throw badCursor();
  return { createdAt, id };
}
