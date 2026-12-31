import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../../../components/page-header";
import { ApiParts } from "../../../../../components/tools/parts";
import { toolsText } from "../../../../../lib/tools-text";

export default function ScriptsLoading() {
  return (
    <>
      <PageHeader title={toolsText.apiTitle} />
      <ApiParts current="/developers/api/scripts" />
      <LoadingState what="access tokens" rows={3} />
    </>
  );
}
