import { and, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { posts } from "@studio/core/db/schema";
import { storeSiteProfile } from "@studio/core/site/store";
import { readProfile, type ProfileProblem } from "@studio/core/site/validate";
import { getConnection } from "./connection";
import { fail, type Failure, type GithubActor, type GithubDeps } from "./deps";
import { syncRepository, type SyncResult } from "./import";

export type PostInWork = { id: string; app: string; title: string };
export type SiteSetupResult =
  { ok: true; synced: SyncResult } | (Failure & { problems?: ProfileProblem[]; posts?: PostInWork[] });

/**
 * Stores the setup of the connected site and reads its posts again. It writes nothing to the repository. Posts of the
 * old folders leave the list, so a post on GitHub that somebody is still working on stops the change.
 */
export async function saveSiteSetup(
  deps: GithubDeps,
  actor: GithubActor,
  input: unknown,
): Promise<SiteSetupResult> {
  const read = readProfile(input);
  if (!read.ok)
    return {
      ...fail(422, "setup_invalid", "Nothing was saved. Correct the marked fields."),
      problems: read.problems,
    };
  const connection = await getConnection(deps.db);
  if (!connection) return fail(404, "not_connected", "Connect the repository first.");

  const inWork = await deps.db.transaction(async (tx) => {
    const found = await tx
      .select({ id: posts.id, app: posts.appSlug, title: posts.title })
      .from(posts)
      .where(
        and(
          isNull(posts.deletedAt),
          isNotNull(posts.fileSha),
          or(
            isNotNull(posts.draftBody),
            isNotNull(posts.draftFields),
            inArray(posts.status, ["in_review", "scheduled"]),
          ),
        ),
      )
      .orderBy(posts.title);
    if (found.length > 0) return found;
    await storeSiteProfile(tx, read.profile, actor.memberId);
    await record(tx, {
      action: "site.setup_changed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip ?? null,
      details: { siteUrl: read.profile.siteUrl, postPath: read.profile.postPath },
    });
    return [];
  });
  if (inWork.length > 0)
    return {
      ...fail(
        409,
        "posts_in_work",
        "Some posts have unsaved text, wait for review or are scheduled. Finish them first, then change the setup.",
      ),
      posts: inWork,
    };
  return { ok: true, synced: await syncRepository(deps, actor, { readAgain: true }) };
}
