import { csrfTokenFor } from "@studio/core/auth/csrf";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackupDenied } from "../../../../../components/backup/backup-denied";
import { BackupPanel } from "../../../../../components/backup/backup-panel";
import { PageHeader } from "../../../../../components/page-header";
import { SettingsParts } from "../../../../../components/settings/settings-parts";
import { BACKUP_TABS, type BackupTab } from "../../../../../lib/backup-text";
import { backupView } from "../../../../../lib/backup-view";
import { guardPage } from "../../../../../lib/guard";
import { settingsText } from "../../../../../lib/settings-text";

export const metadata: Metadata = { title: "Backup" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ tab: string }>; searchParams: Promise<{ page?: string }> };

export default async function BackupPage({ params, searchParams }: Props) {
  const tab = (await params).tab as BackupTab;
  if (!BACKUP_TABS.includes(tab)) notFound();
  const guard = await guardPage(["workspace.setup"], "/settings/backup");
  if (!guard.ok) return <BackupDenied missing={guard.missing} />;
  const page = Math.max(1, Math.floor(Number((await searchParams).page)) || 1);
  return (
    <>
      <PageHeader title={settingsText.title} />
      <SettingsParts current="backup" permissions={effectivePermissions(guard.session)} />
      <BackupPanel
        tab={tab}
        view={await backupView(page)}
        csrfToken={csrfTokenFor(guard.session.session.csrfSecret)}
      />
    </>
  );
}
