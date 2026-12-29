import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { lookAt } from "@studio/core/docs/table/look";
import { addRows, inView, listRows, rowById } from "@studio/core/docs/table/rows";
import { tableGone } from "@studio/core/docs/table/tables";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, textOrNull, type DocContext } from "../../../../../../../lib/docs";
import { guardRequest } from "../../../../../../../lib/guard";
import { today } from "../../../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

const FOUND = 30;

/**
 * The rows of one view, with the columns and views of the table. ?view=, ?q= for words in the name, ?offset= for the
 * next page, ?group= for one column of a board ("" for the rows without a value), ?month=2027-01 for a calendar.
 * With ?find= only the numbers and names of the first rows with these words, without any filter, to choose from.
 */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const query = new URL(request.url).searchParams;
  const find = query.get("find");
  if (find !== null) {
    const all = { filters: [], sort: null, search: find, limit: FOUND, today: await today() };
    const found = await listRows(db(), guard.session, id, all);
    return docAnswer(
      found ? { ok: true, rows: found.rows.map((r) => ({ id: r.id, title: r.title })) } : tableGone(),
    );
  }
  const group = query.get("group");
  const look = await lookAt(db(), guard.session, id, {
    view: query.get("view"),
    search: query.get("q") ?? undefined,
    offset: Number.parseInt(query.get("offset") ?? "0", 10) || 0,
    group: group === null ? undefined : group || null,
    month: query.get("month"),
    today: await today(),
  });
  return docAnswer(look ? { ok: true, ...look } : tableGone());
}

/** Body: { title?, values?, view? }. The row gets what the filters of the view ask for. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request, 60_000);
  const view = { view: textOrNull(body.view), today: await today() };
  const values =
    body.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
  const row = { title: textOf(body.title), values };
  const made = await addRows(db(), guard.session, id, [row], view, docOptions(request));
  if (!made.ok) return docAnswer(made);
  const [found, seen] = await Promise.all([
    rowById(db(), guard.session, made.ids[0]!),
    inView(db(), guard.session, id, made.ids, view),
  ]);
  return docAnswer(
    found ? { ok: true, row: found.row, names: found.names, inView: seen.length > 0 } : tableGone(),
  );
}
