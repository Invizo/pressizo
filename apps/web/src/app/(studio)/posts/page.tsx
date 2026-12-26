import type { Metadata } from "next";
import { PostListPage, type PostSearch } from "../../../components/posts/post-list-page";

export const metadata: Metadata = { title: "Posts" };
export const dynamic = "force-dynamic";

export default function PostsPage({ searchParams }: { searchParams: PostSearch }) {
  return <PostListPage searchParams={searchParams} />;
}
