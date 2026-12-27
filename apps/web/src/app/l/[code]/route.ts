import { countClick, isPersonsBrowser, shortLinkTarget } from "@studio/core/links/short-links";
import { logger } from "@studio/core/logging/logger";
import { authDeps } from "../../../lib/auth";

export const dynamic = "force-dynamic";

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex",
  // The visited website learns that the reader came from this Studio's address, and no more.
  "referrer-policy": "origin",
};

/**
 * Public: readers of a published post open this. It leads only to an address that a member put in a post, and counts
 * the click without keeping anything about the reader. A count that fails never keeps the reader from the page.
 */
async function open(code: string, count: (linkId: string) => Promise<void>): Promise<Response> {
  const { db } = authDeps();
  const link = await shortLinkTarget(db, code);
  if (!link)
    return new Response("This link does not exist.", {
      status: 404,
      headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
    });
  try {
    await count(link.id);
  } catch (error) {
    logger().warn({ event: "short_link.count_failed", err: error }, "a click was not counted");
  }
  return new Response(null, { status: 302, headers: { ...HEADERS, location: link.target } });
}

type Context = { params: Promise<{ code: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  return open((await context.params).code, async (linkId) => {
    if (isPersonsBrowser(request.headers.get("user-agent")))
      await countClick(authDeps().db, linkId, new Date());
  });
}

/** A program that only asks whether the address exists. Not a click. */
export async function HEAD(_request: Request, context: Context): Promise<Response> {
  const answer = await open((await context.params).code, async () => {});
  return new Response(null, { status: answer.status, headers: answer.headers });
}
