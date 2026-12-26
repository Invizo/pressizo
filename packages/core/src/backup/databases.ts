import postgres from "postgres";

/** Work on whole databases, from a connection to another one: a database cannot be renamed from inside. */

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const databaseOf = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));
export function urlFor(url: string, database: string): string {
  const next = new URL(url);
  next.pathname = `/${encodeURIComponent(database)}`;
  return next.toString();
}

async function withServer<T>(databaseUrl: string, work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const connect = (name: string) => postgres(urlFor(databaseUrl, name), { max: 1, onnotice: () => {} });
  let sql = connect("postgres");
  try {
    await sql`select 1`;
  } catch {
    await sql.end({ timeout: 1 });
    sql = connect("template1");
  }
  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 1 });
  }
}

/** Created next to the present one while an import runs, and the present one after it: `studio_import_…`, `studio_before_…`. */
export const importName = (databaseUrl: string, stamp: string) =>
  `${databaseOf(databaseUrl)}_import_${stamp}`;
export const beforeName = (databaseUrl: string, stamp: string) =>
  `${databaseOf(databaseUrl)}_before_${stamp}`;

export const createDatabase = (databaseUrl: string, name: string): Promise<void> =>
  withServer(databaseUrl, async (sql) => void (await sql.unsafe(`create database ${quoted(name)}`)));

/** Drops what imports left behind: a half read database, or the one that was set aside. */
export const dropLeftover = (databaseUrl: string, kind: "import" | "before"): Promise<void> =>
  withServer(databaseUrl, async (sql) => {
    const prefix = `${databaseOf(databaseUrl)}_${kind}_`;
    const rows = await sql<
      { datname: string }[]
    >`select datname from pg_database where starts_with(datname, ${prefix})`;
    for (const { datname } of rows)
      if (/^\d{8}-\d{6}$/.test(datname.slice(prefix.length)))
        await sql.unsafe(`drop database if exists ${quoted(datname)} with (force)`);
  });

const IN_USE = "55006";
const TRIES = 10;

/**
 * Puts `next` in the place of the present database, which stays under the name `aside`. Both renames are one
 * transaction: whatever happens, there is a database under the present name. Open connections are closed first.
 */
export async function swapDatabases(databaseUrl: string, next: string, aside: string): Promise<void> {
  const present = databaseOf(databaseUrl);
  await withServer(databaseUrl, async (sql) => {
    for (let attempt = 1; ; attempt += 1) {
      await sql`select pg_terminate_backend(pid) from pg_stat_activity
        where datname in (${present}, ${next}) and pid <> pg_backend_pid()`;
      try {
        await sql.begin(async (tx) => {
          await tx.unsafe(`alter database ${quoted(present)} rename to ${quoted(aside)}`);
          await tx.unsafe(`alter database ${quoted(next)} rename to ${quoted(present)}`);
        });
        return;
      } catch (error) {
        if ((error as { code?: string }).code !== IN_USE || attempt === TRIES) throw error;
      }
    }
  });
}
