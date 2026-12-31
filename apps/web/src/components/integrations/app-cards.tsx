"use client";

import type { Holding } from "@studio/core/apps/holdings";
import type { AppTerm } from "@studio/core/apps/term-kinds";
import { Badge, Switch, cn, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { markerColour } from "../../lib/apps";
import { integrationsText as t } from "../../lib/integrations-text";
import { TermsRow } from "./terms-row";
import { RemoveApp } from "./remove-app";
import { RenameApp } from "./rename-app";
import { send } from "./send";
import { WebsiteRow, type WebsiteView } from "./website-row";

export type AppView = {
  slug: string;
  name: string;
  blog: boolean;
  social: boolean;
  /** The website is told who wrote a post. */
  authors: boolean;
  inSite: boolean;
  /** What keeps it from being removed. Null when it cannot be removed here: no permission, or its repository lists it. */
  holds: Holding[] | null;
  /** Its own categories and tags. */
  terms: AppTerm[];
  /** How many keys of websites that read its posts work. */
  keys: number;
};

type SwitchKey = "blog" | "social" | "authors";
const SWITCHES: { key: SwitchKey; label: string; help: string }[] = [
  { key: "blog", label: t.appBlog, help: t.appBlogHelp },
  { key: "social", label: t.appSocial, help: t.appSocialHelp },
  { key: "authors", label: t.appAuthors, help: t.appAuthorsHelp },
];

export function AppCard({
  app,
  canApps,
  canTerms,
  website,
  csrfToken,
}: {
  app: AppView;
  canApps: boolean;
  /** The member may open the page with its categories and tags. */
  canTerms: boolean;
  /** Null while posts are not kept in the Studio: then no website reads them from here. */
  website: WebsiteView | null;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [on, setOn] = useState({ blog: app.blog, social: app.social, authors: app.authors });
  // One flag per switch: Social must answer while Blog is still being saved.
  const [saving, setSaving] = useState({ blog: false, social: false, authors: false });
  const locked = !canApps || !app.inSite;

  async function change(key: SwitchKey, value: boolean) {
    if (saving[key]) return;
    const previous = on[key];
    setOn((now) => ({ ...now, [key]: value }));
    setSaving((now) => ({ ...now, [key]: true }));
    const result = await send(`/api/apps/${app.slug}`, csrfToken, { [key]: value });
    setSaving((now) => ({ ...now, [key]: false }));
    const what = SWITCHES.find((s) => s.key === key)!.label;
    if (!result.ok) {
      setOn((now) => ({ ...now, [key]: previous }));
      toast.show({ title: result.message ?? t.failed, tone: "error" });
      return;
    }
    toast.show({
      title: value ? t.appSwitchedOn(app.name, what) : t.appSwitchedOff(app.name, what),
      tone: "success",
      // On a phone, one message per switch would pile up over the next switches.
      group: "integrations",
    });
    router.refresh();
  }

  return (
    <li
      aria-busy={saving.blog || saving.social || saving.authors}
      className={cn(
        "overflow-hidden rounded-lg border border-border transition-colors duration-(--motion-fast)",
        on.blog || on.social ? "bg-surface" : "bg-surface-2",
      )}
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        <span
          aria-hidden="true"
          className="size-2.5 flex-none rounded-[3px]"
          style={{ background: markerColour(app.slug) }}
        />
        <p className="min-w-0 flex-1 font-display text-md font-strong [overflow-wrap:anywhere]">{app.name}</p>
        {app.inSite ? null : <Badge tone="warn">{t.appGone}</Badge>}
        {app.holds ? (
          <div className="flex flex-none gap-2">
            {app.inSite ? <RenameApp app={app} csrfToken={csrfToken} /> : null}
            <RemoveApp app={app} holds={app.holds} csrfToken={csrfToken} />
          </div>
        ) : null}
      </div>
      {SWITCHES.map(({ key, label, help }) => {
        const id = `app-${app.slug}-${key}`;
        return (
          <div
            key={key}
            className={cn(
              "relative flex min-h-tap items-center gap-3 border-t border-border px-4 py-2 transition-colors duration-(--motion-fast)",
              !locked && "hover:bg-hover",
            )}
          >
            <div className="min-w-0 flex-1">
              {/* The label covers the row, so the whole row turns the switch. */}
              <label
                htmlFor={id}
                className={cn("font-medium after:absolute after:inset-0", locked && "cursor-not-allowed")}
              >
                {label}
              </label>
              <p id={`${id}-help`} className="text-xs text-text-2">
                {help}
              </p>
            </div>
            <Switch
              id={id}
              className="z-1"
              checked={on[key]}
              disabled={locked}
              aria-describedby={`${id}-help`}
              onChange={(e) => change(key, e.target.checked)}
            />
          </div>
        );
      })}
      {website && app.inSite ? <WebsiteRow app={app} blog={on.blog} {...website} /> : null}
      <TermsRow app={app} canOpen={canTerms} />
    </li>
  );
}

/** Before the first app arrives: why it is empty, and what each app will bring. */
export function NoApps({ body }: { body: string }) {
  return (
    <div className="grid gap-4 rounded-md border border-dashed border-input-border p-4 desktop:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] desktop:gap-6 desktop:p-5">
      <div className="grid content-start gap-1">
        <h3 className="text-md font-strong">{t.appsEmptyTitle}</h3>
        <p className="max-w-[46ch] text-text-2">{body}</p>
      </div>
      <div className="grid content-start gap-2">
        <p className="text-text-2">{t.appsEmptySwitches}</p>
        <dl className="m-0 grid gap-2 desktop:grid-cols-2">
          {SWITCHES.map(({ key, label, help }) => (
            <div key={key} className="rounded-md bg-surface-2 px-3 py-2">
              <dt className="font-medium">{label}</dt>
              <dd className="m-0 text-xs text-text-2">{help}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
