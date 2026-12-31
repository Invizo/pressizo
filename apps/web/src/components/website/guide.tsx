"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Select } from "@studio/ui";
import { useState, type ReactNode } from "react";
import type { ErrorRow, FieldRow, WebsiteReference } from "../../lib/website-reference";
import {
  categoriesAnswer,
  categoriesRequest,
  envExample,
  errorAnswer,
  LANGUAGES,
  type Language,
  listAnswer,
  listRequest,
  NO_APP,
  postAnswer,
  postRequest,
  unchangedRequest,
  websiteText as t,
} from "../../lib/website-text";
import type { AppOption } from "../tools/tokens";
import { Address, CodePanel, type Panel } from "./code-panel";

export type WebsiteLimits = { wrongKeys: number; places: number; pictures: number };

const link = "inline-flex items-center font-medium text-link touch:min-h-tap touch:min-w-tap";
const SECTIONS = [
  ["website-key", t.keyTitle],
  ["website-list", t.listTitle],
  ["website-post", t.postTitle],
  ["website-categories", t.categoriesTitle],
  ["website-pictures", t.picturesTitle],
  ["website-errors", t.errorsTitle],
  ["website-copy", t.copyTitle],
  ["website-leaves", t.leavesTitle],
  ["website-limits", t.limitsTitle],
] as const;

/** Words on the left, what is sent and comes back on the right. Below each other where there is no room. */
function Part({
  id,
  title,
  children,
  aside,
}: {
  id: (typeof SECTIONS)[number][0];
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={`grid items-start gap-x-8 gap-y-5 border-t border-border pt-6 ${aside ? "@3xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]" : ""}`}
    >
      <div className="grid min-w-0 gap-4">
        <h2 id={id} className="scroll-mt-20 text-md font-strong">
          {title}
        </h2>
        {children}
      </div>
      {aside ? <div className="grid min-w-0 gap-4">{aside}</div> : null}
    </section>
  );
}

const Words = ({ children }: { children: ReactNode }) => (
  <p className="max-w-[70ch] text-text-2 [overflow-wrap:anywhere]">{children}</p>
);

