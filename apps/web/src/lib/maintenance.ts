import { config } from "@studio/core/config";
import { readMaintenance, type Maintenance } from "@studio/core/backup/maintenance";
import { maintenanceText as t } from "./backup-text";

/** The step of an import that runs now, or null. While one runs, nothing may read or change the Studio. */
export const maintenance = (): Maintenance | null => readMaintenance(config().BACKUP_DIR);

const RETRY_SECONDS = 5;
const headers = { "cache-control": "no-store", "retry-after": String(RETRY_SECONDS) };

export const maintenanceJson = ({ step }: Maintenance): Response =>
  Response.json({ error: "maintenance", message: t.short, step }, { status: 503, headers });

/** For the upload addresses, which do not pass the proxy. */
export function refusedForImport(): Response | null {
  const now = maintenance();
  return now && maintenanceJson(now);
}

/** A page that loads itself again until the Studio is back. It uses nothing the server would have to look up. */
export const maintenancePage = (): Response =>
  new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${RETRY_SECONDS}">
<title>${t.title}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#fafafa;color:#1d3832}
main{max-width:44ch;padding:24px}
h1{font-size:20px;line-height:1.3;margin:0 0 8px}
p{margin:0}
@media (prefers-color-scheme:dark){body{background:#0e0e0e;color:#ffffff}}
</style>
</head>
<body><main><h1>${t.title}</h1><p>${t.body}</p></main></body>
</html>
`,
    { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
  );
