"use client";

import type { Problem } from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import type { PostSite } from "@studio/core/blog/sites";
import { Field, Input, selectClass } from "@studio/ui";
import { useRef, useState } from "react";
import { firstOn, withoutSite, withSite, type SiteFields, type Website } from "../../lib/post-websites";
import { useEditorWords } from "./editor-words";
import { TagsField } from "./tags-field";

export type Websites = {
  /** Those the member may choose from and those the post is on, by name. */
  list: Website[];
  /** How many more the post is on that the member may not change. */
  others: number;
  /** Whether the member may put the post on another website or take it off one now. */
  canChoose: boolean;
};

type ErrorOf = (field: Problem["field"], app?: string) => string | undefined;

/** The id of a control of one website. Those of the main one have none of the website's name in them. */
export const websiteFieldId = (field: string, app?: string) =>
  app === undefined ? `post-${field}` : `post-${field}-${app}`;

function SiteSettings({
  website,
  app,
  value,
  readOnly,
  errorFor,
  onChange,
}: {
  website: Website;
  /** Absent for the main website. */
  app?: string;
  value: SiteFields;
  readOnly: boolean;
  errorFor: ErrorOf;
  onChange: (change: Partial<SiteFields>) => void;
}) {
  const t = useEditorWords();
  const id = (field: string) => websiteFieldId(field, app);
  const { categories } = website;
  const own = value.category && !categories.includes(value.category) ? value.category : null;
  return (
    <div className="grid gap-4 @xl:grid-cols-2 @3xl:grid-cols-1">
      <Field
        id={id("category")}
        label={t.categoryLabel}
        help={categories.length === 0 && !readOnly ? t.categoryNone(website.name) : undefined}
      >
        <select
          className={selectClass}
          value={value.category}
          disabled={readOnly || (categories.length === 0 && !own)}
          onChange={(e) => onChange({ category: e.target.value })}
        >
          <option value="">{t.categoryEmpty}</option>
          {own ? <option value={own}>{t.categoryOwn(own)}</option> : null}
          {categories.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <TagsField
        id={id("tags")}
        tags={value.tags}
        offered={website.tags}
        website={website.name}
        readOnly={readOnly}
        onChange={(tags) => onChange({ tags })}
      />
      <Field id={id("slug")} label={t.slugLabel} help={t.siteSlugHelp} error={errorFor("slug", app)}>
        <Input
          value={value.slug}
          readOnly={readOnly}
          maxLength={63}
          onChange={(e) => onChange({ slug: e.target.value.toLowerCase() })}
        />
      </Field>
      <Field id={id("date")} label={t.dateLabel} error={errorFor("date", app)}>
        <Input
          type="date"
          value={value.date}
          readOnly={readOnly}
          onChange={(e) => onChange({ date: e.target.value })}
        />
      </Field>
    </div>
  );
}

/** The websites a post is on. Each ticked one shows its own category, tags, address and date. */
export function WebsitesPanel({
  main,
  websites,
  fields,
  canWrite,
  inStudio,
  errorFor,
  onChange,
}: {
  main: string;
  websites: Websites;
  fields: PostFields;
  canWrite: boolean;
  /** Posts are kept in the Studio. If not, a post is on one website, and one it is still on beside it can only be unticked. */
  inStudio: boolean;
  errorFor: ErrorOf;
  onChange: (change: (fields: PostFields) => PostFields) => void;
}) {
  const t = useEditorWords();
  /** What an unticked website had, so ticking it again brings it back. */
  const before = useRef(new Map<string, PostSite>());
  /** An unticked one stays in the list, so a wrong click can be taken back. */
  const [atStart] = useState(() => new Set(fields.sites.map((s) => s.app)));
  const canChoose = canWrite && websites.canChoose;
  const siteOf = (app: string) => fields.sites.find((s) => s.app === app);
  const rows = websites.list
    .filter((w) =>
      inStudio
        ? w.slug === main || siteOf(w.slug) || (canChoose && !w.blogOff)
        : w.slug !== main && atStart.has(w.slug),
    )
    // The main one first, the others stay by name.
    .sort((a, b) => Number(b.slug === main) - Number(a.slug === main));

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
    <section
      aria-labelledby="websites-title"
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
      data-testid="websites"
    >
      <div className="grid gap-1">
        <h2 id="websites-title" className="text-md font-strong">
          {t.websitesTitle}
        </h2>
        <p className="text-xs text-text-2">
          {!inStudio ? t.websitesOnGithub : rows.length > 1 ? t.websitesHelp : t.websitesHelpOne}
        </p>
      </div>
      <ul className="grid divide-y divide-border">
        {rows.map((website) => {
          const isMain = website.slug === main;
          const site = isMain ? fields : siteOf(website.slug);
          const id = websiteFieldId("website", website.slug);
          const blogOff = !isMain && website.blogOff === true;
          return (
            <li
              key={website.slug}
              className="grid gap-3 py-2 last:pb-0"
              data-testid={`website-${website.slug}`}
            >
              {rows.length > 1 || !isMain ? (
                <label
                  htmlFor={id}
                  className="-mx-2 flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:hover:bg-transparent"
                >
                  <input
                    id={id}
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={site !== undefined}
                    disabled={isMain || !canChoose || blogOff}
                    aria-describedby={blogOff ? `${id}-off` : undefined}
                    onChange={(e) => tick(website, e.target.checked)}
                  />
                  <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{website.name}</span>
                  {isMain ? <span className="ms-auto text-xs text-text-2">{t.websiteMain}</span> : null}
                </label>
              ) : (
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{website.name}</p>
              )}
              {blogOff ? (
                <p id={`${id}-off`} className="text-xs text-text-2">
                  {t.websiteBlogOff}
                </p>
              ) : null}
              {site && inStudio ? (
                <div className="pb-2" role="group" aria-label={t.websiteSettings(website.name)}>
                  <SiteSettings
                    key={`${website.slug}|${isMain}`}
                    website={website}
                    app={isMain ? undefined : website.slug}
                    value={site}
                    readOnly={!canWrite || blogOff}
                    errorFor={errorFor}
                    onChange={(change) =>
                      onChange((f) => {
                        if (isMain) return { ...f, ...change };
                        const now = f.sites.find((s) => s.app === website.slug);
                        return now ? withSite(f, { ...now, ...change }) : f;
                      })
                    }
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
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
    </section>
  );
}