function Fields({ title, rows }: { title?: string; rows: readonly FieldRow[] }) {
  return (
    <div className="grid gap-1">
      {title ? <h3 className="font-strong">{title}</h3> : null}
      <dl className="m-0 grid divide-y divide-border">
        {rows.map((row) => (
          <div key={row.name} className="grid gap-0.5 py-2.5">
            <dt className="flex flex-wrap items-baseline gap-x-2">
              <code className="font-mono text-sm font-strong">{row.name}</code>
              <span className="text-xs text-text-2">{[row.type, row.rule].filter(Boolean).join(", ")}</span>
            </dt>
            <dd className="m-0 text-text-2">
              {row.about}
              {row.fields ? (
                <div className="mt-2 rounded-md border border-border px-3">
                  <Fields rows={row.fields} />
                </div>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function List({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div className="grid content-start gap-2">
      <h3 className="font-strong">{title}</h3>
      <ul className="m-0 grid list-disc gap-1 pl-5 text-text-2">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

const answers = (
  ok: string,
  errors: readonly ErrorRow[],
  statuses: readonly number[],
): [Panel, ...Panel[]] => [
  { id: "200", label: "200", code: ok, kind: "json" },
  ...statuses.flatMap((status): Panel[] => {
    const error = errors.find((e) => e.status === status);
    return error
      ? [
          {
            id: String(status),
            label: String(status),
            code: errorAnswer(error.code, error.message),
            kind: "json",
          },
        ]
      : [];
  }),
];

/** For whoever builds the website, with or without the right to make keys. It holds nothing about single keys. */
export function WebsiteGuide({
  apps,
  only,
  startWith,
  host,
  limits,
  reference,
}: {
  apps: readonly AppOption[];
  /** The website that is chosen in the sidebar. The examples are for it, and there is nothing left to choose here. */
  only: AppOption | null;
  /** The app of the newest key, so the examples fit the key that was just made. */
  startWith?: string | undefined;
  host: string;
  limits: WebsiteLimits;
  reference: WebsiteReference;
}) {
  const [picked, setPicked] = useState((apps.find((a) => a.slug === startWith) ?? apps[0])?.slug ?? NO_APP);
  const app = only?.slug ?? picked;
  const [language, setLanguage] = useState<string>(LANGUAGES[0].id);
  const address = `${host}/api/content/v1/${app}/posts`;
  const request = (examples: Record<Language, (app: string) => string>) => {
    const [first, ...rest] = LANGUAGES.map(({ id, label }): Panel => ({
      id,
      label,
      code: examples[id](app),
      kind: id === "curl" ? "shell" : "js",
    }));
    return [first!, ...rest] as [Panel, ...Panel[]];
  };
  return (
    <>
      <div className="mt-4 grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="grid min-w-0 flex-1 basis-72 gap-1">
            <h2 className="font-display text-lg font-strong">{t.guideTitle}</h2>
            <Words>{only ? t.guideIntroFor(only.name) : t.guideIntro}</Words>
          </div>
          {!only && apps.length > 0 ? (
            <div className="w-full max-w-60">
              <Field id="guide-app" label={t.appLabel}>
                <Select
                  options={apps.map((a) => ({ value: a.slug, label: a.name }))}
                  value={app}
                  onValueChange={setPicked}
                />
              </Field>
            </div>
          ) : null}
        </div>
        <nav aria-label={t.onThisPage} className="flex flex-wrap gap-x-5 gap-y-1">
          {SECTIONS.map(([id, title]) => (
            <a key={id} href={`#${id}`} className={link}>
              {title}
            </a>
          ))}
          <a href="/api/content/v1/openapi.json" className={link}>
            {t.description}
          </a>
        </nav>
      </div>

      <Part
        id="website-key"
        title={t.keyTitle}
        aside={
          <CodePanel
            title={t.envLabel}
            label={t.envLabel}
            panels={[{ id: "env", label: t.envLabel, code: envExample(host), kind: "shell" }]}
          />
        }
      >
        <Words>{t.keyBody}</Words>
        <Words>{t.keyWarning}</Words>
      </Part>

      <Part
        id="website-list"
        title={t.listTitle}
        aside={
          <>
            <CodePanel
              title={t.request}
              label={`${t.request}: ${t.listTitle}`}
              panels={request(listRequest)}
              value={language}
              onValueChange={setLanguage}
            />
            <CodePanel
              title={t.answer}
              label={`${t.answer}: ${t.listTitle}`}
              panels={answers(listAnswer(host, app), reference.errors, [400, 401, 429, 503])}
            />
          </>
        }
      >
        <Words>{t.listBody}</Words>
        <Address label={t.listAddress} value={address} />
        <Fields title={t.query} rows={reference.query} />
        <Fields title={t.listFields} rows={reference.listed} />
        <Words>{t.nextCursor}</Words>
      </Part>

      <Part
        id="website-post"
        title={t.postTitle}
        aside={
          <>
            <CodePanel
              title={t.request}
              label={`${t.request}: ${t.postTitle}`}
              panels={request(postRequest)}
              value={language}
              onValueChange={setLanguage}
            />
            <CodePanel
              title={t.answer}
              label={`${t.answer}: ${t.postTitle}`}
              panels={answers(postAnswer(host, app), reference.errors, [401, 404, 429, 503])}
            />
          </>
        }
      >
        <Words>{t.postBody}</Words>
        <Address label={t.postAddress} value={`${address}/{slug}`} />
        <Fields title={t.query} rows={reference.slug} />
        <Fields title={t.postFields} rows={reference.text} />
      </Part>

      <Part
        id="website-categories"
        title={t.categoriesTitle}
        aside={
          <>
            <CodePanel
              title={t.request}
              label={`${t.request}: ${t.categoriesTitle}`}
              panels={request(categoriesRequest)}
              value={language}
              onValueChange={setLanguage}
            />
            <CodePanel
              title={t.answer}
              label={`${t.answer}: ${t.categoriesTitle}`}
              panels={answers(categoriesAnswer(), reference.errors, [401, 429, 503])}
            />
          </>
        }
      >
        <Words>{t.categoriesBody}</Words>
        <Address label={t.categoriesAddress} value={`${host}/api/content/v1/${app}/categories`} />
        <Fields title={t.categoriesFields} rows={reference.categories} />
        <Words>{t.categoriesFilter}</Words>
        <Words>{t.categoriesRenamed}</Words>
      </Part>

      <Part id="website-pictures" title={t.picturesTitle}>
        <Words>{t.picturesBody}</Words>
      </Part>

      <Part id="website-errors" title={t.errorsTitle}>
        <Words>{t.errorsBody}</Words>
        <dl className="m-0 grid divide-y divide-border">
          {reference.errors.map((e) => (
            <div key={e.code} className="grid gap-x-6 gap-y-1 py-2.5 @xl:grid-cols-[16rem_1fr]">
              <dt className="flex flex-wrap items-baseline gap-x-3 font-mono text-sm">
                <span className="font-strong">{e.status}</span> <span>{e.code}</span>
              </dt>
              <dd className="m-0 max-w-[75ch] text-text-2">{e.about}</dd>
            </div>
          ))}
        </dl>
      </Part>

      <Part
        id="website-copy"
        title={t.copyTitle}
        aside={
          <CodePanel
            title={t.copyLabel}
            label={t.copyLabel}
            panels={[{ id: "etag", label: t.copyLabel, code: unchangedRequest(app), kind: "shell" }]}
          />
        }
      >
        <Words>{t.copyBody}</Words>
        <Words>{t.copyMark}</Words>
      </Part>

      <Part id="website-leaves" title={t.leavesTitle}>
        <div className="grid gap-5 @xl:grid-cols-2">
          <List title={t.sent} items={t.sentList} />
          <List title={t.neverSent} items={t.neverSentList} />
        </div>
      </Part>

      <Part id="website-limits" title={t.limitsTitle}>
        <dl className="m-0 grid divide-y divide-border">
          {t.limits(limits).map(([term, text]) => (
            <div key={term} className="grid gap-x-6 gap-y-1 py-3 first:pt-0 @xl:grid-cols-[16rem_1fr]">
              <dt className="font-medium">{term}</dt>
              <dd className="m-0 max-w-[75ch] text-text-2">{text}</dd>
            </div>
          ))}
        </dl>
        <Dialog>
          <DialogTrigger asChild>
            <Button className="justify-self-start">{t.shield}</Button>
          </DialogTrigger>
          <DialogContent
            title={t.shieldTitle}
            footer={
              <DialogClose asChild>
                <Button variant="primary">{t.close}</Button>
              </DialogClose>
            }
          >
            <ol className="m-0 grid list-decimal gap-2 pl-5 [overflow-wrap:anywhere]">
              {t.shieldList.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
          </DialogContent>
        </Dialog>
      </Part>
    </>
  );
}
