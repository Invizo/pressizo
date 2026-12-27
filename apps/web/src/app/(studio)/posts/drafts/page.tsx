import { redirect } from "next/navigation";
import type { PostSearch } from "../../../../components/posts/post-list-page";

export const dynamic = "force-dynamic";

/** Drafts used to have this page of their own. They are a tab of Posts now, so old links open that tab. */
export default async function DraftsPage({ searchParams }: { searchParams: PostSearch }) {
  const { q, app, author, sort, dir } = await searchParams;
  const to = new URLSearchParams({ status: "hidden" });
  for (const [name, value] of Object.entries({ q, app, author, sort, dir }))
    if (typeof value === "string") to.set(name, value);
  redirect(`/posts?${to}`);
}
