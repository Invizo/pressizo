import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { members, roles, settings } from "../db/schema";
import { logger } from "../logging/logger";
import type { Mailer } from "../mail/mailer";
import { putSetting } from "./settings";

/** What is wrong with the backups at the moment. No row: nothing. */
export const ALERT_KEY = "backup.alert";
export type BackupAlert = { since: string; problem: string; mailedAt: string | null };

const DAY_MS = 86_400_000;

export async function readBackupAlert(db: Pick<Db, "select">): Promise<BackupAlert | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, ALERT_KEY));
  return (row?.value as BackupAlert | undefined) ?? null;
}

async function mailOwners(deps: { db: Db; mailer: Mailer }, subject: string, text: string): Promise<boolean> {
  const owners = await deps.db
    .select({ email: members.email })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(roles.builtInKey, "owner"), eq(members.status, "active")));
  const sent = await Promise.allSettled(owners.map((o) => deps.mailer.send({ to: o.email, subject, text })));
  for (const s of sent)
    if (s.status === "rejected") logger().warn({ event: "backup.mail_failed", err: s.reason }, "mail failed");
  return sent.some((s) => s.status === "fulfilled");
}

/**
 * After each run: the first failure mails the Owners, a lasting one at most once a day, and the first run without a
 * problem says that it works again. The schedule stays as it is.
 */
export async function reportBackup(
  deps: { db: Db; mailer: Mailer; appUrl: string },
  problem: string | null,
  now: Date,
): Promise<void> {
  const alert = await readBackupAlert(deps.db);
  const link = new URL("/settings/backup/executions", deps.appUrl).href;
  if (!problem) {
    if (!alert) return;
    await deps.db.delete(settings).where(eq(settings.key, ALERT_KEY));
    if (alert.mailedAt)
      await mailOwners(
        deps,
        "Backups work again",
        `The last backup of the Studio succeeded. The problem before it was:\n\n${alert.problem}\n\n${link}\n`,
      );
    return;
  }
  const due = !alert?.mailedAt || now.getTime() - new Date(alert.mailedAt).getTime() >= DAY_MS;
  const mailed =
    due &&
    (await mailOwners(
      deps,
      "A backup of the Studio failed",
      `${problem}\n\nThe schedule goes on. While this lasts, you get at most one message a day.\n\n${link}\n`,
    ));
  await putSetting(deps.db, ALERT_KEY, {
    since: alert?.since ?? now.toISOString(),
    problem,
    // A message that could not be sent is tried again with the next failure.
    mailedAt: mailed ? now.toISOString() : (alert?.mailedAt ?? null),
  } satisfies BackupAlert);
}
