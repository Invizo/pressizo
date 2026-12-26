import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import type { MediaActor, MediaDeps } from "@studio/core/media/service";
import { createStorage, storageConfigFrom, type ObjectStore } from "@studio/core/media/storage";
import { authDeps } from "./auth";

let store: ObjectStore | undefined;

/** The library's view of this process: the database and the S3 compatible bucket. */
export function mediaDeps(): MediaDeps {
  store ??= createStorage(storageConfigFrom(config()));
  return { db: db(), store };
}

/** The acting member, always as themselves. */
export function mediaActor(session: ResolvedSession, request: Request): MediaActor {
  return {
    memberId: session.member.id,
    email: session.member.email,
    name: session.member.name,
    ip: clientIp(request.headers, authDeps().trustProxy),
  };
}
