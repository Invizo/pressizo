import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { blogText } from "../../../../lib/blog-text";

export default function PostLoading() {
  return (
    <>
      <PageHeader title={blogText.title} />
      <LoadingState what="the post" rows={5} />
    </>
  );
}
