import { config } from "@studio/core/config";
import { defaultChecks, runReadiness } from "@studio/core/health";

export const dynamic = "force-dynamic";

/** Readiness: 200 when the database, storage and mail server answer; 503 naming what failed. */
export async function GET(): Promise<Response> {
  const report = await runReadiness(defaultChecks(config()));
  return Response.json(report, {
    status: report.ready ? 200 : 503,
    headers: { "cache-control": "no-store" },
  });
}
