import { aiUse } from "@studio/core/ai/connection";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { db } from "@studio/core/db/client";
import { memberNames } from "@studio/core/plan/ideas";
import { listSkills } from "@studio/core/plan/skills";
import { authorize } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { listAccounts } from "@studio/networks/accounts/accounts";
import { LEAD_DAYS, listAutopilotRules, mayRunAutopilot } from "@studio/networks/autopilot/rules";
import { MEDIA_LIMITS } from "@studio/networks/media-limits";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "../../../../components/page-header";
import { AutopilotManager } from "../../../../components/plan/autopilot-manager";
import { accountDeps } from "../../../../lib/accounts";
import { aiDeps } from "../../../../lib/ai";
import { guardPage } from "../../../../lib/guard";
import { autopilotText as t } from "../../../../lib/plan-text";

export const metadata: Metadata = { title: t.title };
export const dynamic = "force-dynamic";

export default async function AutopilotPage() {
  const guard = await guardPage(["social.draft"], "/plan/autopilot");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const mayUseAi = authorize(session, "ai.use").ok;
  const [rules, apps, skills, ai, accounts] = await Promise.all([
    listAutopilotRules(db(), session),
    listAppOptions(db(), session.member.appScope),
    listSkills(db(), session),
    mayUseAi ? aiUse(aiDeps(), session) : null,
    accountDeps().then((deps) => listAccounts(deps, session.member.appScope)),
  ]);
  const nameOf = await memberNames(
    db(),
    rules.map((r) => r.memberId),
  );
  const planPath = "/plan";
  return (
    <>
      <PageHeader title={t.title} />
      <p className="mb-1 max-w-[75ch] text-sm text-text-2">{t.intro}</p>
      <p className="mb-4">
        <Link
          href={planPath}
          className="inline-flex min-h-7 items-center text-sm text-link underline touch:min-h-tap"
        >
          {t.back}
        </Link>
      </p>
      <AutopilotManager
        csrfToken={csrfTokenFor(session.session.csrfSecret)}
        mayUseAi={mayUseAi}
        providers={ai?.connected ?? []}
        team={ai?.team ?? false}
        mayConnect={ai?.mayConnect ?? false}
        leadDays={LEAD_DAYS}
        places={[
          ...apps.map((a) => ({ slug: a.slug as string | null, name: a.name })),
          { slug: null, name: t.noApp },
        ].map((place) => {
          const rule = rules.find((r) => r.appSlug === place.slug);
          return {
            ...place,
            mayChange: mayRunAutopilot(session, place.slug),
            mayDirect: authorize(session, "social.schedule", { app: place.slug }).ok,
            rule: rule
              ? {
                  enabled: rule.enabled,
                  allIdeas: rule.allIdeas,
                  accountIds: rule.accountIds,
                  skillId: rule.skillId,
                  provider: rule.provider,
                  leadDays: rule.leadDays,
                  direct: rule.direct,
                  mine: rule.memberId === session.member.id,
                  memberName: rule.memberId ? (nameOf.get(rule.memberId) ?? null) : null,
                }
              : null,
          };
        })}
        accounts={accounts.map((a) => ({
          id: a.id,
          network: a.network,
          name: a.name,
          handle: a.handle,
          connected: a.status === "connected",
          needsMedia: MEDIA_LIMITS[a.network].requiresMedia,
          apps: a.apps,
        }))}
        skills={skills
          .filter((s) => s.kind !== "blog")
          .map(({ id, name, appSlug }) => ({ id, name, appSlug }))}
      />
    </>
  );
}
