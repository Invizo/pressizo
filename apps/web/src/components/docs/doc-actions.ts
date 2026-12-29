"use client";

import { useToast } from "@studio/ui";
import { usePathname, useRouter } from "next/navigation";
import { useMemo } from "react";
import { docCall } from "../../lib/docs-api";
import { docsText as t } from "../../lib/docs-text";
import { useDocs } from "./docs-context";

type Named = { id: string; title: string; parentId: string | null };

/** What the menus in the tree and on a doc do. Each says what happened, or why it did not. */
export function useDocActions() {
  const { csrfToken, reload, patch, docs, insideOf } = useDocs();
  const { show } = useToast();
  const router = useRouter();
  const pathname = usePathname();

  return useMemo(() => {
    const call = async <T>(path: string, method: string, body: unknown, said?: string): Promise<T | null> => {
      const answer = await docCall<T>(path, csrfToken, { method, body });
      if (!answer.ok) show({ title: answer.message, tone: "error" });
      else if (said) show({ title: said, tone: "success" });
      return answer.ok ? answer.data : null;
    };
    const changed = async (id: string, body: unknown, said: string) => {
      const done = await call(`/${id}`, "PATCH", body, said);
      if (done) await reload();
      return done !== null;
    };
    const back = async (doc: Named) => {
      const done = await call<{ atTop?: boolean }>(`/${doc.id}/restore`, "POST", {});
      if (!done) return false;
      show({
        title: t.deleted.isBack(doc.title || t.untitled),
        description: done.atTop ? t.deleted.atTop : undefined,
        tone: "success",
      });
      await reload();
      router.refresh();
      return true;
    };
    return {
      pin: async (doc: Named, pinned: boolean) => {
        patch(doc.id, { pinned });
        return changed(doc.id, { pinned }, pinned ? t.said.pinned : t.said.unpinned);
      },
      keepForMe: (doc: Named, mine: boolean) =>
        changed(doc.id, { privateToMe: mine }, mine ? t.said.mine : t.said.shared),
      lock: async (doc: Named, on: boolean) => {
        const done = await call(`/${doc.id}/lock`, "POST", { on }, on ? t.said.locked : t.said.unlocked);
        if (done) await reload();
        return done !== null;
      },
      /** Another place among the docs beside it: in front of `before`, or at the end. */
      place: async (doc: Named, before: string | null) => {
        const done = await call(`/${doc.id}/move`, "POST", { parentId: doc.parentId, before });
        if (done) await reload();
      },
      copy: async (doc: Named) => {
        const made = await call<{ id: string }>("", "POST", { copyOf: doc.id }, t.said.copied);
        if (!made) return;
        await reload();
        router.push(`/docs/${made.id}`);
      },
      remove: async (doc: Named) => {
        const open = pathname.split("/")[2];
        const gone = [doc.id, ...insideOf(doc.id).map((d) => d.id)];
        const done = await call(`/${doc.id}`, "DELETE", undefined);
        if (!done) return;
        show({
          title: t.said.deleted(doc.title || t.untitled),
          tone: "success",
          action: { label: t.said.undo, altText: t.said.undoAlt, onSelect: () => void back(doc) },
        });
        if (open && gone.includes(open)) router.push(doc.parentId ? `/docs/${doc.parentId}` : "/docs");
        await reload();
      },
      back,
      call,
    };
  }, [csrfToken, reload, patch, docs, insideOf, show, router, pathname]);
}
