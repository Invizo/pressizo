import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { filesText } from "../../../lib/files-text";

export default function FilesLoading() {
  return (
    <>
      <PageHeader title={filesText.title} />
      <LoadingState what="files" rows={5} />
    </>
  );
}
