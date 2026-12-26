import { createHash } from "node:crypto";
import { authorize } from "@studio/core/rbac/authorize";
import { DESCRIPTION_MAX, MAX_VIDEO_BYTES } from "@studio/core/media/limits";
import { mediaInScope, uploadMedia } from "@studio/core/media/service";
import type { OperationRule, ToolCaller } from "@studio/core/tools/guard";
import { z } from "zod";
import { iso, notFound, operation, OperationError, time, unwrap, type StudioDeps } from "./operation";
import { runOperation, type CallResult } from "./run";

/** POST /api/v1/media: a file as the raw body, for what is too large for a JSON call. */

export const UPLOAD_PATH = "/media";
export const MAX_UPLOAD_BYTES = MAX_VIDEO_BYTES + 1_048_576;
export const UPLOAD_RULE: OperationRule = {
  name: "upload_file",
  scope: "write",
  permissions: ["blog.upload"],
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const uploadedFile = z.object({
  id: z.uuid(),
  app: z.string().nullable().describe("null: every app shares it."),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationSeconds: z.number().nullable(),
  createdAt: time,
});

/** One upload as an operation, so permission, limit, repeat key and answer work as for every other call. */
export const uploadOperation = (bytes: Buffer) =>
  operation({
    ...UPLOAD_RULE,
    title: "Upload a file",
    description: "Uploads an image or video as the raw request body.",
    area: "files",
    http: { method: "POST", path: UPLOAD_PATH },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      app: z.string().regex(SLUG, 'Name an app in the x-app header, or "company".'),
      fileName: z.string().min(1, "Give the file a name in the x-file-name header.").max(255),
      description: z.string().max(DESCRIPTION_MAX),
      sha256: z.string(),
    }),
    output: uploadedFile,
    async run(ctx, input) {
      const app = input.app === "company" ? null : input.app;
      const reach = authorize(ctx.session, "blog.upload", { app, mutation: true });
      if (!reach.ok) throw new OperationError(reach.status, reach.code, reach.message);
      if (!mediaInScope(ctx.session, { appSlug: app })) throw notFound("That app");
      const { media } = unwrap(
        await uploadMedia(ctx.studio.media(), ctx.actor, {
          app,
          fileName: input.fileName,
          bytes,
          description: input.description,
        }),
      );
      return {
        id: media.id,
        app: media.appSlug,
        fileName: media.fileName,
        mimeType: media.mimeType,
        sizeBytes: media.sizeBytes,
        width: media.width,
        height: media.height,
        durationSeconds: media.durationSeconds,
        createdAt: iso(media.createdAt),
      };
    },
  });

const decoded = (value: string | null): string => {
  try {
    return decodeURIComponent(value ?? "");
  } catch {
    return value ?? "";
  }
};

/** Files of one tool that are read or stored at this moment. Each is held in memory, up to 200 MB. */
const running = new Map<string, number>();
const AT_ONCE = 2;

/** Runs `upload` unless two files of this tool are on their way already; then null. */
export async function inTurn<T>(credentialId: string, upload: () => Promise<T>): Promise<T | null> {
  const now = running.get(credentialId) ?? 0;
  if (now >= AT_ONCE) return null;
  running.set(credentialId, now + 1);
  try {
    return await upload();
  } finally {
    const left = running.get(credentialId)! - 1;
    if (left > 0) running.set(credentialId, left);
    else running.delete(credentialId);
  }
}

/** The caller has done `admitCall` with UPLOAD_RULE, before it read the file. */
export function uploadFile(
  studio: StudioDeps,
  caller: ToolCaller,
  headers: Headers,
  bytes: Buffer,
  repeatKey: string | null,
): Promise<CallResult> {
  return runOperation(
    studio,
    caller,
    uploadOperation(bytes),
    {
      app: headers.get("x-app")?.trim() ?? "",
      fileName: decoded(headers.get("x-file-name")).trim(),
      description: decoded(headers.get("x-description")),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
    repeatKey,
    true,
  );
}
