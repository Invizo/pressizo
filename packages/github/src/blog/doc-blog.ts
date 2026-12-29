import { randomUUID } from "node:crypto";
import { record } from "@studio/core/activity/record";
import type { Db } from "@studio/core/db/client";
import { media, posts } from "@studio/core/db/schema";
import { readableDoc } from "@studio/core/docs/docs";
import { lookupFrom } from "@studio/core/docs/as-text";
import { docToMarkdown, type PostChange } from "@studio/core/docs/markdown";
import { docNotFound } from "@studio/core/docs/messages";
import { docNames } from "@studio/core/docs/names";
import { refsIn, type DocJson } from "@studio/core/docs/schema";
import { addAtEnd } from "@studio/core/docs/steps";
import { blogAddressOf } from "@studio/core/media/blog-address";
import { inAppScope, type GuardSession } from "@studio/core/rbac/authorize";
import { getSiteProfile } from "@studio/core/site/store";
import { eq, inArray } from "drizzle-orm";
import type { Failure } from "../deps";
import { blogNow, createPost, logFields, type BlogActor, type BlogDeps } from "./create";

async function postText(db: Db, session: GuardSession, body: DocJson, app: string) {
  const refs = refsIn(body);
  const [names, site, files] = await Promise.all([
    docNames(db, session, refs),
    getSiteProfile(db),
    refs.media.length ? db.select().from(media).where(inArray(media.id, refs.media)) : [],
  ]);
  const picture = (id: string) => {
    const file = files.find((f) => f.id === id);
    // A file of another app has its place in the folder of that app, where this post cannot show it.
    if (!file || file.deletedAt || (file.appSlug !== null && file.appSlug !== app)) return null;
    return blogAddressOf(site, file)?.replaceAll("{app}", app) ?? null;
  };
  return docToMarkdown(body, { for: "post", names: lookupFrom(names), picture });
}

/** What a post cannot have as it is in the doc, for the message before the draft is made. */
export async function docToPostChanges(
  db: Db,
  session: GuardSession,
  docId: string,
  app: string,
): Promise<{ ok: true; changed: PostChange[] } | Failure> {
  const doc = await readableDoc(db, session, docId);
  if (!doc) return docNotFound();
  if (!inAppScope(session, app)) return { ok: true, changed: [] };
  return { ok: true, changed: (await postText(db, session, doc.body as DocJson, app)).changed };
}

/** Makes a hidden blog post with the title and the text of a doc. The doc then shows the post at its end. */
export async function convertDocToBlog(
  deps: BlogDeps,
  session: GuardSession,
  actor: BlogActor,
  docId: string,
  input: { app: string },
): Promise<{ ok: true; id: string; /** False for a locked doc. */ shown: boolean } | Failure> {
  const doc = await readableDoc(deps.db, session, docId);
  if (!doc) return docNotFound();
  const created = await createPost(deps, session, actor, { app: input.app, title: doc.title });
  if (!created.ok) return created;
  const { markdown } = await postText(deps.db, session, doc.body as DocJson, input.app);
  await deps.db
    .update(posts)
    .set({ body: markdown ? `${markdown}\n` : "" })
    .where(eq(posts.id, created.id));
  await record(deps.db, {
    ...logFields(actor),
    action: "doc.to_post",
    targetType: "doc",
    targetId: doc.privateTo ? null : doc.id,
    targetLabel: doc.privateTo ? "A private doc" : doc.title || "Untitled",
    appSlug: input.app,
    details: { post: created.id },
  });
  const block = {
    type: "postLink",
    attrs: { id: randomUUID().replaceAll("-", "").slice(0, 10), kind: "blog", post: created.id },
  };
  return {
    ok: true,
    id: created.id,
    shown: (await addAtEnd(deps.db, session, docId, [block], { now: blogNow(deps) })).ok,
  };
}
