import type { Metadata } from "next";
import { PostListPage, type PostSearch } from "../../../../components/posts/post-list-page";

export const metadata: Metadata = { title: "Drafts" };
export const dynamic = "force-dynamic";

export default function DraftsPage({ searchParams }: { searchParams: PostSearch }) {
  return <PostListPage drafts searchParams={searchParams} />;
}
