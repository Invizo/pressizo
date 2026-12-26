import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { ApiParts } from "../../../components/tools/parts";
import { toolsText } from "../../../lib/tools-text";

export default function ApiAndMcpLoading() {
  return (
    <>
      <PageHeader title={toolsText.title} />
      <ApiParts current="/api-and-mcp" />
      <LoadingState what="connected tools" rows={4} />
    </>
  );
}
