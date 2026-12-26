import { handleListNotices, handleMarkNoticesRead } from "@studio/core/notifications/http";
import { authDeps } from "../../../lib/auth";

export const dynamic = "force-dynamic";

// Self-service: both handlers require a live session (and, for POST, the same origin and a CSRF token) and
// only ever read or change the caller's own notices.
export async function GET(request: Request): Promise<Response> {
  return handleListNotices(authDeps(), request);
}

export async function POST(request: Request): Promise<Response> {
  return handleMarkNoticesRead(authDeps(), request);
}
