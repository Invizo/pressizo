import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { addSteps, docNews } from "@studio/core/docs/steps";
import {
  docAnswer,
  docOptions,
  readDocBody,
  textOf,
  wholeNumber,
  type DocContext,
} from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** What happened since a version, and who is there. Query: since, client, anchor, head. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const query = new URL(request.url).searchParams;
  const number = (name: string) => (query.has(name) ? wholeNumber(Number(query.get(name))) : null);
  return docAnswer(
    await docNews(db(), guard.session, (await context.params).id, {
      since: number("since") ?? 0,
      client: query.get("client"),
      anchor: number("anchor"),
      head: number("head"),
    }),
  );
}

/** Body: { version, steps, client }. 409 `behind` brings the steps that come first. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readDocBody(request);
  const sent = {
    version: wholeNumber(body.version) ?? -1,
    steps: Array.isArray(body.steps) ? body.steps : [],
    client: textOf(body.client) ?? "",
  };
  return docAnswer(await addSteps(db(), guard.session, (await context.params).id, sent, docOptions(request)));
}
