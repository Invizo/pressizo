import { buttonClasses } from "@studio/ui";
import { websiteText as t } from "../../lib/website-text";
import { AppLink } from "../shell/app-choice";

/** What holds for every website that reads posts from this Studio. */
export type WebsiteView = { paused: boolean; canManage: boolean };

/** On an app's card: whether a website reads its posts, and the way to connect one. */
export function WebsiteRow({
  app,
  blog,
  paused,
  canManage,
}: WebsiteView & {
  app: { slug: string; name: string; keys: number };
  /** Whether its Blog is on, which a key needs. */
  blog: boolean;
}) {
  const connected = app.keys > 0;
  return (
    <div className="flex min-h-tap items-center gap-3 border-t border-border px-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t.row}</p>
        <p className="text-xs text-text-2">
          {!canManage
            ? t.ownerConnects
            : connected
              ? t.readers(app.keys)
              : blog
                ? t.nobodyReads
                : t.blogFirst}
        </p>
        {canManage && connected && paused ? <p className="text-xs text-warn">{t.readersPaused}</p> : null}
      </div>
      {canManage && (connected || blog) ? (
        <AppLink
          app={app.slug}
          href="/developers/api"
          scroll
          className={buttonClasses(connected ? "default" : "primary")}
          aria-label={connected ? t.manageLabel(app.name) : t.connectLabel(app.name)}
        >
          {connected ? t.manage : t.connect}
        </AppLink>
      ) : null}
    </div>
  );
}
