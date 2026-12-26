import { csrfTokenFor } from "@studio/core/auth/csrf";
import { db } from "@studio/core/db/client";
import { planKinds, PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { listSkills } from "@studio/core/plan/skills";
import { listAppOptions } from "@studio/core/team/apps";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "../../../../components/page-header";
import { SkillsManager } from "../../../../components/plan/skills-manager";
import { guardPage } from "../../../../lib/guard";
import { skillText as t } from "../../../../lib/plan-text";

export const metadata: Metadata = { title: t.title };
export const dynamic = "force-dynamic";

export default async function SkillsPage() {
  const guard = await guardPage(PLAN_PERMISSIONS, "/plan/skills");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const [skills, apps] = await Promise.all([
    listSkills(db(), session),
    listAppOptions(db(), session.member.appScope),
  ]);
  const planPath = "/plan";
  return (
    <>
      <PageHeader title={t.title} />
      <p className="mb-1 max-w-[90ch] text-sm text-text-2">{t.intro}</p>
      <p className="mb-4">
        <Link
          href={planPath}
          className="inline-flex min-h-7 items-center text-sm text-link underline touch:min-h-tap"
        >
          {t.back}
        </Link>
      </p>
      <SkillsManager
        csrfToken={csrfTokenFor(session.session.csrfSecret)}
        kinds={planKinds(session)}
        apps={apps}
        skills={skills.map(({ id, name, instructions, kind, appSlug }) => ({
          id,
          name,
          instructions,
          kind,
          appSlug,
        }))}
      />
    </>
  );
}
