"use client";

import type { Problem } from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import type { PostSite } from "@studio/core/blog/sites";
import type { SiteView } from "@studio/core/site/profile";
import { Field, Input } from "@studio/ui";
import { useRef, useState } from "react";
import {
  firstOn,
  linkOf,
  withoutSite,
  withSite,
  type SiteFields,
  type Website,
} from "../../lib/post-websites";
import { CategoryField, type AddCategory } from "./category-field";
import { useEditorWords } from "./editor-words";
import { Fold } from "./fold";
import { TagsField } from "./tags-field";

export type Websites = {
  /** Those the member may choose from and those the post is on, by name. */
  list: Website[];
  /** How many more the post is on that the member may not change. */
  others: number;
  /** Whether the member may put the post on another website or take it off one now. */
  canChoose: boolean;
};

export type ErrorOf = (field: Problem["field"], app?: string) => string | undefined;

/** The id of a control of one website. Those of the main one have none of the website's name in them. */
export const websiteFieldId = (field: string, app?: string) =>
  app === undefined ? `post-${field}` : `post-${field}-${app}`;

/** What a post has on one website only: its category, its tags and its date. */
export function WebsiteWords({
  website,
  app,
  value,
  readOnly,
  errorFor,
  onAdd,
  onChange,
}: {
  website: Website;
  /** Absent for the main website. */
  app?: string;
  value: Pick<SiteFields, "category" | "tags" | "date">;
  readOnly: boolean;
  errorFor: ErrorOf;
  onAdd?: AddCategory;
  onChange: (change: Partial<SiteFields>) => void;
}) {
  const t = useEditorWords();
  const id = (field: string) => websiteFieldId(field, app);
  return (
    <>
      <CategoryField
        id={id("category")}
        website={website}
        value={value.category}
        readOnly={readOnly}
        onAdd={onAdd}
        onChange={(category) => onChange({ category })}
      />
      <TagsField
        id={id("tags")}
        tags={value.tags}
        offered={website.tags}
        website={website.name}
        readOnly={readOnly}
        onChange={(tags) => onChange({ tags })}
      />
      <Field id={id("date")} label={t.dateLabel} error={errorFor("date", app)}>
        <Input
          type="date"
          value={value.date}
          readOnly={readOnly}
          onChange={(e) => onChange({ date: e.target.value })}
        />
      </Field>
    </>
  );
}

/** The websites beside the main one. Each ticked one gets the same text, with its own category, tags, link and date. */
export function WebsitesPanel({
  main,
  site: profile,
  websites,
  fields,
  canWrite,
  inStudio,
  errorFor,
  onAdd,
  onChange,
}: {
  main: string;
  site: SiteView | null;
  websites: Websites;
  fields: PostFields;
  canWrite: boolean;
  /** Posts are kept in the Studio. If not, a post is on one website, and one it is still on beside it can only be unticked. */
  inStudio: boolean;
  errorFor: ErrorOf;
  onAdd?: AddCategory;
  onChange: (change: (fields: PostFields) => PostFields) => void;
}) {
  const t = useEditorWords();
  /** What an unticked website had, so ticking it again brings it back. */
  const before = useRef(new Map<string, PostSite>());
  /** An unticked one stays in the list, so a wrong click can be taken back. */
  const [atStart] = useState(() => new Set(fields.sites.map((s) => s.app)));
  const canChoose = canWrite && websites.canChoose;
  const siteOf = (app: string) => fields.sites.find((s) => s.app === app);
  const rows = websites.list.filter(
    (w) => w.slug !== main && (inStudio ? siteOf(w.slug) || (canChoose && !w.blogOff) : atStart.has(w.slug)),
  );
  if (rows.length === 0 && websites.others === 0) return null;

  function tick(website: Website, on: boolean) {
    if (on) {
      const site = before.current.get(website.slug) ?? firstOn(fields, website);
      return onChange((f) => withSite(f, site));
    }
    const site = siteOf(website.slug);
    if (site) before.current.set(website.slug, site);
    onChange((f) => withoutSite(f, website.slug));
  }

  return (
    <Fold title={t.websitesTitle} testId="websites" startsOpen>
      {rows.length > 0 ? (
        <p className="text-xs text-text-2">{inStudio ? t.websitesHelp : t.websitesOnGithub}</p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="m-0 grid list-none p-0">
          {rows.map((website) => {
            const site = siteOf(website.slug);
            const id = websiteFieldId("website", website.slug);
            const blogOff = website.blogOff === true;
            const change = (next: Partial<SiteFields>) =>
              onChange((f) => {
                const now = f.sites.find((s) => s.app === website.slug);
                return now ? withSite(f, { ...now, ...next }) : f;
              });
            return (
              <li key={website.slug} data-testid={`website-${website.slug}`}>
                <label
                  htmlFor={id}
                  className="-mx-2 flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:hover:bg-transparent touch:min-h-tap"
                >
                  <input
                    id={id}
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={site !== undefined}
                    disabled={!canChoose || blogOff}
                    aria-describedby={blogOff ? `${id}-off` : undefined}
                    onChange={(e) => tick(website, e.target.checked)}
                  />
                  <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{website.name}</span>
                </label>
                {blogOff ? (
                  <p id={`${id}-off`} className="pb-2 text-xs text-text-2">
                    {t.websiteBlogOff}
                  </p>
                ) : null}
                {site && inStudio ? (
                  <div
                    role="group"
                    aria-label={t.websiteSettings(website.name)}
                    className="mt-1 mb-3 grid gap-4 rounded-md border border-border p-3 @xl:grid-cols-2 @3xl:grid-cols-1"
                  >
                    <WebsiteWords
                      website={website}
                      app={website.slug}
                      value={site}
                      readOnly={!canWrite || blogOff}
                      errorFor={errorFor}
                      onAdd={onAdd}
                      onChange={change}
                    />
                    <Field
                      id={websiteFieldId("slug", website.slug)}
                      label={t.slugLabel}
                      help={t.slugHelp(linkOf(profile, website.slug, site.slug))}
                      error={errorFor("slug", website.slug)}
                    >
                      <Input
                        value={site.slug}
                        readOnly={!canWrite || blogOff}
                        maxLength={63}
                        onChange={(e) => change({ slug: e.target.value.toLowerCase() })}
                      />
                    </Field>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {websites.others > 0 ? (
        <p className="text-sm text-text-2" data-testid="websites-others">
          {t.websitesOthers(websites.others)}
        </p>
      ) : null}
      {inStudio && fields.sites.length + websites.others > 0 && !fields.canonicalUrl.trim() ? (
        <p className="text-xs text-text-2" data-testid="websites-canonical">
          {t.websitesCanonical}
        </p>
      ) : null}
    </Fold>
  );
}
