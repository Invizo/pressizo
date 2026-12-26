import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { config } from "../config";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;

/** `statementMs`: the database itself ends a statement that takes longer. */
export function createDb(
  databaseUrl: string,
  max = 10,
  { statementMs }: { statementMs?: number } = {},
): { db: Db; sql: postgres.Sql } {
  const sql = postgres(databaseUrl, {
    max,
    onnotice: () => {},
    ...(statementMs ? { connection: { statement_timeout: statementMs } } : {}),
  });
  return { db: drizzle(sql, { schema }), sql };
}

let shared: Db | undefined;

/** The process-wide database handle, created on first use from the validated config. */
export function db(): Db {
  shared ??= createDb(config().DATABASE_URL).db;
  return shared;
}
