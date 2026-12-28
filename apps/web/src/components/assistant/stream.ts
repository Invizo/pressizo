import type { AnswerLine } from "@studio/core/assistant/types";
import { assistantText as t } from "../../lib/assistant-text";

export type Sent = { ok: true } | { ok: false; code: string; message: string };

const lineIn = (raw: string): AnswerLine | null => (raw ? (JSON.parse(raw) as AnswerLine) : null);

/** Sends one message and hands over the answer line by line. `ok` says that it came to its end. */
export async function sendMessage(input: {
  csrfToken: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
  onLine: (line: AnswerLine) => void;
}): Promise<Sent> {
  let started = false;
  const broke = (): Sent => ({ ok: false, code: "network", message: started ? t.brokeOff : t.noNetwork });
  try {
    const res = await fetch("/api/assistant/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": input.csrfToken },
      body: JSON.stringify(input.body),
      credentials: "same-origin",
      signal: input.signal,
    });
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      return { ok: false, code: data.error ?? "failed", message: data.message ?? t.noNetwork };
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return broke();
      const lines = (rest + value).split("\n");
      rest = lines.pop() ?? "";
      for (const raw of lines) {
        const line = lineIn(raw);
        if (!line) continue;
        started = true;
        if ("error" in line) return { ok: false, code: line.error, message: line.message };
        input.onLine(line);
        if ("done" in line) return { ok: true };
      }
    }
  } catch {
    return broke();
  }
}

/** Any other request of the panel. */
export async function call<T>(
  path: string,
  options: { csrfToken?: string; method?: string; body?: unknown } = {},
): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
  try {
    const res = await fetch(`/api/assistant/${path}`, {
      method: options.method ?? "GET",
      credentials: "same-origin",
      headers: {
        ...(options.csrfToken ? { "x-csrf-token": options.csrfToken } : {}),
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const data = (await res.json().catch(() => ({}))) as T & { message?: string };
    return res.ok
      ? { ok: true, data }
      : { ok: false, status: res.status, message: data.message ?? t.noNetwork };
  } catch {
    return { ok: false, status: 0, message: t.noNetwork };
  }
}
