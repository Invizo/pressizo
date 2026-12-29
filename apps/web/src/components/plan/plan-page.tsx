import { aiUse } from "@studio/core/ai/connection";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { formatInZone, todayIn } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { PLAN_PERMISSIONS, planKinds } from "@studio/core/plan/access";
import { briefsOf } from "@studio/core/plan/brief-doc";
import { renderIdea, ideaTitle } from "@studio/core/plan/idea-text";
import { ideaAuthors, listIdeas } from "@studio/core/plan/ideas";
import { linkedPosts } from "@studio/core/plan/linked";
import { arrangePlan, dayTitle, parseMonth, parseView, plannedText } from "@studio/core/plan/periods";
import { listSkills } from "@studio/core/plan/skills";
import { arrangeStages, ideaStage } from "@studio/core/plan/stage";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { listAccounts } from "@studio/networks/accounts/accounts";
import { listAutopilotRules } from "@studio/networks/autopilot/rules";
import { DeniedState } from "@studio/ui";
import { aiDeps } from "../../lib/ai";
import { blogText } from "../../lib/blog-text";
import { chosenApp } from "../../lib/chosen-app";
import { composeText } from "../../lib/compose-text";
import { guardPage } from "../../lib/guard";
import { planText as t } from "../../lib/plan-text";
import { publishDeps } from "../../lib/publishing";
import { PageHeader } from "../page-header";
import { autopilotNote } from "./autopilot-model";
import { IdeasBoard } from "./ideas-board";
import { timeZone } from "../../lib/time-zone";

export type PlanSearch = Promise<{
  app?: string;
  topic?: string;
  view?: string;
  month?: string;
  kind?: string;
  /** One idea to open, wherever it is in the plan. */
  idea?: string;
}>;

/**
 * The Content plan: blog and social ideas by stage, on a board by quarter, a list or a year. A member who writes only blog
 * posts or only social posts sees the ideas of that kind. The Blog plan is the plan filtered to the blog.
 */
export async function PlanPage({ searchParams }: { searchParams: PlanSearch }) {
  const guard = await guardPage(PLAN_PERMISSIONS, "/plan");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const query = await searchParams;
  const database = db();
  const permissions = effectivePermissions(session);
  const may = (permission: string) => permissions.includes(permission);
  const all = await listIdeas(database, session, { kind: null });
  const named = query.idea ? (all.find((i) => i.id === query.idea) ?? null) : null;
  const kind = named ? null : ((["blog", "social"] as const).find((k) => k === query.kind) ?? null);
  const topic = named ? "" : (query.topic ?? "");

  const apps = await listAppOptions(database, session.member.appScope);
  const chosen = await chosenApp(query.app, apps);
  const app = named && named.appSlug !== chosen ? "" : chosen;
  const [filtered, skills, ai, accounts, rules] = await Promise.all([
    listIdeas(database, session, { app: app || null, topic: topic || null, kind }),
    listSkills(database, session),
    may("ai.use") ? aiUse(aiDeps(), session.member.id) : null,
    may("ai.use") && may("social.draft")
      ? publishDeps().then((deps) => listAccounts(deps.accounts, session.member.appScope))
      : [],
    listAutopilotRules(database, session),
  ]);
  const [nameOf, linked, briefs] = await Promise.all([
    ideaAuthors(database, filtered),
    linkedPosts(database, filtered),
    briefsOf(database, session, filtered),
  ]);

  const zone = await timeZone();
  const stateOf = (post: { at: Date | null } | undefined, label: string | undefined, timed: boolean) =>
    !post || !label ? null : timed && post.at ? `${label} · ${formatInZone(post.at, zone)}` : label;
  const appName = new Map(apps.map((a) => [a.slug, a.name]));
  const today = todayIn(zone);
  const view = parseView(query.view);
  const month = named?.plannedOn?.slice(0, 7) ?? parseMonth(query.month) ?? today.slice(0, 7);
  const items = filtered.map((i) => {
    const post = i.postId ? linked.blog.get(i.postId) : undefined;
    const social = i.socialPostId ? linked.social.get(i.socialPostId) : undefined;
    return {
      id: i.id,
      title: ideaTitle(i.text),
      stage: ideaStage(post?.status, social?.status),
      text: i.text,
      html: renderIdea(i.text),
      kind: i.kind,
      appSlug: i.appSlug,
      appName: i.appSlug ? (appName.get(i.appSlug) ?? i.appSlug) : null,
      topics: i.topics,
      plannedOn: i.plannedOn,
      plannedExact: i.plannedExact,
      plannedFor: plannedText(i),
      dayLabel: i.plannedOn && i.plannedExact ? dayTitle(i.plannedOn) : null,
      postId: i.postId,
      postState: stateOf(post, post && blogText.statuses[post.status], post?.status === "scheduled"),
      socialPostId: i.socialPostId,
      socialState: stateOf(
        social,
        social && composeText.statuses[social.status],
        social?.status === "queued" || social?.status === "waiting_approval",
      ),
      briefId: briefs.get(i.id)?.id ?? null,
      skillId: i.skillId,
      autopilot: autopilotNote(
        i,
        rules.find((r) => r.appSlug === i.appSlug),
        today,
      ),
      author: i.createdBy ? (nameOf.get(i.createdBy) ?? "") : "",
    };
  });
  const byStage = view === "stages";
  const plan = byStage
    ? { months: [], unplanned: items, count: 0, elsewhere: 0, before: null, after: null }
    : arrangePlan(items, view, month);
  const csrfToken = csrfTokenFor(session.session.csrfSecret);
  return (
    <IdeasBoard
      named={named?.id ?? null}
      csrfToken={csrfToken}
      can={{ blog: may("blog.write"), social: may("social.draft"), docs: may(DOC_PERMISSION) }}
      kinds={planKinds(session)}
      drafting={{
        ai,
        csrfToken,
        skills: skills.map(({ id, name, instructions, kind, appSlug }) => ({
          id,
          name,
          instructions,
          kind,
          appSlug,
        })),
        accounts: accounts.map((a) => ({
          id: a.id,
          network: a.network,
          name: a.name,
          handle: a.handle,
          connected: a.status === "connected",
          apps: a.apps,
        })),
        mayPublish: { blog: may("blog.publish"), social: may("social.schedule") },
      }}
      apps={apps}
      topics={[...new Set(all.flatMap((i) => i.topics))].sort()}
      shown={{
        view,
        month,
        app,
        topic,
        kind: kind ?? "",
      }}
      today={today}
      hasAny={all.length > 0}
      plan={plan}
      lanes={byStage ? arrangeStages(items) : null}
    />
  );
}
