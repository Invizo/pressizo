import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { composeText as t } from "../../../lib/compose-text";

export default function ComposeLoading() {
  return (
    <>
      <PageHeader title={t.title} />
      <LoadingState what="your accounts and files" />
    </>
  );
}
