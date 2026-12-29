"use client";

import type { DocListItem } from "@studio/core/docs/docs";
import { useToast } from "@studio/ui";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { docCall } from "../../lib/docs-api";
import { docsText as t } from "../../lib/docs-text";

export type DocItem = Omit<DocListItem, "updatedAt"> & { updatedAt: string };

export type DocsUse = {
  csrfToken: string;
  timeZone: string;
  /** The moment the page was made, so the server and the browser say the same days. */
  now: string;
  memberId: string;
  memberName: string;
  /** May lock docs. */
  canManage: boolean;
  /** May make a blog draft from a doc. */
  canPost: boolean;
  canUpload: boolean;
  /** May look at Files, at posts and at the content plan, so a doc can show them. */
  canFiles: boolean;
  canPosts: boolean;
  canPlan: boolean;
  apps: { slug: string; name: string }[];
  /** Apps a blog draft can be made for. */
  blogApps: { slug: string; name: string }[];
};

type NewDocInput = {
  parentId?: string | null;
  privateToMe?: boolean;
  template?: string;
  title?: string;
  /** A table instead of a page to write on. */
  table?: boolean;
  /** The table stands in the text of its parent. */
  inText?: boolean;
  /** False: the caller opens it, after it has done something else first. */
  open?: boolean;
};

type DocsState = DocsUse & {
  docs: DocItem[];
  titleOf: (id: string) => string;
  childrenOf: (parentId: string | null) => DocItem[];
  /** The docs a doc is in, from the top. */
  pathOf: (id: string) => DocItem[];
  /** Every doc inside a doc, at any depth. */
  insideOf: (id: string) => DocItem[];
  reload: () => Promise<void>;
  patch: (id: string, change: Partial<DocItem>) => void;
  /** Makes a doc and opens it with the caret in its title. Null when it could not be made. */
  newDoc: (input?: NewDocInput) => Promise<string | null>;
  /** True once, for a doc that was just made here. */
  takeFresh: (id: string) => boolean;
};

const DocsContext = createContext<DocsState | null>(null);

export function useDocs(): DocsState {
  const value = useContext(DocsContext);
  if (!value) throw new Error("useDocs must be used inside DocsProvider");
  return value;
}

/** The list of docs, shared by the tree, the home page and the open doc. */
export function DocsProvider({
  use,
  initial,
  children,
}: {
  use: DocsUse;
  initial: DocItem[];
  children: ReactNode;
}) {
  const [docs, setDocs] = useState(initial);
  const { show } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const fresh = useRef<string | null>(null);
  const { csrfToken } = use;

  const reload = useCallback(async () => {
    const answer = await docCall<{ docs: DocItem[] }>("", csrfToken);
    if (answer.ok) setDocs(answer.data.docs);
  }, [csrfToken]);

  // Others add and rename docs too. The list is read again when the member comes back to the page or opens a doc.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else void reload();
  }, [pathname, reload]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [reload]);

  const patch = useCallback(
    (id: string, change: Partial<DocItem>) =>
      setDocs((list) => list.map((d) => (d.id === id ? { ...d, ...change } : d))),
    [],
  );

  const newDoc = useCallback(
    async ({ open = true, ...input }: NewDocInput = {}) => {
      const made = await docCall<{ id: string }>("", csrfToken, { method: "POST", body: input });
      if (!made.ok) {
        show({ title: made.message, tone: "error" });
        return null;
      }
      fresh.current = made.data.id;
      await reload();
      if (open) router.push(`/docs/${made.data.id}`);
      return made.data.id;
    },
    [csrfToken, reload, router, show],
  );

  const takeFresh = useCallback((id: string) => {
    if (fresh.current !== id) return false;
    fresh.current = null;
    return true;
  }, []);

  const value = useMemo<DocsState>(() => {
    const byId = new Map(docs.map((d) => [d.id, d]));
    const inside = new Map<string | null, DocItem[]>();
    for (const doc of docs) {
      const list = inside.get(doc.parentId);
      if (list) list.push(doc);
      else inside.set(doc.parentId, [doc]);
    }
    const childrenOf = (parentId: string | null) => inside.get(parentId) ?? [];
    const insideOf = (id: string): DocItem[] => childrenOf(id).flatMap((d) => [d, ...insideOf(d.id)]);
    const pathOf = (id: string): DocItem[] => {
      const parent = byId.get(byId.get(id)?.parentId ?? "");
      return parent ? [...pathOf(parent.id), parent] : [];
    };
    return {
      ...use,
      docs,
      titleOf: (id) => byId.get(id)?.title || t.untitled,
      childrenOf,
      insideOf,
      pathOf,
      reload,
      patch,
      newDoc,
      takeFresh,
    };
  }, [use, docs, reload, patch, newDoc, takeFresh]);

  return <DocsContext.Provider value={value}>{children}</DocsContext.Provider>;
}
