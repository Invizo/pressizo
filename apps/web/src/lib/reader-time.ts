import { formatInZone, fromLocalInput, toLocalInput } from "@studio/core/blog/time";
import { useSyncExternalStore } from "react";

/**
 * A send time of the workspace, said once more in the reader's own zone: "That is 19:00 where you are (Asia/Dhaka)."
 * null when both clocks show the same at that moment, or when there is no time to say.
 */
export function readerTime(local: string, workspaceZone: string, readerZone: string | null): string | null {
  const moment = readerZone ? fromLocalInput(local, workspaceZone) : null;
  if (!moment || !readerZone) return null;
  const theirs = toLocalInput(moment, readerZone);
  if (theirs === local) return null;
  const day =
    theirs.slice(0, 10) === local.slice(0, 10)
      ? ""
      : ` on ${formatInZone(moment, readerZone, "EEEE d MMMM")}`;
  return `That is ${theirs.slice(11)}${day} where you are (${readerZone.replaceAll("_", " ")}).`;
}

const never = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** readerTime for the zone of this browser. Empty on the server, so both draw the same page first. */
export function useReaderTime(local: string, workspaceZone: string): string | null {
  return readerTime(
    local,
    workspaceZone,
    useSyncExternalStore(never, browserZone, () => null),
  );
}
