"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { APP_COOKIE, appToShow, followsApp } from "../../lib/app-choice";
import type { ShellApp } from "../../lib/apps";

const A_YEAR = 365 * 24 * 60 * 60;

function remember(slug: string) {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${APP_COOKIE}=${slug}; path=/; max-age=${slug ? A_YEAR : 0}; samesite=lax${secure}`;
}

type Choice = {
  /** The app whose content is shown. Empty: every app. */
  app: string;
  /** Chooses an app for every page that follows the choice, and opens `href` when the page has an address for it. */
  choose: (slug: string, href?: string) => void;
};
const AppChoice = createContext<Choice>({ app: "", choose: () => {} });
export const useAppChoice = () => useContext(AppChoice);

/** One choice of app for the switcher and for the filters of the pages. */
export function AppChoiceProvider({
  apps,
  saved,
  children,
}: {
  apps: ShellApp[];
  /** The app remembered from an earlier visit, or empty. */
  saved: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [chosen, setChosen] = useState(saved);
  const app = appToShow(followsApp(pathname) ? params.get("app") : null, chosen, apps);

  function choose(slug: string, href?: string) {
    remember(slug);
    setChosen(slug);
    if (href) router.push(href, { scroll: href.split("?")[0] !== pathname });
    else if (followsApp(pathname) && (params.has("app") || params.has("offset"))) {
      const rest = new URLSearchParams(params);
      rest.delete("app");
      rest.delete("offset");
      router.push(rest.size > 0 ? `${pathname}?${rest}` : pathname, { scroll: false });
    }
    // Drops the pages the browser kept, or Back would show the app of before.
    router.refresh();
  }

  return <AppChoice.Provider value={{ app, choose }}>{children}</AppChoice.Provider>;
}

/** A link to a page that shows this app, or every app when empty. Without it the remembered app would stay chosen. */
export function AppLink({
  app: to,
  onClick,
  ...link
}: ComponentProps<typeof Link> & { app: string; href: string }) {
  const { app, choose } = useAppChoice();
  return (
    <Link
      scroll={false}
      {...link}
      onClick={(e) => {
        onClick?.(e);
        if (app === to || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        choose(to, link.href);
      }}
    />
  );
}
