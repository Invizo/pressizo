"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@studio/ui";
import { useState, type ReactNode } from "react";
import {
  answerExample,
  envExample,
  NO_APP,
  REQUEST_EXAMPLES,
  websiteText as t,
} from "../../lib/website-text";
import { CopyText } from "../tools/copy-text";
import type { AppOption } from "../tools/tokens";

export type WebsiteLimits = { wrongKeys: number; places: number; pictures: number };

const card = "grid gap-4 rounded-lg bg-surface p-4 shadow-card desktop:p-5";
const lines = (text: string) => text.split("\n").length;

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="grid gap-3 border-t border-border pt-4">
      <h3 className="font-strong">{title}</h3>
      {children}
    </li>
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

/** For whoever builds the website, with or without the right to make keys. It holds nothing about single keys. */
export function WebsiteGuide({
  apps,
  startWith,
  host,
  limits,
}: {
  apps: readonly AppOption[];
  /** The app of the newest key, so the examples fit the key that was just made. */
  startWith?: string | undefined;
  host: string;
  limits: WebsiteLimits;
}) {
  const [app, setApp] = useState((apps.find((a) => a.slug === startWith) ?? apps[0])?.slug ?? NO_APP);
  const onePost = `${host}/api/content/v1/${app}/posts/{slug}`;
  const answer = answerExample(host, app);
  return (
    <>
      <section aria-labelledby="website-guide" className={card}>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="grid min-w-0 flex-1 basis-72 gap-1">
            <h2 id="website-guide" className="text-md font-strong">
              {t.guideTitle}
            </h2>
            <p className="max-w-[70ch] text-text-2">{t.guideIntro}</p>
          </div>
          {apps.length > 0 ? (
            <div className="w-full max-w-60">
              <Field id="guide-app" label={t.appLabel}>
                <Select
                  options={apps.map((a) => ({ value: a.slug, label: a.name }))}
                  value={app}
                  onValueChange={setApp}
                />
              </Field>
            </div>
          ) : null}
        </div>
        <ol className="m-0 grid list-none gap-5 p-0">
          <Step title={t.step1}>
            <p className="max-w-[70ch] text-text-2">{t.step1Body}</p>
            <CopyText label={t.envLabel} value={envExample(host)} rows={2} />
          </Step>
          <Step title={t.step2}>
            <Tabs defaultValue={REQUEST_EXAMPLES[0].id}>
              <TabsList aria-label={t.step2} className="border-b-0 p-0">
                {REQUEST_EXAMPLES.map((e) => (
                  <TabsTrigger key={e.id} value={e.id}>
                    {e.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {REQUEST_EXAMPLES.map((e) => (
                <TabsContent key={e.id} value={e.id} className="pt-2">
                  <CopyText label={t.step2Label} value={e.code(app)} rows={lines(e.code(app))} />
                </TabsContent>
              ))}
            </Tabs>
            <p className="max-w-[70ch] text-text-2">{t.onePost}</p>
            <CopyText label={t.onePostLabel} value={onePost} hideLabel />
            <a
              href="/api/content/v1/openapi.json"
              className="inline-flex w-fit items-center font-medium text-link touch:min-h-tap"
            >
              {t.description}
            </a>
          </Step>
          <Step title={t.step3}>
            <CopyText label={t.answerLabel} value={answer} rows={lines(answer)} />
            <p className="max-w-[70ch] text-text-2">{t.step3Body}</p>
          </Step>
          <Step title={t.step4}>
            <p className="max-w-[70ch] text-text-2">{t.step4Body}</p>
          </Step>
        </ol>
      </section>

      <section aria-labelledby="website-leaves" className={card}>
        <h2 id="website-leaves" className="text-md font-strong">
          {t.leavesTitle}
        </h2>
        <div className="grid gap-5 desktop:grid-cols-2">
          <List title={t.sent} items={t.sentList} />
          <List title={t.neverSent} items={t.neverSentList} />
        </div>
      </section>

      <section aria-labelledby="website-limits" className={card}>
        <h2 id="website-limits" className="text-md font-strong">
          {t.limitsTitle}
        </h2>
        <dl className="m-0 grid divide-y divide-border">
          {t.limits(limits).map(([term, text]) => (
            <div key={term} className="grid gap-x-6 gap-y-1 py-3 first:pt-0 desktop:grid-cols-[12rem_1fr]">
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
      </section>
    </>
  );
}
