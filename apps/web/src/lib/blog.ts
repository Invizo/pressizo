import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { db } from "@studio/core/db/client";
import type { BlogDeps } from "@studio/github/blog/create";
import { actorOf } from "@studio/github/blog/create";
import { authDeps } from "./auth";
import { timeZone } from "./time-zone";

export const blogDeps = async (): Promise<BlogDeps> => ({ db: db(), timeZone: await timeZone() });

/** The acting member, always as themselves. */
export const blogActor = (session: ResolvedSession, request: Request) =>
  actorOf(session, clientIp(request.headers, authDeps().trustProxy));

import { mediaDeps } from "./media";
import { githubDeps, studioOnlyDeps } from "./github";
import { keptInStudio } from "@studio/core/site/storage";
import type { PostDeps } from "@studio/github/blog/save";

/** What saving a post needs, or null when posts go to GitHub and the GitHub App is not set up on this server. */
export async function postDeps(): Promise<PostDeps | null> {
  const github = (await keptInStudio(db())) ? studioOnlyDeps() : await githubDeps();
  if (!github) return null;
  return { ...(await blogDeps()), github, store: mediaDeps().store };
}
