import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { ApiParts } from "../../../../components/tools/parts";
import { toolsText } from "../../../../lib/tools-text";

export default function YourWebsiteLoading() {
  return (
    <>
      <PageHeader title={toolsText.apiTitle} />
      <ApiParts current="/developers/api" />
      <LoadingState what="website keys" rows={3} />
    </>
  );
}
