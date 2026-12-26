import { redirect } from "next/navigation";
import { BackupDenied } from "../../../../components/backup/backup-denied";
import { guardPage } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

export default async function BackupIndex() {
  const guard = await guardPage(["workspace.setup"], "/settings/backup");
  if (!guard.ok) return <BackupDenied missing={guard.missing} />;
  redirect("/settings/backup/schedule");
}
