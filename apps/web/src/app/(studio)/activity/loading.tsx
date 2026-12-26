import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { activityText } from "../../../lib/activity-text";

export default function ActivityLoading() {
  return (
    <>
      <PageHeader title={activityText.title} />
      <LoadingState what="the activity log" rows={5} />
    </>
  );
}
