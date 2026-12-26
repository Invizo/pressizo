import { inspectInvite } from "@studio/core/team/invites";
import type { Metadata } from "next";
import { Brand } from "../../../../components/shell/brand";
import { InviteForm } from "../../../../components/invite/invite-form";
import { authDeps } from "../../../../lib/auth";
import { inviteText } from "../../../../lib/invite-text";

export const metadata: Metadata = { title: "Join the team", robots: { index: false } };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

export default async function InvitePage({ params }: Props) {
  const { token } = await params;
  const found = await inspectInvite(authDeps(), token);
  const apps =
    found.state === "valid" && found.invite.appScope ? found.invite.appScope.join(", ") : inviteText.allApps;
  return (
    <>
      <header className="flex h-14 items-center border-b border-border px-4">
        <Brand />
      </header>
      <main id="main" className="mx-auto w-full max-w-[26rem] px-3 py-10 phone:py-6">
        <div className="grid gap-4 rounded-lg bg-surface p-5 shadow-card phone:p-4">
          {found.state === "valid" ? (
            <>
              <h1 className="text-lg font-strong tracking-tight">{inviteText.title}</h1>
              <p>{inviteText.intro(found.invite.roleName, apps)}</p>
              <InviteForm token={token} email={found.invite.email} />
            </>
          ) : (
            <>
              <h1 className="text-lg font-strong tracking-tight">
                {found.state === "expired" ? inviteText.expiredTitle : inviteText.invalidTitle}
              </h1>
              <p role="status">
                {found.state === "expired" ? inviteText.expiredBody : inviteText.invalidBody}
              </p>
              <p className="text-text-2">
                {inviteText.signInNote} <a href="/sign-in">{inviteText.toSignIn}</a>
              </p>
            </>
          )}
        </div>
      </main>
    </>
  );
}
