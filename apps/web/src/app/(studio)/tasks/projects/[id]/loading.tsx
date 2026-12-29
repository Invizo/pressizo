import { LoadingState } from "@studio/ui";
import { workText } from "../../../../../lib/work-text";

/** Its name is the heading, and that is not known yet. */
export default function ProjectLoading() {
  return <LoadingState what={workText.loading.project} rows={5} />;
}
