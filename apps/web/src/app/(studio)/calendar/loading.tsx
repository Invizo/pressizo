import { LoadingState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { calendarText } from "../../../lib/calendar-text";

export default function CalendarLoading() {
  return (
    <>
      <PageHeader title={calendarText.title} />
      <LoadingState what="the calendar" rows={5} />
    </>
  );
}
