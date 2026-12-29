import { and, desc, ilike, ne, sql } from "drizzle-orm";
import { listPosts } from "../blog/list";
import type { Db } from "../db/client";
import { socialPosts } from "../db/schema";
import { mayWriteDocs } from "../docs/access";
import { listDocs, searchDocs } from "../docs/docs";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { openSocialPosts, SOCIAL_READERS } from "../rbac/social-posts";
import { searchWork } from "../work/list";
import { taskLink } from "../work/link";

export type Found = {
  kind: "project" | "task" | "doc" | "blog" | "social";
  id: string;
  title: string;
  /** The words around the place that fits, when the title does not have them. */
  excerpt: string;
  href: string;
};

/** Who has something to find. Each part then checks its own permission. */
export const SEARCH_PERMISSIONS = [
  "marketing.tasks",
  "marketing.docs",
  "blog.view",
  ...SOCIAL_READERS,
] as const satisfies readonly Permission[];

const EACH = 5;
/** Social posts looked at before those of other apps are taken out. */
const SCANNED = 60;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The best answers of each part of the Studio, with the member's rights. Without words: what changed last. */
export async function searchStudio(db: Db, session: GuardSession, search: string): Promise<Found[]> {
  const words = search.trim().slice(0, 100);
  const parts = await Promise.all([
    foundWork(db, session, words),
    foundDocs(db, session, words),
    foundPosts(db, session, words),
    foundSocial(db, session, words),
  ]);
  return parts.flat();
}

async function foundWork(db: Db, session: GuardSession, words: string): Promise<Found[]> {
  const found = await searchWork(db, session, words, EACH);
  return [
    ...found.projects.map((p) => ({
      kind: "project" as const,
      id: p.id,
      title: p.name,
      excerpt: "",
      href: `/tasks/projects/${p.id}`,
    })),
    ...found.tasks.map((t) => ({
      kind: "task" as const,
      id: t.id,
      title: t.name,
      excerpt: t.project,
      href: taskLink(t.projectId, t.id),
    })),
  ];
}

async function foundDocs(db: Db, session: GuardSession, words: string): Promise<Found[]> {
  if (!mayWriteDocs(session)) return [];
  const rows = words
    ? await searchDocs(db, session, words, EACH)
    : (await listDocs(db, session))
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, EACH)
        .map((d) => ({ ...d, excerpt: "" }));
  return rows.map((d) => ({
    kind: "doc",
    id: d.id,
    title: d.title || "Untitled",
    excerpt: d.excerpt,
    href: `/docs/${d.id}`,
  }));
}

async function foundPosts(db: Db, session: GuardSession, words: string): Promise<Found[]> {
  if (!effectivePermissions(session).includes("blog.view")) return [];
  const { items } = await listPosts(db, session, { search: words, limit: EACH });
  return items.map((p) => ({
    kind: "blog",
    id: p.id,
    title: p.title || p.slug,
    excerpt: "",
    href: `/posts/${p.id}`,
  }));
}

async function foundSocial(db: Db, session: GuardSession, words: string): Promise<Found[]> {
  const mine = effectivePermissions(session);
  if (!SOCIAL_READERS.some((p) => mine.includes(p))) return [];
  const rows = await db
    .select({ id: socialPosts.id, text: socialPosts.mainText })
    .from(socialPosts)
    .where(
      and(
        ne(sql`trim(${socialPosts.mainText})`, ""),
        words ? ilike(socialPosts.mainText, `%${escapeLike(words)}%`) : undefined,
      ),
    )
    .orderBy(desc(socialPosts.updatedAt))
    .limit(SCANNED);
  const open = await openSocialPosts(
    db,
    session,
    rows.map((r) => r.id),
  );
  return rows
    .filter((r) => open.has(r.id))
    .slice(0, EACH)
    .map((r) => {
      const text = oneLine(r.text);
      const at = words ? text.toLowerCase().indexOf(words.toLowerCase()) : -1;
      return {
        kind: "social" as const,
        id: r.id,
        title: text.slice(0, 80),
        excerpt: at + words.length > 80 ? text.slice(at - 40, at + 100) : "",
        href: `/compose?post=${r.id}`,
      };
    });
}
