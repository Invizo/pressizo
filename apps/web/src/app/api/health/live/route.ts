export const dynamic = "force-dynamic";

/** Liveness: the process is up. Readiness (dependencies) lives at /api/health/ready. */
export function GET(): Response {
  return Response.json({ status: "ok" });
}
