"use client";

import { SITE_PRESETS } from "@studio/core/site/presets";
import type { SiteProfile } from "@studio/core/site/profile";
import { Badge, Button, Field, Input, selectClass, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { siteText as t } from "../../lib/site-text";
import { Alert } from "./alert";
import { send } from "./send";

export type SiteSetupView = {
  profile: SiteProfile | null;
  /** The address the server's settings fix, or null. */
  fixedUrl: string | null;
  /** The branch the Studio saves to: the usual answer to "built from". */
  branch: string;
};

const FIELDS = [
  "title",
  "date",
  "description",
  "cover",
  "coverAlt",
  "tags",
  "seoTitle",
  "canonicalUrl",
] as const;
type FieldName = (typeof FIELDS)[number];
type Form = {
  siteUrl: string;
  siteBranch: string;
  sections: SiteProfile["sections"];
  singleName: string;
  postPath: string;
  postUrl: string;
  imagePath: string;
  imageUrl: string;
  names: Record<FieldName, string>;
  visibility: string;
  visibleWhen: boolean;
  required: boolean;
  max: string;
  keepUnknown: boolean;
};

const EMPTY: Omit<SiteProfile, "siteUrl" | "siteBranch"> = {
  sections: "single",
  singleName: "",
  postPath: "",
  postUrl: "",
  imagePath: "",
  imageUrl: "",
  fields: {
    title: "title",
    date: "date",
    description: null,
    visibility: { field: "draft", visibleWhen: false },
    cover: null,
    coverAlt: null,
    tags: null,
    seoTitle: null,
    canonicalUrl: null,
  },
  description: { required: false, max: null },
  keepUnknown: true,
};

function formOf(profile: SiteProfile): Form {
  const names = {} as Form["names"];
  for (const name of FIELDS) names[name] = profile.fields[name] ?? "";
  return {
    siteUrl: profile.siteUrl,
    siteBranch: profile.siteBranch,
    sections: profile.sections,
    singleName: profile.singleName ?? "",
    postPath: profile.postPath,
    postUrl: profile.postUrl,
    imagePath: profile.imagePath,
    imageUrl: profile.imageUrl,
    names,
    visibility: profile.fields.visibility.field,
    visibleWhen: profile.fields.visibility.visibleWhen,
    required: profile.description.required,
    max: profile.description.max === null ? "" : String(profile.description.max),
    keepUnknown: profile.keepUnknown,
  };
}

/** What the server reads. It checks every value again and answers with the fields that cannot work. */
const bodyOf = (form: Form) => ({
  siteUrl: form.siteUrl,
  siteBranch: form.siteBranch,
  sections: form.sections,
  singleName: form.sections === "single" ? form.singleName : null,
  postPath: form.postPath,
  postUrl: form.postUrl,
  imagePath: form.imagePath,
  imageUrl: form.imageUrl,
  fields: { ...form.names, visibility: { field: form.visibility, visibleWhen: form.visibleWhen } },
  description: { required: form.required, max: form.max.trim() ? Number(form.max) : null },
  keepUnknown: form.keepUnknown,
});

const idOf = (field: string) => `site-${field.replaceAll(".", "-")}`;

type Trouble = {
  message: string | null;
  fields: Record<string, string>;
  posts: { id: string; title: string }[];
  otherPosts: number;
};
const NO_TROUBLE: Trouble = { message: null, fields: {}, posts: [], otherPosts: 0 };

function SetupForm({
  site,
  csrfToken,
  onDone,
}: {
  site: SiteSetupView;
  csrfToken: string;
  onDone: (() => void) | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const root = useRef<HTMLFormElement>(null);
  const address = { siteUrl: site.fixedUrl ?? "", siteBranch: site.branch };
  const [preset, setPreset] = useState("");
  const [form, setForm] = useState<Form>(() => formOf(site.profile ?? { ...EMPTY, ...address }));
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble>(NO_TROUBLE);

  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [trouble]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const text = (
    key: "siteUrl" | "siteBranch" | "singleName" | "postPath" | "postUrl" | "imagePath" | "imageUrl",
    placeholder?: string,
  ) => (
    <Field
      id={idOf(key)}
      label={t[key]}
      error={trouble.fields[key]}
      help={key === "siteUrl" && site.fixedUrl ? t.siteUrlFixed : undefined}
    >
      <Input
        value={form[key]}
        placeholder={placeholder}
        readOnly={key === "siteUrl" && site.fixedUrl !== null}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  );
  const name = (key: FieldName) => (
    <Field key={key} id={idOf(`fields.${key}`)} label={t[key]} error={trouble.fields[`fields.${key}`]}>
      <Input
        value={form.names[key]}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => set("names", { ...form.names, [key]: e.target.value })}
      />
    </Field>
  );

  function startFrom(id: string) {
    setPreset(id);
    const start = SITE_PRESETS.find((p) => p.id === id)?.profile ?? EMPTY;
    setForm((f) => formOf({ ...start, siteUrl: f.siteUrl, siteBranch: f.siteBranch }));
    setTrouble(NO_TROUBLE);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setTrouble(NO_TROUBLE);
    const result = await send("/api/github/site", csrfToken, bodyOf(form));
    setBusy(false);
    const data = result.data ?? {};
    if (!result.ok) {
      const problems = (data.problems ?? []) as { field: string; message: string }[];
      setTrouble({
        message: result.message ?? t.failed,
        fields: Object.fromEntries(problems.map((p) => [p.field, p.message])),
        posts: (data.posts ?? []) as Trouble["posts"],
        otherPosts: Number(data.otherPosts ?? 0),
      });
      return;
    }
    if (typeof data.readError === "string")
      toast.show({ title: t.savedNotRead(data.readError), tone: "error" });
    else toast.show({ title: t.saved(Number(data.posts ?? 0)), tone: "success" });
    onDone?.();
    router.refresh();
  }

  const legend = "mb-1 p-0 font-strong";
  const pair = "grid gap-3 desktop:grid-cols-2";
  return (
    <form ref={root} onSubmit={submit} noValidate className="grid gap-5" aria-label={t.heading}>
      {site.profile ? null : (
        <div className="max-w-sm">
          <Field id="site-preset" label={t.preset} help={t.presetHelp}>
            <select className={selectClass} value={preset} onChange={(e) => startFrom(e.target.value)}>
              <option value="">{t.presetOwn}</option>
              {SITE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      <div className={pair}>
        {text("siteUrl", "https://blog.example.com")}
        {text("siteBranch")}
        <Field id="site-sections" label={t.sections} error={trouble.fields.sections}>
          <select
            className={selectClass}
            value={form.sections}
            onChange={(e) => set("sections", e.target.value as Form["sections"])}
          >
            <option value="single">{t.single}</option>
            <option value="folders">{t.folders}</option>
            {site.profile?.sections === "registry" ? <option value="registry">{t.registry}</option> : null}
          </select>
        </Field>
        {form.sections === "single" ? text("singleName") : null}
      </div>

      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <legend className={legend}>{t.filesLegend}</legend>
        <p className="text-xs text-text-2">{t.filesHelp}</p>
        <div className={pair}>
          {text(
            "postPath",
            form.sections === "single" ? "content/posts/{slug}.md" : "content/{app}/{slug}.md",
          )}
          {text("postUrl", form.sections === "single" ? "/posts/{slug}/" : "/{app}/{slug}/")}
          {text("imagePath", "static/images")}
          {text("imageUrl", "/images")}
        </div>
      </fieldset>

      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <legend className={legend}>{t.fieldsLegend}</legend>
        <p className="text-xs text-text-2">{t.fieldsHelp}</p>
        <div className={pair}>
          {name("title")}
          {name("date")}
          <Field
            id={idOf("fields.visibility")}
            label={t.visibility}
            error={trouble.fields["fields.visibility"]}
          >
            <Input
              value={form.visibility}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => set("visibility", e.target.value)}
            />
          </Field>
          <Field id="site-visible-when" label={t.visibleWhen}>
            <select
              className={selectClass}
              value={form.visibleWhen ? "false" : "true"}
              onChange={(e) => set("visibleWhen", e.target.value === "false")}
            >
              <option value="true">{t.hiddenWhenTrue}</option>
              <option value="false">{t.hiddenWhenFalse}</option>
            </select>
          </Field>
        </div>
        <p className="max-w-[80ch] rounded-md bg-warn-bg px-3 py-2 text-xs text-warn">{t.hiddenNote}</p>
        <div className={pair}>
          {name("description")}
          <Field
            id={idOf("description.max")}
            label={t.descriptionMax}
            help={t.descriptionMaxHelp}
            error={trouble.fields["description.max"]}
          >
            <Input inputMode="numeric" value={form.max} onChange={(e) => set("max", e.target.value)} />
          </Field>
          <label className="flex min-h-tap cursor-pointer items-center gap-2 desktop:col-span-2">
            <input
              type="checkbox"
              checked={form.required}
              onChange={(e) => set("required", e.target.checked)}
            />
            {t.descriptionRequired}
          </label>
          {(["cover", "coverAlt", "tags", "seoTitle", "canonicalUrl"] as const).map(name)}
        </div>
      </fieldset>

      {trouble.message ? (
        <div className="grid gap-2">
          <Alert>{trouble.message}</Alert>
          {trouble.posts.length + trouble.otherPosts > 0 ? (
            <ul className="m-0 grid list-none gap-1 p-0">
              {trouble.posts.map((p) => (
                <li key={p.id}>
                  <a className="underline underline-offset-2" href={`/posts/${p.id}`}>
                    {p.title || t.untitled}
                  </a>
                </li>
              ))}
              {trouble.otherPosts > 0 ? (
                <li className="text-text-2">{t.otherPosts(trouble.otherPosts)}</li>
              ) : null}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" className="min-h-9 px-4" disabled={busy}>
          {busy ? t.saving : t.save}
        </Button>
        {onDone ? (
          <Button type="button" className="min-h-9 px-4" onClick={onDone} disabled={busy}>
            {t.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** How the connected site keeps its blog: a short summary once it is set up, the form until then. */
export function SiteSetup({ site, csrfToken }: { site: SiteSetupView; csrfToken: string }) {
  const [open, setOpen] = useState(false);
  const { profile } = site;
  const facts = profile && [
    [t.factAddress, profile.siteUrl],
    [t.factBranch, profile.siteBranch],
    [t.factPosts, profile.postPath],
  ];
  return (
    <section
      aria-labelledby="site-heading"
      className="grid gap-4 rounded-lg bg-surface p-4 shadow-card desktop:p-5"
    >
      <div className="flex items-center gap-2">
        <h2 id="site-heading" className="flex-1 text-md font-strong">
          {t.heading}
        </h2>
        <Badge tone={profile ? "ok" : "warn"} data-testid="site-status">
          {profile ? t.setUp : t.notSetUp}
        </Badge>
      </div>
      {facts && !open ? (
        <>
          <dl className="m-0 grid gap-3 desktop:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label} className="grid content-start gap-0.5">
                <dt className="text-xs text-text-2">{label}</dt>
                <dd className="m-0 font-medium [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
          <div>
            <Button className="min-h-9 px-4" onClick={() => setOpen(true)}>
              {t.change}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="max-w-[70ch] text-text-2">{profile ? t.changeIntro : t.firstIntro}</p>
          <SetupForm site={site} csrfToken={csrfToken} onDone={profile ? () => setOpen(false) : null} />
        </>
      )}
    </section>
  );
}
