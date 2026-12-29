import { csrfTokenFor } from "@studio/core/auth/csrf";
import { listBlogApps } from "@studio/core/blog/list";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { listDocs } from "@studio/core/docs/docs";
import { PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { SOCIAL_READERS } from "@studio/core/rbac/social-posts";
import { listAppOptions } from "@studio/core/team/apps";
import { DeniedState } from "@studio/ui";
import type { ReactNode } from "react";
import { DocsProvider } from "../../../components/docs/docs-context";
import { DocsFrame } from "../../../components/docs/docs-frame";
import { PageHeader } from "../../../components/page-header";
import { docsText } from "../../../lib/docs-text";
import { guardPage } from "../../../lib/guard";
import { timeZone } from "../../../lib/time-zone";

export default async function DocsLayout({ children }: { children: ReactNode }) {
  const guard = await guardPage([DOC_PERMISSION], "/docs");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={docsText.title} />
        <DeniedState what="the Docs page" permission={guard.missing} title={docsText.deniedTitle} />
      </>
    );
  const { session } = guard;
  const held = effectivePermissions(session);
  const may = (...anyOf: readonly string[]) => anyOf.some((p) => held.includes(p));
  const canPost = may("blog.write");
  const [docs, apps, blogApps, zone] = await Promise.all([
    listDocs(db(), session),
    listAppOptions(db(), session.member.appScope),
    canPost ? listBlogApps(db(), session.member.appScope) : [],
    timeZone(),
  ]);
  return (
    <DocsProvider
      use={{
        csrfToken: csrfTokenFor(session.session.csrfSecret),
        timeZone: zone,
        now: new Date().toISOString(),
        memberId: session.member.id,
        memberName: session.member.name || session.member.email,
        canManage: may("marketing.manage"),
        canPost,
        canUpload: may("blog.upload") && session.member.appScope?.length !== 0,
        canFiles: may("blog.view"),
        canPosts: may("blog.view", ...SOCIAL_READERS),
        canPlan: may(...PLAN_PERMISSIONS),
        apps,
        blogApps: blogApps.map(({ slug, name }) => ({ slug, name })),
      }}
      initial={docs.map((d) => ({ ...d, updatedAt: d.updatedAt.toISOString() }))}
    >
      <DocsFrame>{children}</DocsFrame>
    </DocsProvider>
  );
}
