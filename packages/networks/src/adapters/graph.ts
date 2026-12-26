import type { Credentials } from "./types";
import { bearerHeader, type Http } from "./http";
import { isNetworkError } from "./errors";
import type { MetricSnapshot } from "./types";

/** Calls against Meta's Graph API (Facebook Pages and Instagram share the host and the version segment). */
export const graphUrl = (apiUrl: string, version: string, path: string) =>
  version ? `${apiUrl}/${version}${path}` : `${apiUrl}${path}`;

export const graphHeaders = (creds: Credentials) => bearerHeader(creds.accessToken);

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();

/**
 * Reads insights for one object. A metric the network does not offer for this object (error 100) is
 * left out rather than failing the others, so each snapshot holds what was provided.
 */
export async function readInsights(
  http: Http,
  apiUrl: string,
  version: string,
  creds: Credentials,
  objectId: string,
  metricNames: string[],
  period: string | null = "lifetime",
): Promise<MetricSnapshot> {
  const read = async (names: string[]) => {
    const res = await http.call(
      graphUrl(
        apiUrl,
        version,
        `/${objectId}/insights?${q({ metric: names.join(","), ...(period ? { period } : {}) })}`,
      ),
      { headers: graphHeaders(creds) },
      creds,
    );
    const out: Record<string, number> = {};
    for (const row of res.body?.data ?? []) {
      const value = row?.values?.[0]?.value;
      if (typeof value === "number") out[String(row.name)] = value;
      else if (value && typeof value === "object") {
        // Breakdowns such as reactions by type: the total is kept under the metric's own name.
        out[String(row.name)] = Object.values(value as Record<string, number>).reduce(
          (a, b) => a + Number(b),
          0,
        );
      }
    }
    return out;
  };
  try {
    return { remoteId: objectId, metrics: await read(metricNames) };
  } catch (error) {
    if (!isNetworkError(error) || error.kind !== "permanent") throw error;
  }
  const metrics: Record<string, number> = {};
  for (const name of metricNames) {
    try {
      Object.assign(metrics, await read([name]));
    } catch (error) {
      if (!isNetworkError(error) || error.kind !== "permanent") throw error;
    }
  }
  return Object.keys(metrics).length
    ? { remoteId: objectId, metrics }
    : {
        remoteId: objectId,
        metrics: {},
        unavailable: "The network does not provide these numbers for this post",
      };
}
