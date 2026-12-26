import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { blogText } from "../../../../lib/blog-text";

export default function DraftsLoading() {
  return (
    <>
      <PageHeader title={blogText.drafts.title} />
      <LoadingState what="drafts" rows={5} />
    </>
  );
}
