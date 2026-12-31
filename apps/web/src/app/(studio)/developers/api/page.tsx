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
import { OnlyApp } from "../../../../components/tools/only-app";
import { ApiParts } from "../../../../components/tools/parts";
import { WebsiteGuide } from "../../../../components/website/guide";
import { WebsiteAccess, WebsiteForMembers } from "../../../../components/website/website-access";
import { onlyApp } from "../../../../lib/chosen-app";
import { guardPage } from "../../../../lib/guard";
import { workspaceZone } from "../../../../lib/time-zone";
import { toolsText } from "../../../../lib/tools-text";
import { websiteReference } from "../../../../lib/website-reference";
import { websiteText as t } from "../../../../lib/website-text";

export const metadata: Metadata = { title: toolsText.apiTitle };
export const dynamic = "force-dynamic";

/**
 * Keys are read for Owners ("workspace.setup") only. Everybody else gets the guide, and whether any key works. With a
 * website chosen in the sidebar the page is about that one, and the keys of the others are not sent.
 */
export default async function YourWebsitePage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const { session } = await guardPage(undefined, "/developers/api");
  const isOwner = effectivePermissions(session).includes("workspace.setup");
  const scope = session.member.appScope;
  const reachable = (await db().select().from(appsTable))
    .filter((a) => !a.removedAt && (!scope || scope.includes(a.slug)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const chosen = await onlyApp(
    (await searchParams).app,
    // The apps of the switcher.
    reachable.filter((a) => a.inSite),
  );
  const only = chosen && { slug: chosen.slug, name: chosen.name };
  const apps = reachable.filter((a) => a.blogEnabled).map(({ slug, name }) => ({ slug, name }));
  const { APP_URL } = config();
  const allKeys = isOwner ? await listWebsiteKeys({ db: db() }) : [];
  const keys = only ? allKeys.filter((k) => k.app === only.slug) : allKeys;
  const hidden = allKeys.length - keys.length;

  return (
    <>
      <PageHeader title={toolsText.apiTitle} />
      <ApiParts current="/developers/api" />
      <div data-wide className="@container grid gap-4">
        <p className="max-w-[80ch] text-text-2">{t.intro}</p>
        {only ? (
          <OnlyApp
            text={t.onlyApp(only.name)}
            hidden={hidden > 0 ? t.hiddenKeys(hidden) : null}
            href="/developers/api"
          />
        ) : null}
        {isOwner ? (
          await ownersPart(keys, apps, only, csrfTokenFor(session.session.csrfSecret), APP_URL)
        ) : (
          <WebsiteForMembers
            connected={(await countWorkingKeys(db(), new Date(), only?.slug)) > 0}
            only={only?.name ?? null}
          />
        )}
        <WebsiteGuide
          key={keys[0]?.app}
          apps={apps}
          only={only}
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
  only: { slug: string; name: string } | null,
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
        ends: k.expiresAt && day.format(k.expiresAt),
        expired: k.expired,
      }))}
      paused={paused}
      apps={only ? apps.filter((a) => a.slug === only.slug) : apps}
      only={only?.name ?? null}
      timeZone={zone}
      httpsNeeded={keysAreSafeAt(appUrl) ? null : KEY_MESSAGES.https}
      csrfToken={csrfToken}
    />
  );
}
