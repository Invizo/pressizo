import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { toolsText } from "../../../../lib/tools-text";

export default function McpLoading() {
  return (
    <>
      <PageHeader title={toolsText.mcpTitle} />
      <LoadingState what="connected tools" rows={4} />
    </>
  );
}
