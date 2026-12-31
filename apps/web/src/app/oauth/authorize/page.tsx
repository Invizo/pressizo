import { csrfTokenFor } from "@studio/core/auth/csrf";
import { openConsent } from "@studio/core/tools/oauth/consent";
import { buttonClasses } from "@studio/ui";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand } from "../../../components/shell/brand";
import { ConsentForm } from "../../../components/tools/consent-form";
import { authDeps } from "../../../lib/auth";
import { consentText, stoppedText } from "../../../lib/consent-text";
import { signInAddress } from "../../../lib/return-path";
import { currentSession } from "../../../lib/session";

export const metadata: Metadata = { title: consentText.pageTitle };
export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;

/** A tool sends a member here to ask for access. Without a session the sign-in comes first and leads back. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams))
    for (const one of Array.isArray(value) ? value : [value ?? ""]) query.append(name, one);
  const session = await currentSession();
  if (!session) redirect(signInAddress(`/oauth/authorize?${query}`));
  const state = await openConsent(authDeps(), session, query);
  if (state.kind === "redirect") redirect(state.to);

  const stopped = state.kind === "ask" ? null : stoppedText(state);
  // The page that shows the member's own connections, or turns tools on.
  const mayChange =
    state.kind === "blocked" &&
    (state.code === "connection_not_yours" ||
      state.code === "connection_paused" ||
      (state.code === "tools_off" && session.role.permissions.includes("workspace.setup")));
  return (
    <>
      <header className="flex h-14 items-center border-b border-border px-4">
        <Brand />
      </header>
      <main id="main" className="mx-auto w-full max-w-[32rem] px-3 py-10 phone:py-6">
        <div className="grid gap-4 rounded-lg bg-surface p-5 shadow-card phone:p-4">
          <h1 className="text-lg font-strong tracking-tight [overflow-wrap:anywhere]">
            {stopped ? stopped.title : state.kind === "ask" ? consentText.title(state.view.name) : null}
          </h1>
          {stopped ? (
            <>
              <p className="text-text-2">{stopped.body}</p>
              <p>
                {mayChange ? (
                  <a className={buttonClasses("primary")} href="/developers/mcp">
                    {consentText.openSettings}
                  </a>
                ) : (
                  <a className={buttonClasses()} href="/">
                    {consentText.openStudio}
                  </a>
                )}
              </p>
            </>
          ) : state.kind === "ask" ? (
            <ConsentForm
              query={query.toString()}
              view={state.view}
              account={{ name: session.member.name, email: session.member.email }}
              limits={{ readOnly: state.settings.readOnly, publishing: state.settings.publishing }}
              csrfToken={csrfTokenFor(session.session.csrfSecret)}
            />
          ) : null}
        </div>
      </main>
    </>
  );
}
