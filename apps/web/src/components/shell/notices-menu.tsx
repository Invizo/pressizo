"use client";

import { BellIcon, Button, Sheet, SheetContent, SheetTrigger, useToast } from "@studio/ui";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

type Item = { id: string; message: string; link: string | null; read: boolean; createdAt: string };

/** How often an open page asks for new notifications. It does not ask while its tab is hidden. */
export const REFRESH_MS = 30_000;

/**
 * The member's own notifications: a post that waits for their approval, was approved, sent back, published or failed.
 * New ones are announced on the page the member is on.
 */
export function NoticesMenu({ csrfToken, timeZone }: { csrfToken: string; timeZone: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const isOpen = useRef(false);
  const signedOut = useRef(false);
  /** The notifications this page has had. Null before the first answer, which is a backlog and not news. */
  const known = useRef<Set<string> | null>(null);

  const show = useCallback((next: boolean) => {
    isOpen.current = next;
    setOpen(next);
  }, []);

  const load = useCallback(async (): Promise<Item[]> => {
    if (signedOut.current) return [];
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      signedOut.current = res.status === 401;
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { unread: number; items: Item[] };
      const before = known.current;
      known.current = new Set([...(before ?? []), ...data.items.map((n) => n.id)]);
      setUnread(data.unread);
      setItems(data.items);
      setFailed(false);
      return before ? data.items.filter((n) => !n.read && !before.has(n.id)) : [];
    } catch {
      setFailed(true);
      return [];
    }
  }, []);

  const markRead = useCallback(
    async (id?: string) => {
      await fetch("/api/notifications", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(id ? { id } : {}),
      }).catch(() => null);
      await load();
    },
    [csrfToken, load],
  );

  const refresh = useCallback(async () => {
    const fresh = await load();
    const [first] = fresh;
    if (!first || isOpen.current) return;
    const { id, link } = first;
    if (fresh.length > 1)
      toast.show({
        title: `${fresh.length} new notifications`,
        action: { label: "Show", altText: "Open Notifications in the top bar", onSelect: () => show(true) },
      });
    else
      toast.show({
        title: "New notification",
        description: first.message,
        action: link
          ? {
              label: "Open",
              altText: "Open it from Notifications in the top bar",
              onSelect: () => {
                router.push(link);
                void markRead(id);
              },
            }
          : undefined,
      });
  }, [load, markRead, router, show, toast]);

  // The effects below must not start again because a callback changed.
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  }, [refresh]);

  useEffect(() => {
    void latest.current();
  }, [pathname]);

  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === "visible") void latest.current();
    };
    const timer = setInterval(ask, REFRESH_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, []);

  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      new Date(iso),
    );

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        show(next);
        if (next) void load();
      }}
    >
      <SheetTrigger asChild>
        <Button data-testid="notices-button" className="touch:min-w-tap">
          <BellIcon size={16} />
          <span className="phone:sr-only">Notifications</span>
          {unread > 0 ? (
            <span className="rounded-sm bg-crit-fill px-1.5 text-xs text-white" data-testid="notices-unread">
              {unread}
              <span className="sr-only"> unread</span>
            </span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent title="Notifications" side="right">
        <div className="grid gap-3 p-3">
          {items === null && !failed ? (
            <p>Loading your notifications...</p>
          ) : items === null ? (
            <p role="alert" className="text-crit">
              The Studio could not load your notifications. Close this panel and open it again.
            </p>
          ) : items.length === 0 ? (
            <p>
              Nothing yet. This is where you see that a post waits for your approval, that yours was approved,
              sent back, published or failed, and that somebody mentioned you in a doc.
            </p>
          ) : (
            <>
              {failed ? (
                <p role="alert" className="text-crit">
                  The Studio could not check for new notifications. These are the ones from before.
                </p>
              ) : null}
              <div>
                <Button type="button" disabled={unread === 0} onClick={() => void markRead()}>
                  Mark all as read
                </Button>
              </div>
              <ul className="grid gap-2">
                {items.map((n) => (
                  <li key={n.id} className="grid gap-1 rounded-md border border-border bg-surface p-3">
                    <p className="[overflow-wrap:anywhere]">
                      {!n.read ? <span className="font-strong">New. </span> : null}
                      {n.message}
                    </p>
                    <p className="text-xs text-text-2">{when(n.createdAt)}</p>
                    {n.link ? (
                      <Link
                        href={n.link}
                        onClick={() => {
                          show(false);
                          if (!n.read) void markRead(n.id);
                        }}
                      >
                        Open
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
