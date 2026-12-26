import type { CredentialGroup } from "@studio/core/credentials/groups";
import type { CredentialStore as CoreStore } from "@studio/core/credentials/store";
import type { CredentialStore, CredentialValues } from "./credential-store";

/** The GitHub code calls the App's address name `slug`; the shared store (and the environment) call it `appSlug`. */
const toCore = (values: CredentialValues): CredentialValues => {
  const { slug, ...rest } = values;
  return slug === undefined ? rest : { ...rest, appSlug: slug };
};
const fromCore = (values: CredentialValues): CredentialValues => {
  const { appSlug, ...rest } = values;
  return appSlug === undefined ? rest : { ...rest, slug: appSlug };
};

/**
 * The GitHub code's CredentialStore on top of the shared encrypted store (`connection_credentials`).
 * The only place that knows both vocabularies. A refused save (a missing required field) throws, as a
 * failed write would: the caller has already checked the values.
 */
export function githubCredentialStore(core: CoreStore): CredentialStore {
  return {
    async get(group) {
      const read = await core.get(group as CredentialGroup);
      if (read.state === "set") return { ok: true, values: fromCore(read.values), updatedAt: read.updatedAt };
      return { ok: false, reason: read.state === "unreadable" ? "unreadable" : "none" };
    },
    async save(group, values, actor) {
      const result = await core.save(group as CredentialGroup, toCore(values), actor);
      if (!result.ok) throw new Error(`credential save refused: ${result.code} ${result.field}`);
    },
    async clear(group, actor) {
      await core.clear(group as CredentialGroup, actor);
    },
    async status(group) {
      const s = await core.status(group as CredentialGroup);
      return { set: s.state === "set", updatedAt: s.updatedAt, unreadable: s.state === "unreadable" };
    },
  };
}
