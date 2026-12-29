import { mayRun, type ToolCaller } from "@studio/core/tools/guard";
import type { Mention } from "@studio/core/assistant/types";
import { EVERYTHING } from "../catalogue";
import type { StudioDeps } from "../operation";
import { runOperation } from "../run";

const EACH = 6;
const SCANNED = 100;

export type MentionItem = Mention & { kind: "blog" | "social" | "doc" };

/** Blog posts, social posts and docs whose title or text has these words, the newest first. */
export async function mentionable(
  studio: StudioDeps,
  caller: ToolCaller,
  search: string,
): Promise<MentionItem[]> {
  const read = async (name: string, input: Record<string, unknown>) => {
    const operation = EVERYTHING.find((o) => o.name === name)!;
    // Asked first, so a list this person may not see is left out and not written down as a refusal.
    if (mayRun(caller, operation)) return null;
    const result = await runOperation(studio, caller, operation, input);
    return result.ok ? result.data : null;
  };
  const [blog, social, written] = await Promise.all([
    read("list_posts", { limit: EACH, ...(search ? { search } : {}) }),
    read("list_social_posts", { limit: search ? SCANNED : EACH }),
    read("list_docs", { limit: EACH, ...(search ? { search } : {}) }),
  ]);
  const wanted = search.toLowerCase();
  const posts = ((blog?.posts ?? []) as { id: string; title: string }[])
    .filter((p) => p.title)
    .map((p) => ({ kind: "blog" as const, title: p.title, path: `/posts/${p.id}` }));
  const texts = ((social?.items ?? []) as { id: string; excerpt: string }[])
    .filter((p) => p.excerpt.trim() && p.excerpt.toLowerCase().includes(wanted))
    .slice(0, EACH)
    .map((p) => ({
      kind: "social" as const,
      title: p.excerpt.replace(/\s+/g, " ").trim().slice(0, 60),
      path: `/compose?post=${p.id}`,
    }));
  const docs = ((written?.items ?? []) as { id: string; title: string }[])
    .filter((d) => d.title)
    .map((d) => ({ kind: "doc" as const, title: d.title, path: `/docs/${d.id}` }));
  return [...posts, ...texts, ...docs];
}
