import { appTermsOf } from "@studio/core/apps/terms";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { listAuthors } from "@studio/core/blog/author";
import { rulesFor } from "@studio/core/blog/checks";
import { editorState, lockedForReview } from "@studio/core/blog/draft";
import { getAppName, getPost, listBlogApps } from "@studio/core/blog/list";
import { reachesSite } from "@studio/core/blog/site";
import { sitesFor } from "@studio/core/blog/sites";
import { formatInZone } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { mediaView } from "@studio/core/media/http";
import { listMedia } from "@studio/core/media/service";
import { aiUse, mayConnectAi, usableKeys } from "@studio/core/ai/connection";
import { coverProvider, readImageModels } from "@studio/core/ai/settings";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { postUrl, viewOf } from "@studio/core/site/profile";
import { getSiteProfile } from "@studio/core/site/store";
import { getConnection } from "@studio/github/connection";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EditorWordsProvider } from "../../../../components/posts/editor-words";
import { PostEditor } from "../../../../components/posts/post-editor";
import { aiDeps } from "../../../../lib/ai";
import { blogText as t } from "../../../../lib/blog-text";
import { guardPage } from "../../../../lib/guard";
import type { Website } from "../../../../lib/post-websites";
import { timeZone } from "../../../../lib/time-zone";

export const metadata: Metadata = { title: "Edit post" };
export const dynamic = "force-dynamic";

type Named = { slug: string; name: string };

/** The websites the editor lists, by name, each with the categories and tags set up for it. */
async function websitesOf(
  main: Named,
  ticked: string[],
  choices: Named[],
  /** Those with a blog the member may write on. Null when the page is only read. */
  withBlog: Named[] | null,
): Promise<Website[]> {
  const named = new Map([main, ...choices].map((a) => [a.slug, a.name]));
  for (const slug of ticked) if (!named.has(slug)) named.set(slug, await getAppName(db(), slug));
  const terms = await appTermsOf(db(), [...named.keys()]);
  const words = (slug: string, kind: "category" | "tag") =>
    (terms.get(slug) ?? []).filter((term) => term.kind === kind).map((term) => term.name);
  return [...named]
    .map(([slug, name]) => ({
      slug,
      name,
      categories: words(slug, "category"),
      tags: words(slug, "tag"),
      blogOff: withBlog !== null && ticked.includes(slug) && !withBlog.some((a) => a.slug === slug),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await guardPage(["blog.view"], "/posts/[id]");
  if (!guard.ok) return <DeniedState what="this post" permission={guard.missing} title={t.deniedTitle} />;
  const session = guard.session;
  const post = await getPost(db(), session, id);
  if (!post) notFound();
  const appName = await getAppName(db(), post.appSlug);
  const perms = effectivePermissions(session);
  const mayWrite = perms.includes("blog.write");
  const locked = lockedForReview(session, post.status);
  const canWrite = mayWrite && !locked;
  const mayUseAi = perms.includes("ai.use");
  const ai = mayUseAi ? await aiUse(aiDeps(), session) : null;
  // Taking a made cover adds it to the files, so it needs that permission too.
  const coverKeys =
    mayUseAi && perms.includes("blog.upload") ? await usableKeys(aiDeps(), session.member.id) : null;
  const coverAi = coverKeys && {
    from: coverProvider(coverKeys, await readImageModels(db())),
    team: coverKeys.team,
    mayConnect: mayConnectAi(session),
  };
  const liveLocked =
    (post.status === "visible" || post.status === "scheduled") && !perms.includes("blog.publish");
  const reachable = canWrite ? await listBlogApps(db(), session.member.appScope) : [];
  const blogApps = liveLocked ? [] : reachable;
  const state = editorState(post);
  // Websites outside the member's reach are counted, never named: not in the page, nor in the data sent with it.
  const { sites, others } = sitesFor(session, state.fields.sites);
  const websites = await websitesOf(
    { slug: post.appSlug, name: appName },
    sites.map((s) => s.app),
    blogApps,
    canWrite ? reachable : null,
  );
  const site = await getSiteProfile(db());
  const branch = (await getConnection(db()))?.branch ?? null;
  // The address the site has, not the one being typed.
  const viewUrl =
    post.status === "visible" && site?.siteUrl && post.slug && reachesSite(site, branch)
      ? postUrl(site, post.appSlug, post.slug)
      : null;
  const { items } = await listMedia(db(), session, {
    app: post.appSlug,
    withShared: true,
    type: "image",
    limit: 200,
  });

  return (
    <EditorWordsProvider inStudio={site?.inStudio === true}>
      <PostEditor
        postId={post.id}
        savedTitle={post.title || t.untitled}
        viewUrl={viewUrl}
        app={{ slug: post.appSlug, name: appName }}
        appChoices={blogApps.some((a) => a.slug === post.appSlug) ? blogApps : []}
        onGithub={post.fileSha !== null}
        csrfToken={csrfTokenFor(session.session.csrfSecret)}
        canWrite={canWrite}
        canTakeBack={mayWrite && locked}
        site={site && viewOf(site)}
        rules={rulesFor(site, post)}
        branch={branch}
        liveLocked={liveLocked}
        postStatus={post.status}
        reviewNote={post.reviewNote}
        read={post.updatedAt.toISOString()}
        canPublish={perms.includes("blog.publish")}
        scheduledLabel={post.scheduledAt ? formatInZone(post.scheduledAt, await timeZone()) : null}
        lastError={post.lastError}
        canDelete={perms.includes("blog.delete")}
        timeZone={await timeZone()}
        initial={{
          fields: { ...state.fields, sites },
          body: state.body,
          autosavedAt: state.autosavedAt ? state.autosavedAt.toISOString() : null,
          hasDraft: state.hasDraft,
        }}
        images={items.map((r) => mediaView(r))}
        websites={{ list: websites, others, canChoose: blogApps.length > 0 }}
        author={{
          id: post.authorId,
          name: post.authorName,
          choices: perms.includes("blog.publish") ? await listAuthors(db(), post.appSlug) : [],
        }}
        canAddCategories={perms.includes("blog.categories")}
        ai={ai}
        coverAi={coverAi}
      />
    </EditorWordsProvider>
  );
}
