import type { Metadata } from "next";
import { NotFoundPage } from "../components/not-found-page";
import { AppShell } from "../components/shell/app-shell";
import { Brand } from "../components/shell/brand";
import { notFoundText as t } from "../lib/not-found-text";
import { findShellContext } from "../lib/shell-context";

export const metadata: Metadata = { title: t.page.title };

/**
 * Every address that matches no page ends here, outside the signed-in part. A member still gets the menu;
 * someone without a session gets a way to sign in and learns nothing about the Studio's pages.
 */
export default async function RootNotFound() {
  const context = await findShellContext();
  if (context)
    return (
      <AppShell context={context}>
        <NotFoundPage title={t.page.title} body={t.page.body} links={[{ href: "/", label: t.toHome }]} />
      </AppShell>
    );
  return (
    <>
      <header className="flex h-14 items-center border-b border-border px-4">
        <Brand />
      </header>
      <main id="main" className="mx-auto w-full max-w-[26rem] px-3 py-10 phone:py-6">
        <div className="rounded-lg bg-surface p-5 shadow-card phone:p-4">
          <NotFoundPage
            title={t.page.title}
            body={t.page.signedOut}
            links={[{ href: "/sign-in", label: t.signIn }]}
          />
        </div>
      </main>
    </>
  );
}
