"use client";

import type { Problem } from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import { FIELD_LIMITS } from "@studio/core/blog/limits";
import { SEARCH_DESCRIPTION_MAX, SEARCH_TITLE_MAX, searchPreview } from "@studio/core/blog/seo";
import { seoReport, toneOf, type SeoGroup } from "@studio/core/blog/seo-score";
import type { SiteView } from "@studio/core/site/profile";
import {
  Badge,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  Field,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@studio/ui";
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { linkOf } from "../../lib/post-websites";
import { useEditorWords } from "./editor-words";
import { PANEL_TITLE } from "./panel";

export type SeoTab = "general" | "advanced" | "social";
const TABS: SeoTab[] = ["general", "advanced", "social"];

type Props = {
  site: SiteView | null;
  app: string;
  fields: PostFields;
  body: string;
  /** The address of the cover's picture, when it is one of the files. */
  coverSrc: string | null;
  canWrite: boolean;
  /** The link belongs to the website, which a member who may not publish cannot change on a live post. */
  canChangeLink: boolean;
  /** The longest description the site takes; null when it takes any. */
  descriptionMax: number | null;
  /** The AI writing help of the description. */
  descriptionHelp: ReactNode;
  /** Chosen by the editor, which has to open the right one for a field with a problem. */
  tab: SeoTab;
  onTab: (tab: SeoTab) => void;
  errorFor: (field: Problem["field"]) => string | undefined;
  onChange: <K extends keyof PostFields>(key: K, value: PostFields[K]) => void;
};

const CHEVRON =
  "flex-none text-text-2 transition-transform duration-(--motion-fast) motion-reduce:transition-none";
const SUMMARY =
  "flex cursor-pointer list-none items-center gap-3 -outline-offset-2 hover:bg-hover active:bg-pressed touch:min-h-tap [&::-webkit-details-marker]:hidden";

/** How much of the room in a search result a text takes. The number beside it says the same in words. */
function Room({ used, max }: { used: number; max: number }) {
  return (
    <span aria-hidden="true" className="mt-1.5 block h-1 overflow-hidden rounded-[2px] bg-surface-2">
      <span
        className={`block h-full ${used > max ? "bg-warn" : "bg-ok"}`}
        style={{ width: `${Math.min(100, (used * 100) / max)}%` }}
      />
    </span>
  );
}

function Checks({ group, open }: { group: SeoGroup; open: boolean }) {
  const t = useEditorWords();
  const [atStart] = useState(open);
  const wrong = group.checks.filter((c) => !c.ok).length;
  return (
    <details open={atStart} className="group/checks border-t border-border" data-testid={`seo-${group.id}`}>
      <summary className={`${SUMMARY} min-h-11 px-4`}>
        <h3 className="flex-1 font-sans text-sm font-medium">{t.seoGroups[group.id]}</h3>
        <Badge tone={wrong === 0 ? "ok" : "warn"}>{wrong === 0 ? t.seoAllGood : t.seoToFix(wrong)}</Badge>
        <ChevronDownIcon size={18} className={`${CHEVRON} group-open/checks:rotate-180`} />
      </summary>
      <ul className="m-0 grid list-none gap-2 px-4 pt-1 pb-4 text-sm">
        {group.checks.map((check) => (
          <li key={check.id} className="flex items-start gap-2" data-ok={check.ok}>
            <span className={`mt-0.5 flex-none ${check.ok ? "text-ok" : "text-crit"}`}>
              {check.ok ? <CheckIcon size={16} /> : <CloseIcon size={16} />}
            </span>
            <span>
              <span className="sr-only">{check.ok ? t.seoDone : t.seoOpen} </span>
              {check.message}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The search settings of a post, below its text: how it looks in a search result, the fields that change it, and what
 * would help it to be found. The score is worked out here from the text; nothing is sent anywhere.
 */
export function SeoBox({
  site,
  app,
  fields,
  body,
  coverSrc,
  canWrite,
  canChangeLink,
  descriptionMax,
  descriptionHelp,
  tab,
  onTab,
  errorFor,
  onChange,
}: Props) {
  const t = useEditorWords();
  const [snippetOpen] = useState(canWrite && fields.description.trim() === "");
  // A long text is measured after the letter just typed is on the screen.
  const text = useDeferredValue(body);
  const { score, groups } = useMemo(
    () =>
      seoReport({
        keyword: fields.focusKeyword,
        title: fields.title,
        seoTitle: fields.seoTitle,
        slug: fields.slug,
        description: fields.description,
        coverAlt: fields.cover ? fields.coverAlt : "",
        body: text,
        siteUrl: site?.siteUrl || null,
      }),
    [fields, text, site],
  );
  const keyword = fields.focusKeyword.trim();
  const shownTitle = fields.seoTitle.trim() || fields.title;
  const preview = searchPreview({
    site,
    app,
    slug: fields.slug,
    title: shownTitle,
    description: fields.description,
  });
  const titleUsed = shownTitle.trim().length;
  const descriptionUsed = fields.description.trim().length;

  return (
    <details open className="group/seo rounded-lg border border-border" data-testid="seo">
      <summary className={`${SUMMARY} min-h-12 rounded-lg px-4`}>
        <h2 className={`flex-1 ${PANEL_TITLE}`}>{t.seo}</h2>
        {keyword ? (
          <Badge tone={toneOf(score)} data-testid="seo-score">
            <span className="sr-only">{t.seoScoreLabel(score)}</span>
            <span aria-hidden="true">{t.seoScore(score)}</span>
          </Badge>
        ) : (
          <span className="text-xs text-text-2" data-testid="seo-score">
            {t.seoNoScore}
          </span>
        )}
        <ChevronDownIcon size={18} className={`${CHEVRON} group-open/seo:rotate-180`} />
      </summary>

      <Tabs value={tab} onValueChange={(next) => onTab(next as SeoTab)}>
        <TabsList aria-label={t.seoTabsLabel} className="border-t px-3">
          {TABS.map((name) => (
            <TabsTrigger key={name} value={name}>
              {t.seoTabs[name]}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* All three stay on the page, so a field with a problem is there to be shown. */}
        <TabsContent value="general" forceMount className="data-[state=inactive]:hidden">
          <div className="grid gap-4 px-4 pb-4">
            <div className="grid gap-2" role="group" aria-label={t.seoPreviewLabel}>
              <p className="text-sm font-medium">{t.seoPreviewLabel}</p>
              <div className="grid gap-0.5 rounded-md border border-border p-3" data-testid="seo-preview">
                <p className="text-xs text-text-2 [overflow-wrap:anywhere]" data-testid="seo-preview-address">
                  {preview.address}
                </p>
                <p
                  className="text-md font-medium text-link [overflow-wrap:anywhere]"
                  data-testid="seo-preview-title"
                >
                  {preview.title}
                </p>
                <p
                  className="text-sm text-text-2 [overflow-wrap:anywhere]"
                  data-testid="seo-preview-description"
                >
                  {preview.description || "\u00a0"}
                </p>
              </div>
              {fields.seoTitle.trim() && !site?.sent.seoTitle ? (
                <p className="text-xs text-text-2" data-testid="not-on-site">
                  {t.seoTitleNotSent}
                </p>
              ) : null}
            </div>

            <details open={snippetOpen} className="group/snippet rounded-md border border-border">
              <summary className={`${SUMMARY} min-h-9 rounded-md px-3 text-sm font-medium`}>
                <span className="flex-1">{t.snippetEdit}</span>
                <ChevronDownIcon size={16} className={`${CHEVRON} group-open/snippet:rotate-180`} />
              </summary>
              <div className="grid gap-4 border-t border-border p-3">
                <Field
                  id="post-seo-title"
                  label={t.seoTitleLabel}
                  help={
                    <>
                      {t.seoTitleHelp}{" "}
                      <span className="tabular-nums">{t.used(titleUsed, SEARCH_TITLE_MAX)}</span>
                      <Room used={titleUsed} max={SEARCH_TITLE_MAX} />
                    </>
                  }
                >
                  <Input
                    value={fields.seoTitle}
                    placeholder={fields.title}
                    readOnly={!canWrite}
                    maxLength={300}
                    onChange={(e) => onChange("seoTitle", e.target.value)}
                  />
                </Field>
                <Field
                  id="post-slug"
                  label={t.slugLabel}
                  help={t.slugHelp(linkOf(site, app, fields.slug))}
                  error={errorFor("slug")}
                >
                  <Input
                    value={fields.slug}
                    readOnly={!canChangeLink}
                    maxLength={63}
                    onChange={(e) => onChange("slug", e.target.value.toLowerCase())}
                  />
                </Field>
                <div className="grid min-w-0 content-start gap-2">
                  <Field
                    id="post-description"
                    label={t.descriptionLabel}
                    error={errorFor("description")}
                    help={
                      <>
                        {t.descriptionHelp}{" "}
                        <span
                          data-testid="description-counter"
                          className={`tabular-nums ${
                            descriptionMax !== null && descriptionUsed > descriptionMax
                              ? "font-medium text-crit"
                              : ""
                          }`}
                        >
                          {t.used(descriptionUsed, descriptionMax ?? SEARCH_DESCRIPTION_MAX)}
                        </span>
                        <Room used={descriptionUsed} max={descriptionMax ?? SEARCH_DESCRIPTION_MAX} />
                      </>
                    }
                  >
                    <Textarea
                      value={fields.description}
                      readOnly={!canWrite}
                      rows={3}
                      onChange={(e) => onChange("description", e.target.value)}
                    />
                  </Field>
                  {descriptionHelp}
                </div>
              </div>
            </details>

            <Field id="post-keyword" label={t.keywordLabel} help={t.keywordHelp}>
              <Input
                value={fields.focusKeyword}
                readOnly={!canWrite}
                maxLength={100}
                autoComplete="off"
                onChange={(e) => onChange("focusKeyword", e.target.value)}
              />
            </Field>
          </div>
          {groups.map((group) => (
            <Checks key={group.id} group={group} open={group.id === "basic"} />
          ))}
        </TabsContent>

        <TabsContent value="advanced" forceMount className="data-[state=inactive]:hidden">
          <div className="grid gap-4 px-4 pb-4">
            <Field
              id="post-canonical"
              label={t.canonicalLabel}
              help={
                site?.sent.canonicalUrl
                  ? t.canonicalHelp
                  : `${t.canonicalHelp} ${t.notOnSite(`${t.canonicalLabel} is`)}`
              }
              error={errorFor("canonicalUrl")}
            >
              <Input
                type="url"
                inputMode="url"
                value={fields.canonicalUrl}
                readOnly={!canWrite}
                maxLength={500}
                onChange={(e) => onChange("canonicalUrl", e.target.value)}
              />
            </Field>
            <Field
              id="post-schema"
              label={t.schemaLabel}
              help={t.schemaHelp}
              error={errorFor("schemaMarkup")}
            >
              <Textarea
                value={fields.schemaMarkup}
                readOnly={!canWrite}
                rows={8}
                maxLength={FIELD_LIMITS.schemaMarkup}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                onChange={(e) => onChange("schemaMarkup", e.target.value)}
              />
            </Field>
          </div>
        </TabsContent>

        <TabsContent value="social" forceMount className="px-4 pb-4 data-[state=inactive]:hidden">
          <div className="grid gap-3">
            <div
              role="group"
              aria-label={t.socialPreviewLabel}
              className="max-w-md overflow-hidden rounded-md border border-border"
              data-testid="social-preview"
            >
              {coverSrc ? (
                <img
                  src={coverSrc}
                  alt={fields.coverAlt}
                  width={480}
                  height={252}
                  className="aspect-[1.91/1] w-full bg-surface-2 object-cover"
                />
              ) : (
                <p className="grid aspect-[1.91/1] place-items-center bg-surface-2 text-sm text-text-2">
                  {t.coverNone}
                </p>
              )}
              <div className="grid gap-0.5 p-3">
                <p className="text-sm font-medium [overflow-wrap:anywhere]">{preview.title}</p>
                <p className="text-xs text-text-2 [overflow-wrap:anywhere]">{preview.description}</p>
              </div>
            </div>
            <p className="text-xs text-text-2">{t.socialNote}</p>
          </div>
        </TabsContent>
      </Tabs>
    </details>
  );
}
