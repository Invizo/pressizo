import { clientIp } from "@studio/core/auth/http";
import { formatInZone } from "@studio/core/blog/time";
import { limitOrResponse, LIMITS } from "@studio/core/rate-limit/limiter";
import { commentNetworks } from "@studio/networks/accounts/config";
import { NETWORK_NAMES } from "@studio/networks/media-limits";
import { mediaFor, threadFor, type Variants } from "@studio/networks/publishing/compose";
import { sharedPost, type SharedPost } from "@studio/networks/publishing/share";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { NetworkMark } from "../../../components/accounts/network-mark";
import { PostCard } from "../../../components/compose/post-card";
import { AnswerForm } from "../../../components/show/answer-form";
import { Brand } from "../../../components/shell/brand";
import { authDeps } from "../../../lib/auth";
import { shareDeps } from "../../../lib/publishing";
import { showText as t } from "../../../lib/show-text";

export const metadata: Metadata = {
  title: t.pageTitle,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

const plain = "whitespace-pre-wrap [overflow-wrap:anywhere]";
const isOut = (status: string) => status === "published" || status === "partly_failed";

/** Public: the previews of one post for somebody without an account, and the place to say what they think of it. */
export default async function ShowPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { db, trustProxy } = authDeps();
  const limited = await limitOrResponse(db, LIMITS.sharedPostIp, clientIp(await headers(), trustProxy));
  if (limited) return <Notice title={t.busyTitle} body={t.busyBody} />;
  const deps = await shareDeps();
  const shared = await sharedPost(deps, token);
  // The same words for a page that ended and for an address that never was one.
  if (!shared) return <Notice title={t.goneTitle} body={t.goneBody} />;
  const { post, accounts, media } = shared;
  const zone = deps.timeZone ?? "UTC";
  const empty =
    !post.mainText.trim() && media.length === 0 && Object.keys(post.variants as Variants).length === 0;
  return (
    <Shell>
      <main id="main" className="mx-auto w-full max-w-[64rem] px-4 py-8 phone:px-3 phone:py-5">
        <h1 className="text-xl font-strong tracking-tight">{t.title}</h1>
        <p className="mt-1 max-w-[70ch] text-text-2">
          {isOut(post.status)
            ? t.wentOut
            : post.scheduledAt
              ? `${t.goesOut(`${formatInZone(post.scheduledAt, zone, "EEEE d MMMM yyyy, HH:mm")} (${zone})`)} ${t.intro}`
              : t.intro}
        </p>
        <div className="mt-6 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid gap-8">
            {empty ? (
              <div className="max-w-[60ch]">
                <h2 className="font-strong">{t.emptyTitle}</h2>
                <p className="text-text-2">{t.emptyBody}</p>
              </div>
            ) : accounts.length === 0 ? (
              <div className="grid max-w-[60ch] gap-3">
                <p className="text-text-2">{t.noNetworks}</p>
                <p className={plain}>{post.mainText}</p>
              </div>
            ) : (
              <Previews token={token} shared={shared} comments={commentNetworks(deps.accounts.settings)} />
            )}
          </div>
          <section
            aria-labelledby="answer-h"
            className="rounded-lg bg-surface p-5 shadow-card lg:sticky lg:top-6 phone:p-4"
          >
            <h2 id="answer-h" className="mb-3 text-md font-strong">
              {t.answerTitle}
            </h2>
            <AnswerForm token={token} />
          </section>
        </div>
      </main>
    </Shell>
  );
}

function Previews({
  token,
  shared: { post, accounts, media },
  comments,
}: {
  token: string;
  shared: SharedPost;
  comments: ReturnType<typeof commentNetworks>;
}) {
  const variants = post.variants as Variants;
  return [...new Set(accounts.map((a) => a.network))].map((n) => {
    const own = accounts.filter((a) => a.network === n);
    const text = variants[n]?.text?.trim() || post.mainText;
    return (
      <section
        key={n}
        aria-label={NETWORK_NAMES[n]}
        data-testid={`show-${n}`}
        className="grid max-w-[500px] gap-2"
      >
        <header className="flex min-w-0 items-center gap-2">
          <NetworkMark network={n} size={15} />
          <h2 className="text-sm font-strong">{NETWORK_NAMES[n]}</h2>
          <span className="min-w-0 truncate text-xs text-text-2">{own.map((a) => a.name).join(", ")}</span>
        </header>
        <PostCard
          network={n}
          name={own[0]!.name}
          handle={own[0]!.handle}
          files={mediaFor(n, media, variants).map((m) => ({
            id: m.id,
            fileName: m.fileName,
            mimeType: m.mimeType,
            width: m.width,
            height: m.height,
            description: m.description,
          }))}
          srcOf={(f, small) => `/show/${token}/file/${f.id}${small ? "?size=thumb" : ""}`}
          link={post.link ?? ""}
          comment={comments.includes(n) ? post.firstComment : null}
          title={variants[n]?.title ? <p className="mb-1 font-strong">{variants[n].title}</p> : null}
          text={
            text ? (
              <p className={`mt-2.5 ${plain}`}>{text}</p>
            ) : (
              <p className="mt-2.5 text-text-2">{t.noText}</p>
            )
          }
          thread={threadFor(n, variants).map((part, i) => (
            <p key={i} className={plain}>
              {part}
            </p>
          ))}
        />
      </section>
    );
  });
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="flex h-14 items-center border-b border-border px-4">
        <Brand />
      </header>
      {children}
    </>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <Shell>
      <main id="main" className="mx-auto w-full max-w-[26rem] px-3 py-10 phone:py-6">
        <div className="grid gap-3 rounded-lg bg-surface p-5 shadow-card phone:p-4">
          <h1 className="text-lg font-strong tracking-tight">{title}</h1>
          <p>{body}</p>
        </div>
      </main>
    </Shell>
  );
}
