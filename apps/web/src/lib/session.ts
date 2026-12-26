import { readSessionCookie } from "@studio/core/auth/cookie";
import { lookupSession, type ResolvedSession } from "@studio/core/auth/sessions";
import { headers } from "next/headers";
import { authDeps } from "./auth";

/** The signed-in member for this request, or null. Server components and actions call this; authorize() (6.1) builds on it. */
export async function currentSession(): Promise<ResolvedSession | null> {
  const cookie = (await headers()).get("cookie");
  return lookupSession(authDeps(), readSessionCookie(cookie));
}
