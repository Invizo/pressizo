import { and, eq, inArray, isNull } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { updatedDate } from "@studio/core/blog/updated";
import { apps, postRevisions, posts, settings } from "@studio/core/db/schema";
import { postFolder, SLUG_PATTERN, type SiteProfile } from "@studio/core/site/profile";
import { GithubError, type DirEntry, type GithubApi } from "./api";
import { getConnection } from "./connection";
import { githubApi, fail, now, type Failure, type GithubActor, type GithubDeps } from "./deps";
import { refreshApps, type RefreshResult } from "./discovery";
import { columnsOf, parsePost } from "./frontmatter";
import { connectedSite } from "./site";

const HISTORY_LIMIT = 30;

export const IMPORT_STATUS_KEY = "github.import_status";
export type ImportStatus = {
  checkedAt: string;
  imported: number;
  updated: number;
  removed: number;
  skipped: { path: string; reason: string }[];
};

export async function getImportStatus(db: GithubDeps["db"]): Promise<ImportStatus | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, IMPORT_STATUS_KEY));
  return (row?.value as ImportStatus | undefined) ?? null;
}

export type ImportOptions = {
  /** Read files again that did not change, and let posts of sections that are gone leave: the setup changed. */
  readAgain?: boolean;
};

const NOT_READ = {
  name: "The file name is not a plain lowercase name with hyphens.",
  section: "This is the page of the whole section, not a post.",
  folder: "This is a folder. The Studio reads posts that are one file each.",
  kind: "The Studio reads Markdown files that end in .md. This is another kind of file.",
} as const;

/** What an entry of a blog folder is: a post, something to tell the member about, or a file nobody expects here. */
export function postInFolder(
  entry: Pick<DirEntry, "name" | "type">,
): { slug: string } | { reason: string } | null {
  if (entry.name.startsWith(".")) return null;
  if (entry.type === "dir") return { reason: NOT_READ.folder };
  if (/^_index\.\w+$/.test(entry.name)) return { reason: NOT_READ.section };
  if (/\.(mdx|markdown|mdoc|adoc|rst|org)$/i.test(entry.name)) return { reason: NOT_READ.kind };
  if (!entry.name.endsWith(".md")) return null;
  const slug = entry.name.slice(0, -".md".length);
  return SLUG_PATTERN.test(slug) ? { slug } : { reason: NOT_READ.name };
}

type Counters = { imported: number; updated: number; removed: number; skipped: ImportStatus["skipped"] };

/**
 * Reads every post in the connected branch into the Studio's posts table, with its Git history.
 * A post the Studio did not create is added with the author of its first commit. A post whose file changed
 * on GitHub takes the new text, title and visibility but keeps its Studio-only fields and any unsaved editor
 * text (a save then reports the conflict). A post whose file was deleted on GitHub leaves the list.
 */
export async function importPosts(
  deps: GithubDeps,
  head?: string,
  options: ImportOptions = {},
): Promise<({ ok: true } & Counters) | Failure> {
  const connected = await connectedSite(deps.db);
  if (!connected.ok) return connected;
  const { connection, site } = connected;
  const api = githubApi(deps, connection.installationId);
  const { owner, repo } = connection;
  const counters: Counters = { imported: 0, updated: 0, removed: 0, skipped: [] };
  try {
    const ref = head ?? (await api.branchHead(owner, repo, connection.branch));
    const known = await deps.db.select({ slug: apps.slug, inSite: apps.inSite }).from(apps);
    if (options.readAgain)
      for (const app of known.filter((a) => !a.inSite)) await removeGone(deps, app.slug, new Set(), counters);
    for (const { slug: app } of known.filter((a) => a.inSite)) {
      const entries = await api.listDirectory(owner, repo, postFolder(site, app), ref);
      if (entries === null && (await folderMissingForSure(api, owner, repo, ref))) {
        await removeGone(deps, app, new Set(), counters);
        continue;
      }
      const seen = new Set<string>();
      for (const entry of entries ?? []) {
        const found = postInFolder(entry);
        if (!found) continue;
        if ("reason" in found) {
          counters.skipped.push({ path: entry.path, reason: found.reason });
          continue;
        }
        const { slug } = found;
        seen.add(slug);
        await importOne(
          deps,
          api,
          { owner, repo, ref, app, slug, path: entry.path, sha: entry.sha, site },
          counters,
          options.readAgain ?? false,
        );
      }
      await removeGone(deps, app, seen, counters);
    }
    await saveImportStatus(deps, counters);
    return { ok: true, ...counters };
  } catch (error) {
    if (error instanceof GithubError && (error.status === 404 || error.status === 401))
      return fail(404, "github_gone", "GitHub could not find the repository or branch.");
    return fail(502, "github_failed", "GitHub did not answer. Posts were not refreshed.");
  }
}

/** A missing blog folder is normal for a new app; a missing repository is not. */
async function folderMissingForSure(
  api: GithubApi,
  owner: string,
  repo: string,
  ref: string,
): Promise<boolean> {
  return (await api.listDirectory(owner, repo, "", ref)) !== null;
}

type Source = {
  owner: string;
  repo: string;
  ref: string;
  app: string;
  slug: string;
  path: string;
  sha: string;
  site: SiteProfile;
};

