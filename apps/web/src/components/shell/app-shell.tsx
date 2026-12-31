"use client";

import {
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  MenuIcon,
  SearchIcon,
  Sheet,
  SheetContent,
  SheetTrigger,
  TooltipProvider,
  ToastProvider,
  cn,
  messages,
} from "@studio/ui";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ShellContext } from "../../lib/shell-context";
import { AssistantField, AssistantPlace, AssistantProvider } from "../assistant/assistant";
import { AccountMenu } from "./account-menu";
import { AppChoiceProvider } from "./app-choice";
import { AppSwitcher } from "./app-switcher";
import { Brand } from "./brand";
import { NavList } from "./nav-list";
import { NoticesMenu } from "./notices-menu";
import { Palette } from "./palette";
import { PreviewBanner } from "./preview-banner";
import { ThemeProvider } from "./theme-provider";
import { ThemeSwitch } from "./theme-switch";
import { TimeZoneBanner } from "./time-zone-banner";
import { usePathname } from "next/navigation";

const COLLAPSE_KEY = "studio-sidebar-collapsed";

/** Focus the page when the route changes, so keyboard and screen reader users land on the new content. */
function RouteFocus() {
  const pathname = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

export function AppShell({ context, children }: { context: ShellContext; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [commandKey, setCommandKey] = useState("Ctrl");

  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    if (/Mac|iPhone|iPad/.test(navigator.userAgent)) setCommandKey("\u2318");
  }, []);

  function toggleCollapsed() {
    setCollapsed((value) => {
      localStorage.setItem(COLLAPSE_KEY, value ? "0" : "1");
      return !value;
    });
  }

  return (
    <ThemeProvider savedPreference={context.member.theme} csrfToken={context.csrfToken}>
      <TooltipProvider>
        <ToastProvider slow={context.slowMessages}>
          <AppChoiceProvider apps={context.apps} saved={context.chosenApp}>
            <a
              href="#main"
              className="fixed left-2 top-2 z-80 -translate-y-16 rounded-md bg-surface px-3 py-2 font-strong touch:flex touch:min-h-tap touch:items-center text-text focus:translate-y-0 focus:shadow-pop"
            >
              {messages.shell.skipToContent}
            </a>
            <AssistantProvider
              use={context.assistant}
              csrfToken={context.csrfToken}
              timeZone={context.timeZone}
              visibleHrefs={context.visibleHrefs}
              canUpload={context.canUpload}
            >
              <div className="flex min-h-dvh">
                <aside
                  className={cn(
                    "sticky top-3 z-40 my-3 ml-3 hidden h-[calc(100dvh-1.5rem)] flex-none rounded-panel bg-nav shadow-panel desktop:block",
                    collapsed ? "w-[4.5rem]" : "w-64",
                  )}
                >
                  <div className="flex h-full flex-col gap-3 px-3 pb-3 pt-4">
                    <Link
                      href="/"
                      className={cn(
                        "flex min-h-10 flex-none items-center rounded-lg px-2 no-underline",
                        collapsed && "justify-center px-0",
                      )}
                    >
                      <Brand nameClassName={collapsed ? "sr-only" : undefined} />
                    </Link>
                    <Button
                      onClick={() => setPaletteOpen(true)}
                      aria-haspopup="dialog"
                      className={cn(
                        "min-h-10 flex-none rounded-lg text-sm font-normal text-text-2",
                        collapsed ? "justify-center px-0" : "justify-start gap-2 px-3",
                      )}
                    >
                      <SearchIcon size={16} />
                      <span className={collapsed ? "sr-only" : "flex-1 truncate text-left"}>
                        {messages.shell.searchOrJump}
                      </span>
                      {collapsed ? null : (
                        <span aria-hidden="true" className="flex gap-1">
                          {[commandKey, "K"].map((key) => (
                            <kbd
                              key={key}
                              className="grid h-5 min-w-5 place-items-center rounded-sm border border-border bg-surface-2 px-1 font-sans text-[11px] font-medium"
                            >
                              {key}
                            </kbd>
                          ))}
                        </span>
                      )}
                    </Button>
                    <AppSwitcher
                      apps={context.apps}
                      addApp={context.addApp}
                      csrfToken={context.csrfToken}
                      collapsed={collapsed}
                    />
                    <nav
                      id="studio-nav"
                      aria-label={messages.shell.studioNav}
                      className="relative -mx-1 min-h-0 flex-1 overflow-y-auto p-1"
                    >
                      <NavList collapsed={collapsed} visibleHrefs={context.visibleHrefs} />
                    </nav>
                  </div>
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    aria-expanded={!collapsed}
                    aria-controls="studio-nav"
                    aria-label={collapsed ? messages.actions.expandSidebar : messages.actions.collapseSidebar}
                    className="absolute -right-3 top-6 grid size-6 place-items-center rounded-full border border-input-border bg-nav text-text-2 after:absolute after:-inset-2 after:content-[''] hover:bg-hover hover:text-text"
                  >
                    {collapsed ? <ChevronRightIcon size={14} /> : <ChevronLeftIcon size={14} />}
                  </button>
                </aside>
                <div className="flex min-w-0 flex-1 flex-col has-[[data-assistant-field]]:[--foot:4.5rem]">
                  <header className="sticky top-0 z-30 flex h-14 flex-none items-center gap-3 border-b border-border bg-bg px-6 phone:gap-2 phone:px-3 phone:max-[374px]:gap-1">
                    <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
                      <SheetTrigger asChild>
                        <Button className="flex-none desktop:hidden max-[374px]:min-w-tap max-[374px]:px-1">
                          <MenuIcon size={18} />
                          {/* The narrowest phones have no room for the word: it used to run out of the button. */}
                          <span className="max-[374px]:sr-only">{messages.shell.menu}</span>
                        </Button>
                      </SheetTrigger>
                      <SheetContent title={messages.shell.menuTitle} side="left">
                        <div className="grid gap-3 p-2">
                          <AppSwitcher
                            apps={context.apps}
                            addApp={context.addApp}
                            csrfToken={context.csrfToken}
                            onNavigate={() => setMenuOpen(false)}
                          />
                          <nav aria-label={messages.shell.studioNav}>
                            <NavList
                              onNavigate={() => setMenuOpen(false)}
                              visibleHrefs={context.visibleHrefs}
                            />
                          </nav>
                        </div>
                      </SheetContent>
                    </Sheet>
                    <Link
                      href="/"
                      className="inline-flex min-h-tap min-w-tap items-center justify-center no-underline desktop:hidden"
                    >
                      <Brand size={26} nameClassName="max-[479px]:sr-only" />
                    </Link>
                    <span className="flex-1" />
                    <Button
                      size="icon"
                      onClick={() => setPaletteOpen(true)}
                      aria-haspopup="dialog"
                      aria-label={messages.shell.searchOrJump}
                      className="desktop:hidden"
                    >
                      <SearchIcon size={16} />
                    </Button>
                    <NoticesMenu csrfToken={context.csrfToken} timeZone={context.timeZone} />
                    <ThemeSwitch />
                    <AccountMenu member={context.member} csrfToken={context.csrfToken} />
                  </header>
                  <main id="main" tabIndex={-1} className="min-w-0 flex-1">
                    <RouteFocus />
                    {context.previewRoleName ? (
                      <PreviewBanner roleName={context.previewRoleName} csrfToken={context.csrfToken} />
                    ) : null}
                    {context.zoneMissing ? (
                      <TimeZoneBanner csrfToken={context.csrfToken} canChoose={context.canSetUp} />
                    ) : null}
                    {/* Pages with a settings column beside their main part mark themselves with data-wide.
                      The post editor is a workspace of its own and marks itself with data-fill. */}
                    <div className="mx-auto max-w-[998px] has-[[data-wide]]:max-w-[1240px] px-6 pb-8 pt-6 phone:px-3 phone:pb-6 phone:pt-4 has-[[data-fill]]:max-w-none has-[[data-fill]]:p-0">
                      {children}
                    </div>
                  </main>
                  <AssistantField />
                </div>
                <AssistantPlace />
              </div>
            </AssistantProvider>
            <Palette open={paletteOpen} onOpenChange={setPaletteOpen} visibleHrefs={context.visibleHrefs} />
          </AppChoiceProvider>
        </ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
