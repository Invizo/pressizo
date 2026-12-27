import { csrfTokenFor } from "@studio/core/auth/csrf";
import { db } from "@studio/core/db/client";
import { parseDay } from "@studio/core/calendar/days";
import { formatInZone, toLocalInput } from "@studio/core/blog/time";
import { listMedia } from "@studio/core/media/service";
import { aiUse } from "@studio/core/ai/connection";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { shortLinksWork } from "@studio/core/links/short-links";
import { listAccounts } from "@studio/networks/accounts/accounts";
import { commentNetworks } from "@studio/networks/accounts/config";
import type { Variants } from "@studio/networks/publishing/compose";
import { firstFreeSlotOnDayFor } from "@studio/networks/schedule/slots";
import { loadVisiblePost } from "@studio/networks/publishing/posts";
import { Badge, DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Composer } from "../../../components/compose/composer";
import { PostStatus } from "../../../components/compose/post-status";
import { PageHeader } from "../../../components/page-header";
import { aiDeps } from "../../../lib/ai";
import { composeText as t } from "../../../lib/compose-text";
import { guardPage } from "../../../lib/guard";
import { publishDeps } from "../../../lib/publishing";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Compose" };
export const dynamic = "force-dynamic";

type Search = Promise<{ post?: string; queued?: string; day?: string; account?: string }>;

export default async function ComposePage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage(["social.draft"], "/compose");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const query = await searchParams;
  const deps = await publishDeps();
  const csrfToken = csrfTokenFor(session.session.csrfSecret);
  const canSchedule = effectivePermissions(session).includes("social.schedule");
  const ai = effectivePermissions(session).includes("ai.use")
    ? await aiUse(aiDeps(), session.member.id)
    : null;
  const zone = await timeZone();

  {
    const detail = query.post ? await loadVisiblePost(deps, session, query.post) : null;
    if (query.post && !detail) notFound();
    if (detail && detail.post.status !== "draft") {
      return (
        <>
          <PageHeader title={t.title}>
            <Badge>{t.statuses[detail.post.status]}</Badge>
          </PageHeader>
          <PostStatus
            csrfToken={csrfToken}
            canRetry={canSchedule}
            timeZone={zone}
            queued={
              query.queued === "now" || query.queued === "schedule" || query.queued === "approval"
                ? query.queued
                : null
            }
            postId={detail.post.id}
          />
        </>
      );
    }
    const accounts = (await listAccounts(deps.accounts, session.member.appScope)).map((a) => ({
      id: a.id,
      network: a.network,
      name: a.name,
      handle: a.handle,
      status: a.status,
      paused: a.queuePaused,
    }));
    // Opened from an empty day on the calendar, or from an idea planned for a day: start at that day's first free
    // posting time.
    const day = parseDay(query.day);
    let startAt: string | undefined;
    let startNote: string | undefined;
    if (day) {
      const slot = await firstFreeSlotOnDayFor(
        deps.accounts,
        detail && detail.deliveries.length > 0
          ? detail.deliveries.map((d) => d.accountId)
          : accounts.filter((a) => a.status === "connected").map((a) => a.id),
        day,
        zone,
      );
      if (slot) {
        startAt = toLocalInput(slot, zone);
        startNote = t.dayPrefill(`${formatInZone(slot, zone, "EEEE d MMMM, HH:mm")} (${zone})`);
      } else startNote = t.dayNoSlot(formatInZone(new Date(`${day}T12:00:00Z`), "UTC", "EEEE d MMMM"));
    }
    const { items } = await listMedia(db(), session, { limit: 200 });
    return (
      <>
        <PageHeader title={t.title} />
        {detail?.post.reviewNote ? (
          <p
            role="status"
            className="mb-4 max-w-[70ch] rounded-md bg-warn-bg px-3 py-2 text-sm font-medium text-warn"
          >
            {t.sentBackLabel(detail.post.reviewNote)}
          </p>
        ) : null}
        <p className="mb-4 max-w-[90ch] text-sm text-text-2">{t.intro}</p>
        <Composer
          csrfToken={csrfToken}
          memberId={session.member.id}
          accounts={accounts}
          media={items.map((m) => ({
            id: m.id,
            fileName: m.fileName,
            mimeType: m.mimeType,
            sizeBytes: m.sizeBytes,
            width: m.width,
            height: m.height,
            durationSeconds: m.durationSeconds,
          }))}
          canUpload={effectivePermissions(session).includes("blog.upload")}
          canSchedule={canSchedule}
          canAccounts={effectivePermissions(session).includes("social.accounts")}
          timeZone={zone}
          commentNetworks={commentNetworks(deps.accounts.settings)}
          shortLinksWork={shortLinksWork(deps.accounts.appUrl)}
          ai={ai}
          initial={{
            id: detail?.post.id ?? null,
            mainText: detail?.post.mainText ?? "",
            link: detail?.post.link ?? "",
            firstComment: detail?.post.firstComment ?? "",
            shortLinks: detail?.post.shortLinks ?? false,
            mediaIds: detail?.post.mediaIds ?? [],
            variants: (detail?.post.variants ?? {}) as Variants,
            // "Write a post" on Accounts names one account. It counts only when this member can see it.
            accountIds:
              detail?.deliveries.map((d) => d.accountId) ??
              accounts.filter((a) => a.id === query.account).map((a) => a.id),
            at: startAt,
            atNote: startNote,
          }}
        />
      </>
    );
  }
}
