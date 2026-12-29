import { pictureForModel } from "@studio/core/ai/pictures";
import type { AgentPicture } from "@studio/core/ai/provider";
import { ASSISTANT_LIMITS, type Attachment, type StoredMessage } from "@studio/core/assistant/types";
import { logger } from "@studio/core/logging/logger";
import { getMedia, hasThumb } from "@studio/core/media/service";
import { mayRun, type ToolCaller } from "@studio/core/tools/guard";
import { EVERYTHING } from "../catalogue";
import type { StudioDeps } from "../operation";

/** Files a person adds to a message. A picture or video is in the library already; the page uploaded it there. */

const readFile = EVERYTHING.find((o) => o.name === "get_file")!;

/** The files as they are stored with the message, or null when one is gone or not for this person. */
export async function attached(
  studio: StudioDeps,
  caller: ToolCaller,
  files: readonly ({ id: string } | { name: string; text: string })[],
): Promise<Attachment[] | null> {
  const out: Attachment[] = [];
  for (const file of files) {
    if ("text" in file) {
      out.push({ kind: "text", name: oneLine(file.name), text: file.text });
      continue;
    }
    const row = mayRun(caller, readFile) ? null : await getMedia(studio.db, caller.session, file.id);
    if (!row) return null;
    const kind = row.mimeType.startsWith("video/") ? "video" : "image";
    out.push({ kind, id: row.id, name: oneLine(row.fileName) });
  }
  return out;
}

/** Names stand in the bracket of facts before the person's words. */
const oneLine = (name: string) => name.replace(/[\s"[\]]+/g, " ").trim() || "file";

/** The newest pictures of the chat. Asked for again each time: a file may be deleted, or a person's apps changed. */
export async function picturesOf(
  studio: StudioDeps,
  caller: ToolCaller,
  messages: readonly StoredMessage[],
): Promise<Map<string, AgentPicture>> {
  const ids = messages.flatMap((m) =>
    m.role === "user" ? (m.files ?? []).flatMap((f) => (f.kind === "image" ? [f.id] : [])) : [],
  );
  const pictures = new Map<string, AgentPicture>();
  if (ids.length === 0 || mayRun(caller, readFile)) return pictures;
  for (const id of [...new Set(ids)].slice(-ASSISTANT_LIMITS.pictures)) {
    const row = await getMedia(studio.db, caller.session, id);
    if (!row || !hasThumb(row)) continue;
    try {
      pictures.set(id, await pictureForModel(await studio.media().store.get(row.storageKey)));
    } catch (error) {
      // The answer is still good without it, and the model is told that it does not see it.
      logger().warn({ event: "assistant.picture", file: id, err: error }, "picture not read");
    }
  }
  return pictures;
}
