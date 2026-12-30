import { describeDevice } from "@studio/core/auth/device";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { BIO_MAX } from "@studio/core/auth/bio";
import { hasPassword } from "@studio/core/auth/passwords";
import { ownPictureUrl } from "@studio/core/auth/picture";
import { ownBio, pendingEmail } from "@studio/core/auth/profile";
import { listActiveSessions } from "@studio/core/auth/sessions";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AI_PROVIDER_IDS, IMAGE_PROVIDER_IDS } from "@studio/core/ai/catalogue";
import { mayConnectAi, ownKeys, ownMasks, teamKeys, usableKeys } from "@studio/core/ai/connection";
import { coverProvider, readImageModels } from "@studio/core/ai/settings";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { readWorkspaceName, WORKSPACE_NAME_MAX } from "@studio/core/workspace/name";
import { timeZoneGroups } from "@studio/core/workspace/time-zone";
import { AiConnectionPanel } from "../../../components/ai/connection-panel";
import { TeamAiCard } from "../../../components/ai/team-ai-card";
import { AiPictureModelSetting } from "../../../components/ai/picture-model-setting";
import { PageHeader } from "../../../components/page-header";
import { AboutCard } from "../../../components/settings/about-card";
import { AccessCard } from "../../../components/settings/access-card";
import { BioForm } from "../../../components/settings/bio-form";
import { PasswordForm } from "../../../components/settings/password-form";
import { PictureForm } from "../../../components/settings/picture-form";
import { ProfileForm } from "../../../components/settings/profile-form";
import { SettingsParts } from "../../../components/settings/settings-parts";
import { TimeZoneForm } from "../../../components/settings/time-zone-form";
import { WorkspaceNameForm } from "../../../components/settings/workspace-name-form";
import { SessionsList, type SessionRowView } from "../../../components/settings/sessions-list";
import { aiDeps } from "../../../lib/ai";
import { authDeps } from "../../../lib/auth";
import { currentSession } from "../../../lib/session";
import { settingsText } from "../../../lib/settings-text";
import { workspaceZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await currentSession();
  if (!session) redirect("/sign-in");
  const zone = await workspaceZone();
  const format = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone.zone,
  });
  const rows: SessionRowView[] = (await listActiveSessions(authDeps(), session.member.id)).map((s) => ({
    id: s.id,
    device: describeDevice(s.userAgent),
    ip: s.ip,
    signedIn: format.format(s.createdAt),
    lastUsed: format.format(s.lastUsedAt),
    current: s.id === session.session.id,
  }));
  const readOnly = session.preview !== null;
  const scope = session.member.appScope;
  const apps = scope ? await listAppOptions(db(), scope) : [];
  const permissions = effectivePermissions(session);
  const canUseAi = permissions.includes("ai.use");
  const csrfToken = csrfTokenFor(session.session.csrfSecret);
  const isOwnerSetup = permissions.includes("workspace.setup");
  const canConnectAi = mayConnectAi(session);
  const [own, masks, team, usable, imageModels] = await Promise.all([
    ownKeys(aiDeps(), session.member.id),
    ownMasks(aiDeps(), session.member.id),
    canUseAi ? teamKeys(aiDeps()) : [],
    usableKeys(aiDeps(), session.member.id),
    isOwnerSetup ? readImageModels(db()) : null,
  ]);
  return (
    <>
      <PageHeader title={settingsText.title} />
      <SettingsParts current="account" permissions={permissions} />
      <div className="grid gap-4">
        {readOnly ? <p role="status">{settingsText.previewNote}</p> : null}
        <section aria-labelledby="profile" className="grid gap-4 rounded-lg bg-surface p-4 shadow-card">
          <h2 id="profile" className="text-md font-strong">
            {settingsText.profileHeading}
          </h2>
          <PictureForm
            csrfToken={csrfToken}
            name={session.member.name}
            email={session.member.email}
            picture={ownPictureUrl(session.member.image)}
            readOnly={readOnly}
          />
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="text-text-2">{settingsText.emailLabel}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{session.member.email}</dd>
          </dl>
          {readOnly ? null : (
            <ProfileForm
              csrfToken={csrfToken}
              name={session.member.name}
              pending={await pendingEmail(authDeps(), session)}
            >
              <BioForm csrfToken={csrfToken} bio={await ownBio(authDeps(), session)} longest={BIO_MAX} />
            </ProfileForm>
          )}
        </section>
        {isOwnerSetup && !readOnly ? (
          <>
            <TimeZoneForm
              csrfToken={csrfToken}
              zone={zone.chosen ? zone.zone : null}
              groups={timeZoneGroups(zone.zone)}
            />
            <WorkspaceNameForm
              csrfToken={csrfToken}
              name={await readWorkspaceName(db())}
              longest={WORKSPACE_NAME_MAX}
            />
          </>
        ) : null}
        {readOnly ? null : (
          <section
            aria-labelledby="password-heading"
            className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
          >
            <h2 id="password-heading" className="text-md font-strong">
              {settingsText.passwordHeading}
            </h2>
            <PasswordForm
              csrfToken={csrfToken}
              email={session.member.email}
              hasPassword={await hasPassword(db(), session.member.id)}
            />
          </section>
        )}
        <AccessCard
          roleName={(session.preview ?? session.role).name}
          apps={scope ? scope.map((slug) => apps.find((a) => a.slug === slug)?.name ?? slug) : null}
          permissions={permissions}
        />
        {canUseAi && !canConnectAi && !own.inUse ? (
          <TeamAiCard inUse={team[0] ?? null} />
        ) : canConnectAi || (own.inUse && !session.preview) ? (
          <AiConnectionPanel
            csrfToken={csrfToken}
            startAt={own.inUse ?? AI_PROVIDER_IDS[0]}
            inUse={own.inUse}
            connected={own.connected.map((c) => ({
              provider: c.provider,
              checkedAt: format.format(c.checkedAt),
              model: c.model,
              mask: masks[c.provider] ?? null,
              shared: c.shared,
            }))}
            team={own.inUse ? null : (team[0] ?? null)}
            canUse={canUseAi}
            canConnect={canConnectAi}
          />
        ) : null}
        {imageModels ? (
          <AiPictureModelSetting
            csrfToken={csrfToken}
            startAt={coverProvider(usable, imageModels)?.provider ?? IMAGE_PROVIDER_IDS[0]}
            models={imageModels}
            keys={usable.connected.map((c) => c.provider).join(" ")}
          />
        ) : null}
        <SessionsList sessions={rows} csrfToken={csrfToken} readOnly={readOnly} />
        <AboutCard sourceUrl={config().SOURCE_CODE_URL} />
      </div>
    </>
  );
}
