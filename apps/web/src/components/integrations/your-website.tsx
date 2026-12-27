import { buttonClasses } from "@studio/ui";
import Link from "next/link";
import { websiteText as t } from "../../lib/website-text";

export type WebsiteView = { keys: number; paused?: boolean; canManage: boolean };

/** What comes after choosing the own server: a website that reads the posts. */
export function YourWebsite({
  keys,
  paused = false,
  canManage,
  ready,
}: WebsiteView & {
  /** Whether a site with its blog on exists, which a key needs. */
  ready: boolean;
}) {
  const siteFirst = keys === 0 && !ready;
  return (
    <section
      aria-labelledby="your-website"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg bg-surface p-4 shadow-card desktop:p-5"
    >
      <div className="grid min-w-0 flex-1 basis-64 gap-1">
        <h2 id="your-website" className="text-md font-strong">
          {t.heading}
        </h2>
        <p className="max-w-[70ch] text-text-2">
          {!canManage
            ? t.ownerConnects
            : siteFirst
              ? t.siteFirst
              : keys === 0
                ? t.nobodyReads
                : t.readers(keys)}
        </p>
        {canManage && keys > 0 && paused ? <p className="text-warn">{t.readersPaused}</p> : null}
      </div>
      {canManage && !siteFirst ? (
        <Link
          href="/api-and-mcp/website"
          className={buttonClasses(keys === 0 ? "primary" : "default", "min-h-9 px-4")}
        >
          {keys === 0 ? t.connect : t.manage}
        </Link>
      ) : null}
    </section>
  );
}
