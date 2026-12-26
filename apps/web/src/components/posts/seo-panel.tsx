"use client";

import type { PostFields } from "@studio/core/blog/draft";
import { parseTags, searchPreview, SEARCH_TITLE_MAX } from "@studio/core/blog/seo";
import { Field, Input } from "@studio/ui";
import type { SiteView } from "@studio/core/site/profile";
import { useState } from "react";
import { editorText as t } from "../../lib/editor-text";
import { Fold } from "./fold";

type Props = {
  site: SiteView | null;
  app: string;
  fields: PostFields;
  canWrite: boolean;
  canonicalError?: string;
  onChange: <K extends keyof PostFields>(key: K, value: PostFields[K]) => void;
};

function Result({ preview, testId }: { preview: ReturnType<typeof searchPreview>; testId: string }) {
  return (
    <div className="grid gap-0.5 rounded-md border border-border p-3" data-testid={testId}>
      <p className="text-xs text-text-2 [overflow-wrap:anywhere]" data-testid={`${testId}-address`}>
        {preview.address}
      </p>
      <p className="text-md font-medium text-link [overflow-wrap:anywhere]" data-testid={`${testId}-title`}>
        {preview.title}
      </p>
      <p className="text-sm text-text-2 [overflow-wrap:anywhere]" data-testid={`${testId}-description`}>
        {preview.description || "\u00a0"}
      </p>
    </div>
  );
}

/** The search result preview and the search fields. A note names those that are not sent to the site. */
export function SeoPanel({ site, app, fields, canWrite, canonicalError, onChange }: Props) {
  const [tagsText, setTagsText] = useState(fields.tags.join(", "));
  const preview = searchPreview({
    site,
    app,
    slug: fields.slug,
    title: fields.title,
    description: fields.description,
  });
  const withSeo = fields.seoTitle.trim()
    ? searchPreview({ site, app, slug: fields.slug, title: fields.seoTitle, description: fields.description })
    : null;
  const kept = [
    ...(site?.sent.seoTitle ? [] : [t.seoTitleLabel]),
    ...(site?.sent.canonicalUrl ? [] : [t.canonicalLabel]),
    ...(site?.sent.tags ? [] : [t.tagsLabel]),
  ];

  return (
    <Fold title={t.seoTitle} testId="seo">
      <p className="text-sm text-text-2">{t.seoIntro}</p>
      <div className="grid gap-3" aria-label={t.seoPreviewLabel} role="group">
        <p className="text-sm font-medium">{t.seoPreviewLabel}</p>
        <p className="text-xs text-text-2">{t.seoPreviewNote}</p>
        <Result preview={preview} testId="seo-preview" />
        {withSeo ? (
          <>
            <p className="text-xs text-text-2">
              {t.seoPreviewSeoTitle}. {site?.sent.seoTitle ? t.seoPreviewSeoSent : t.seoPreviewSeoNote}
            </p>
            <Result preview={withSeo} testId="seo-preview-seo" />
          </>
        ) : null}
      </div>
      {kept.length > 0 ? (
        <p className="text-sm font-medium" data-testid="not-on-site">
          {t.notOnSite(kept)}
        </p>
      ) : null}
      <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-1">
        <Field
          id="post-seo-title"
          label={t.seoTitleLabel}
          help={`${t.seoTitleHelp} ${fields.seoTitle.trim().length} / ${SEARCH_TITLE_MAX}`}
        >
          <Input
            value={fields.seoTitle}
            readOnly={!canWrite}
            maxLength={300}
            onChange={(e) => onChange("seoTitle", e.target.value)}
          />
        </Field>
        <Field id="post-canonical" label={t.canonicalLabel} help={t.canonicalHelp} error={canonicalError}>
          <Input
            type="url"
            inputMode="url"
            value={fields.canonicalUrl}
            readOnly={!canWrite}
            maxLength={500}
            onChange={(e) => onChange("canonicalUrl", e.target.value)}
          />
        </Field>
      </div>
      <Field id="post-tags" label={t.tagsLabel} help={t.tagsHelp}>
        <Input
          value={tagsText}
          readOnly={!canWrite}
          onChange={(e) => {
            setTagsText(e.target.value);
            onChange("tags", parseTags(e.target.value));
          }}
        />
      </Field>
    </Fold>
  );
}
