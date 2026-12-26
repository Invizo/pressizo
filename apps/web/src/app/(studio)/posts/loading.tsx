import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { blogText } from "../../../lib/blog-text";

export default function PostsLoading() {
  return (
    <>
      <PageHeader title={blogText.title} />
      <LoadingState what="posts" rows={5} />
    </>
  );
}
