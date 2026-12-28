import { TERM_KINDS, type TermKind } from "@studio/core/apps/term-kinds";
import { appTermsOf, postsPerTerm } from "@studio/core/apps/terms";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { db } from "@studio/core/db/client";
import { apps as appsTable } from "@studio/core/db/schema";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { getSiteProfile } from "@studio/core/site/store";
import { DeniedState, EmptyState, buttonClasses } from "@studio/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { TermsManager } from "../../../components/categories/terms-manager";
import { WebsiteChoice } from "../../../components/categories/website-choice";
import { PageHeader } from "../../../components/page-header";
import { PartTabs } from "../../../components/part-tabs";
import { onlyApp } from "../../../lib/chosen-app";
import { guardPage } from "../../../lib/guard";
import { termsText as t } from "../../../lib/terms-text";

export const metadata: Metadata = { title: t.title };
export const dynamic = "force-dynamic";

const HREF: Record<TermKind, string> = { category: "/categories", tag: "/categories?show=tags" };

/** The categories and tags of one website. With every app chosen in the sidebar it starts with the first. */
export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ app?: string; show?: string }>;
}) {
  const guard = await guardPage(["blog.categories"], "/categories");
  if (!guard.ok) return <DeniedState what="the categories" permission={guard.missing} title={t.title} />;
  const { session } = guard;
  const { app: inAddress, show } = await searchParams;
  const kind: TermKind = show === "tags" ? "tag" : "category";
  const scope = session.member.appScope;
  const apps = (await db().select().from(appsTable))
    .filter((a) => !a.removedAt && (!scope || scope.includes(a.slug)))
    .map(({ slug, name }) => ({ slug, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const app = (await onlyApp(inAddress, apps)) ?? apps[0];
  const canApps = effectivePermissions(session).includes("workspace.apps");
  if (!app)
    return (
      <>
        <PageHeader title={t.title} />
        <EmptyState
          title={t.noAppsTitle}
          description={canApps ? t.noAppsBody : t.noAppsAsk}
          action={
            canApps ? (
              <Link href="/integrations" className={buttonClasses("primary")}>
                {t.noAppsAction}
              </Link>
            ) : undefined
          }
        />
      </>
    );
  const [terms, posts, site] = await Promise.all([
    appTermsOf(db(), [app.slug]),
    postsPerTerm(db(), app.slug, kind),
    getSiteProfile(db()),
  ]);
  const shown = (terms.get(app.slug) ?? [])
    .filter((term) => term.kind === kind)
    .map((term) => ({ ...term, posts: posts.get(term.name) ?? 0 }));

  return (
    <>
      <PageHeader title={t.title} description={t.intro(app.name)} />
      <div className="@container grid gap-5">
        {apps.length > 1 ? <WebsiteChoice apps={apps} value={app.slug} href={HREF[kind]} /> : null}
        {site?.inStudio ? null : <p className="max-w-[80ch] text-text-2">{t.onGithub}</p>}
        <PartTabs
          label={t.parts}
          current={HREF[kind]}
          parts={TERM_KINDS.map((k) => ({ href: HREF[k], label: t[k].heading }))}
        />
        <TermsManager
          key={`${app.slug}|${kind}`}
          app={app.slug}
          kind={kind}
          initial={shown}
          csrfToken={csrfTokenFor(session.session.csrfSecret)}
        />
      </div>
    </>
  );
}