async function importOne(
  deps: GithubDeps,
  api: GithubApi,
  s: Source,
  counters: Counters,
  readAgain: boolean,
): Promise<void> {
  const [existing] = await deps.db
    .select()
    .from(posts)
    .where(and(eq(posts.appSlug, s.app), eq(posts.slug, s.slug), isNull(posts.deletedAt)));
  if (existing && existing.fileSha === s.sha && !readAgain) return;

  const file = await api.getFile(s.owner, s.repo, s.path, s.ref);
  if (!file) return;
  const parsed = parsePost(file.text, s.site);
  if (!parsed.ok) {
    counters.skipped.push({ path: s.path, reason: parsed.errors.join(" ") });
    return;
  }
  const history = await api.history(s.owner, s.repo, s.path, s.ref, HISTORY_LIMIT);
  const p = parsed.post;
  const fileFields = {
    ...columnsOf(parsed),
    fileSha: file.sha,
    lastCommitSha: history[0]?.sha ?? null,
    lastError: null,
    updatedAt: now(deps),
  };

  let postId: string;
  if (!existing) {
    const [row] = await deps.db
      .insert(posts)
      .values({
        appSlug: s.app,
        slug: s.slug,
        ...fileFields,
        status: p.draft ? "hidden" : "visible",
        authorName: history.at(-1)?.authorName ?? "",
      })
      .returning({ id: posts.id });
    postId = row!.id;
    counters.imported++;
  } else {
    // A draft file never demotes a post waiting for review or a schedule; a published file always shows as visible.
    const keep = !p.draft ? false : ["in_review", "scheduled", "failed"].includes(existing.status);
    const status = keep ? existing.status : p.draft ? "hidden" : "visible";
    await deps.db
      .update(posts)
      .set({
        ...fileFields,
        status,
        ...updatedDate(existing, { ...fileFields, status }, fileFields.updatedAt),
      })
      .where(eq(posts.id, existing.id));
    postId = existing.id;
    counters.updated++;
  }
  if (history.length > 0) {
    await deps.db
      .insert(postRevisions)
      .values(
        history.map((c) => ({
          postId,
          commitSha: c.sha,
          message: c.message.split("\n")[0]!.slice(0, 300),
          authorName: c.authorName,
          authorEmail: c.authorEmail,
          committedAt: new Date(c.date),
        })),
      )
      .onConflictDoNothing();
  }
}

async function removeGone(
  deps: GithubDeps,
  app: string,
  seen: Set<string>,
  counters: Counters,
): Promise<void> {
  const known = await deps.db
    .select({ id: posts.id, slug: posts.slug, fileSha: posts.fileSha })
    .from(posts)
    .where(and(eq(posts.appSlug, app), isNull(posts.deletedAt)));
  const gone = known.filter((k) => k.fileSha !== null && !seen.has(k.slug)).map((k) => k.id);
  if (gone.length === 0) return;
  await deps.db
    .update(posts)
    .set({ deletedAt: now(deps), updatedAt: now(deps) })
    .where(inArray(posts.id, gone));
  counters.removed += gone.length;
}

async function saveImportStatus(deps: GithubDeps, c: Counters): Promise<void> {
  const value: ImportStatus = { checkedAt: now(deps).toISOString(), ...c, skipped: c.skipped.slice(0, 50) };
  await deps.db
    .insert(settings)
    .values({ key: IMPORT_STATUS_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now(deps) } });
}

export type SyncResult =
  | ({ ok: true } & Counters & {
        apps: Extract<RefreshResult, { ok: true }> | null;
        appsError: string | null;
      })
  | Failure;

/**
 * What runs on connect, on "Refresh apps" and on a push to the connected branch: the app list first (a new app
 * has to exist before its posts can be filed), then the posts, both read at the same commit.
 */
export async function syncRepository(
  deps: GithubDeps,
  actor: GithubActor | null,
  options: ImportOptions = {},
): Promise<SyncResult> {
  const connection = await getConnection(deps.db);
  if (!connection) return fail(404, "not_connected", "No repository is connected.");
  if (connection.status === "disconnected")
    return fail(409, "disconnected", connection.lastError ?? "GitHub is disconnected.");
  const api = githubApi(deps, connection.installationId);
  let head: string;
  try {
    head = await api.branchHead(connection.owner, connection.repo, connection.branch);
  } catch {
    return fail(502, "github_failed", "GitHub did not answer. Nothing was refreshed.");
  }
  const refreshed = await refreshApps(deps, actor, head);
  if (!refreshed.ok && refreshed.code === "site_not_set_up") return refreshed;
  const imported = await importPosts(deps, head, options);
  if (!imported.ok) return imported;
  if (imported.imported || imported.updated || imported.removed) {
    await record(deps.db, {
      action: "github.posts_imported",
      memberId: actor?.memberId ?? null,
      actorEmail: actor?.email ?? null,
      actorName: actor?.name ?? null,
      ip: actor?.ip ?? null,
      details: { imported: imported.imported, updated: imported.updated, removed: imported.removed },
    });
  }
  return {
    ...imported,
    apps: refreshed.ok ? refreshed : null,
    appsError: refreshed.ok ? null : refreshed.message,
  };
}
