import { csrfTokenFor } from "@studio/core/auth/csrf";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { apps as appsTable } from "@studio/core/db/schema";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { isBusy } from "@studio/core/website/alerts";
import { PICTURES_A_MINUTE, PLACES, WRONG_KEYS } from "@studio/core/website/guard";
import {
  countWorkingKeys,
  KEY_MESSAGES,
  keysAreSafeAt,
  listWebsiteKeys,
  type KeyView,
  websiteAccessPaused,
} from "@studio/core/website/keys";
import type { Metadata } from "next";
import { PageHeader } from "../../../../components/page-header";
import { ApiParts } from "../../../../components/tools/parts";
import { WebsiteGuide } from "../../../../components/website/guide";
import { WebsiteAccess, WebsiteForMembers } from "../../../../components/website/website-access";
import { guardPage } from "../../../../lib/guard";
import { workspaceZone } from "../../../../lib/time-zone";
import { toolsText } from "../../../../lib/tools-text";
import { websiteReference } from "../../../../lib/website-reference";
import { websiteText as t } from "../../../../lib/website-text";

export const metadata: Metadata = { title: t.heading };
export const dynamic = "force-dynamic";

/** Keys are read for Owners ("workspace.setup") only. Everybody else gets the guide, and whether any key works. */
export default async function YourWebsitePage() {
  const { session } = await guardPage(undefined, "/api-and-mcp");
  const isOwner = effectivePermissions(session).includes("workspace.setup");
  const scope = session.member.appScope;
  const apps = (await db().select().from(appsTable))
    .filter((a) => !a.removedAt && a.blogEnabled && (!scope || scope.includes(a.slug)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ slug, name }) => ({ slug, name }));
  const { APP_URL } = config();
  const keys = isOwner ? await listWebsiteKeys({ db: db() }) : [];

  return (
    <>
      <PageHeader title={toolsText.title} />
      <ApiParts current="/api-and-mcp/website" />
      <div data-wide className="@container grid gap-4">
        <p className="max-w-[80ch] text-text-2">{t.intro}</p>
        {isOwner ? (
          await ownersPart(keys, apps, csrfTokenFor(session.session.csrfSecret), APP_URL)
        ) : (
          <WebsiteForMembers connected={(await countWorkingKeys(db(), new Date())) > 0} />
        )}
        <WebsiteGuide
          key={keys[0]?.app}
          apps={apps}
          startWith={keys[0]?.app}
          host={new URL(APP_URL).origin}
          limits={{ wrongKeys: WRONG_KEYS.limit, places: PLACES, pictures: PICTURES_A_MINUTE }}
          reference={websiteReference()}
        />
      </div>
    </>
  );
}

async function ownersPart(
  keys: KeyView[],
  apps: { slug: string; name: string }[],
  csrfToken: string,
  appUrl: string,
) {
  const [paused, { zone }] = await Promise.all([websiteAccessPaused(db()), workspaceZone()]);
  const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: zone });
  const stamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone });
  return (
    <WebsiteAccess
      rows={keys.map((k) => ({
        id: k.id,
        name: k.name,
        appName: k.appName,
        lastFour: k.lastFour,
        lastUsed: k.lastUsedAt && stamp.format(k.lastUsedAt),
        ...k.numbers,
        busy: isBusy(k),
        perMinute: k.perMinute,
        ends: day.format(k.expiresAt),
        expired: k.expired,
      }))}
      paused={paused}
      apps={apps}
      timeZone={zone}
      httpsNeeded={keysAreSafeAt(appUrl) ? null : KEY_MESSAGES.https}
      csrfToken={csrfToken}
    />
  );
}
