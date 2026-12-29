import { docCall, type DocAnswer } from "../docs-api";
import type { News, Reply, SentStep, SyncPort } from "./sync";

/** What an answer of the server means for the page that asked. */
export function replyOf<T>(answer: DocAnswer<T>): Reply<T> {
  if (answer.ok) return { kind: "ok", data: answer.data };
  const { status, code, message } = answer;
  if (code === "behind") return { kind: "behind", steps: answer.data.steps as SentStep[] };
  if (code === "locked") return { kind: "over", reason: "locked" };
  if (status === 404) return { kind: "over", reason: "gone" };
  // A step the server cannot read will not get better by sending it again.
  if (code === "too_far" || status === 400) return { kind: "over", reason: "too_far" };
  if (status === 0 || status === 429 || status >= 500) return { kind: "later" };
  return { kind: "refused", message };
}

export function docPort(docId: string, csrfToken: string): SyncPort {
  return {
    news: async (ask) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(ask)) if (value !== null) query.set(key, String(value));
      return replyOf(await docCall<News>(`/${docId}/steps?${query}`, csrfToken));
    },
    send: async (what) =>
      replyOf(
        await docCall<{ version: number }>(`/${docId}/steps`, csrfToken, { method: "POST", body: what }),
      ),
  };
}
