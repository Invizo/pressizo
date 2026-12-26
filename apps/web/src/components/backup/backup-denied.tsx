import { DeniedState } from "@studio/ui";
import { backupText } from "../../lib/backup-text";
import { settingsText } from "../../lib/settings-text";
import { PageHeader } from "../page-header";

/** What a member sees on the backup pages without the permission for them. */
export function BackupDenied({ missing }: { missing: Parameters<typeof DeniedState>[0]["permission"] }) {
  return (
    <>
      <PageHeader title={settingsText.title} />
      <DeniedState what={backupText.deniedWhat} permission={missing} />
    </>
  );
}
