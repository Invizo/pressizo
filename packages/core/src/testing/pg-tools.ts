import { execFileSync } from "node:child_process";
import type { Sql } from "postgres";

/**
 * Whether pg_dump can read this server: it must not be older. `pnpm check` and `pnpm e2e:local` put the client of the
 * Postgres container first in the PATH (tools/local/pg-bin); elsewhere a test that needs it is skipped with an old one.
 */
export async function pgToolsMatch(sql: Sql): Promise<boolean> {
  const [row] = await sql<{ v: string }[]>`select current_setting('server_version_num') as v`;
  try {
    const out = execFileSync("pg_dump", ["--version"], { encoding: "utf8" });
    return Number(/\) (\d+)/.exec(out)?.[1]) >= Math.floor(Number(row!.v) / 10_000);
  } catch {
    return false;
  }
}
