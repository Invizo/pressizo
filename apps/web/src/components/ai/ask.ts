import { aiText as t } from "../../lib/ai-text";

/** One line of a streamed answer. Between them the server sends empty lines while the model thinks. */
type Line = { text?: string; done?: boolean; error?: string; message?: string };

export type AskResult = { ok: true } | { ok: false; message: string };

/** Sends one message of a writing chat and hands over the answer piece by piece, as the provider writes it. */
export async function askAi(input: {
  csrfToken: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
  onText: (text: string) => void;
}): Promise<AskResult> {
  let started = false;
  try {
    const res = await fetch("/api/ai/suggest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": input.csrfToken },
      body: JSON.stringify({ ...input.body, stream: true }),
      credentials: "same-origin",
      signal: input.signal,
    });
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as Line;
      return { ok: false, message: data.message ?? t.noNetwork };
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop() ?? "";
      for (const raw of lines) {
        if (!raw) continue;
        const line = JSON.parse(raw) as Line;
        if (line.text) {
          started = true;
          input.onText(line.text);
        }
        if (line.done) return { ok: true };
        if (line.error) return { ok: false, message: line.message ?? t.brokeOff };
      }
    }
    return { ok: false, message: t.brokeOff };
  } catch {
    return { ok: false, message: started ? t.brokeOff : t.noNetwork };
  }
}
