import { jsonResponse } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { dayIn } from "@studio/core/schedule/slots";
import { readTimeZone, ZONE_NOT_CHOSEN } from "@studio/core/workspace/time-zone";
import { cache } from "react";

/** The workspace's time zone and whether anybody chose it. Read once per page. */
export const workspaceZone = cache(() => readTimeZone(db(), config().WORKSPACE_TIME_ZONE));

export const timeZone = async (): Promise<string> => (await workspaceZone()).zone;

/** The day it is for the team, "2027-01-15". */
export const today = async (): Promise<string> => dayIn(new Date(), await timeZone());

/** For routes that give a post a time: the refusal while no time zone is chosen, else null. */
export async function refusedWithoutZone(): Promise<Response | null> {
  if ((await workspaceZone()).chosen) return null;
  const { status, code, message } = ZONE_NOT_CHOSEN;
  return jsonResponse(status, { error: code, message });
}
