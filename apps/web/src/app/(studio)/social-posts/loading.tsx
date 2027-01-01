import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { socialPostsText as t } from "../../../lib/social-posts-text";

export default function SocialPostsLoading() {
  return (
    <>
      <PageHeader title={t.title} />
      <LoadingState what="social posts" rows={5} />
    </>
  );
}
