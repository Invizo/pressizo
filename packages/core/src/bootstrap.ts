import { eq, sql } from "drizzle-orm";
import { record } from "./activity/record";
import type { Db } from "./db/client";
import { members, roles } from "./db/schema";
import { seedBuiltInRoles } from "./rbac/seed";

/** Arbitrary constant so concurrent starts take turns. */
const BOOTSTRAP_LOCK = 72_014_001;

export type BootstrapResult = { ownerCreated: boolean };

/**
 * Runs on every start, after migrations. Seeds the built-in roles and, only while nobody
 * exists yet, creates the Owner from OWNER_EMAIL. Later starts create nothing.
 */
export async function bootstrap(
  db: Db,
  options: { ownerEmail: string | undefined },
): Promise<BootstrapResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${BOOTSTRAP_LOCK})`);
    await seedBuiltInRoles(tx as unknown as Db);
    if (!options.ownerEmail) return { ownerCreated: false };

    const [existing] = await tx.select({ id: members.id }).from(members).limit(1);
    if (existing) return { ownerCreated: false };

    const [owner] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.builtInKey, "owner"));
    const email = options.ownerEmail.trim().toLowerCase();
    const [created] = await tx
      .insert(members)
      .values({ email, emailVerified: true, roleId: owner!.id, appScope: null })
      .returning({ id: members.id });
    await record(tx, {
      action: "member.owner_created",
      targetType: "member",
      targetId: created!.id,
      targetLabel: email,
      details: { source: "OWNER_EMAIL" },
    });
    return { ownerCreated: true };
  });
}
