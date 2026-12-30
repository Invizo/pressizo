import { csrfTokenFor } from "@studio/core/auth/csrf";
import { toLocalInput, formatInZone } from "@studio/core/blog/time";
import { shortLinksWork } from "@studio/core/links/short-links";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listWaitingApproval } from "@studio/networks/publishing/approval";
import { listSocialPosts } from "@studio/networks/publishing/posts";
import { listQueue } from "@studio/networks/publishing/queue";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { buttonClasses, DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../components/page-header";
import type { BoardDraft } from "../../../components/queue/drafts-section";
import { QueueBoard, type BoardGroup, type BoardWaiting } from "../../../components/queue/queue-board";
import { guardPage } from "../../../lib/guard";
import { publishDeps } from "../../../lib/publishing";
import { queueText as t } from "../../../lib/queue-text";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Queue" };
export const dynamic = "force-dynamic";

/** The start of a draft's text, enough to recognize it. */
const startOf = (text: string) => (text.length > 160 ? `${text.slice(0, 160).trimEnd()}...` : text);

const metaAccount = (a: { network: NetworkId; name: string }) => ({
  network: a.network,
  label: `${NETWORK_NAMES[a.network]}: ${a.name}`,
});

export default async function QueuePage() {
  const guard = await guardPage(
    ["social.draft", "social.schedule", "social.approve", "social.accounts"],
    "/queue",
  );
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const perms = effectivePermissions(session);
  const zone = await timeZone();
  const deps = await publishDeps();
  const [groups, waiting, drafts] = await Promise.all([
    listQueue(deps, session),
    perms.includes("social.approve") ? listWaitingApproval(deps, session) : Promise.resolve([]),
    perms.includes("social.draft") ? listSocialPosts(deps, session, { status: "draft" }) : null,
  ]);
  const label = (d: Date | null) => (d ? `${formatInZone(d, zone)} ${zone}` : null);
  const boardGroups: BoardGroup[] = groups.map((g) => ({
    id: g.account.id,
    network: g.account.network,
    networkName: NETWORK_NAMES[g.account.network],
    name: g.account.name,
    handle: g.account.handle,
    status: g.account.status,
    paused: g.account.queuePaused,
    manageable: g.account.manageable,
    slots: g.slots,
    ownSlots: g.account.slots !== null && g.account.slots.length > 0,
    items: g.items.map((i) => ({
      postId: i.postId,
      text: i.mainText,
      author: i.authorName,
      status: i.status,
      deliveryStatus: i.deliveryStatus,
      atLabel: label(i.at),
      atInput: i.at ? toLocalInput(i.at, zone) : "",
      attempts: i.attempts,
      note: i.note,
      otherAccounts: i.otherAccounts,
    })),
  }));
  const boardWaiting: BoardWaiting[] = waiting.map((w) => ({
    id: w.id,
    text: w.mainText,
    firstComment: w.firstComment,
    author: w.authorName,
    atLabel: label(w.scheduledAt),
    atInput: w.scheduledAt ? toLocalInput(w.scheduledAt, zone) : "",
    accounts: w.accounts.map(metaAccount),
    answers: w.answers,
  }));
  const boardDrafts: BoardDraft[] | null =
    drafts &&
    [...drafts]
      .sort((a, b) => b.post.updatedAt.getTime() - a.post.updatedAt.getTime())
      .map(({ post, accounts }) => ({
        id: post.id,
        text: startOf(post.mainText),
        author: post.authorName,
        changedLabel: `${formatInZone(post.updatedAt, zone)} ${zone}`,
        accounts: accounts.map(metaAccount),
      }));
  return (
    <>
      <PageHeader title={t.title}>
        {perms.includes("social.draft") ? (
          <a href="/compose" className={buttonClasses("primary")}>
            {t.writePost}
          </a>
        ) : null}
      </PageHeader>
      <p className="mb-4 max-w-[70ch] text-sm text-text-2">
        {t.intro}
        {boardDrafts ? (
          <>
            {" "}
            <a href="#drafts" className="text-link underline">
              {t.draftsLink}
            </a>
          </>
        ) : null}
      </p>
      <QueueBoard
        csrfToken={csrfTokenFor(session.session.csrfSecret)}
        timeZone={zone}
        canSchedule={perms.includes("social.schedule")}
        canApprove={perms.includes("social.approve")}
        canAccounts={perms.includes("social.accounts")}
        canDraft={perms.includes("social.draft")}
        publicAddress={shortLinksWork(deps.accounts.appUrl)}
        groups={boardGroups}
        waiting={boardWaiting}
        drafts={boardDrafts}
      />
    </>
  );
}
