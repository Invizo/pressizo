/**
 * What the GitHub code needs from the encrypted credential store (change studio-self-service-setup, group 2).
 * The store is injected like every other dependency. The real one seals values with the SecretBox and is
 * wired in at apps/web/src/lib/credential-store.ts. Values returned here stay on the server: the
 * browser only ever gets `CredentialStatus`.
 */
import type { CredentialActor } from "@studio/core/credentials/store";

export type CredentialValues = Record<string, string>;

export type CredentialStatus = {
  set: boolean;
  updatedAt: Date | null;
  /** True when a row exists but the encryption key no longer opens it. The group counts as not set up. */
  unreadable: boolean;
};

export type CredentialRead =
  { ok: true; values: CredentialValues; updatedAt: Date } | { ok: false; reason: "none" | "unreadable" };

/** Who acted. The whole actor goes to the shared store, which writes the activity entry. */
export type { CredentialActor };

export interface CredentialStore {
  get(group: string): Promise<CredentialRead>;
  save(group: string, values: CredentialValues, actor: CredentialActor): Promise<void>;
  clear(group: string, actor: CredentialActor): Promise<void>;
  status(group: string): Promise<CredentialStatus>;
}

/** The group key for the GitHub App's values. */
export const GITHUB_APP_GROUP = "github_app";

/** In memory fake for tests. `corrupt(group)` makes a group read as unreadable, like a replaced key. */
export function createMemoryCredentialStore(
  now: () => Date = () => new Date(),
): CredentialStore & { corrupt(group: string): void; raw(group: string): CredentialValues | undefined } {
  const rows = new Map<string, { values: CredentialValues; updatedAt: Date; unreadable: boolean }>();
  return {
    async get(group) {
      const row = rows.get(group);
      if (!row) return { ok: false, reason: "none" };
      if (row.unreadable) return { ok: false, reason: "unreadable" };
      return { ok: true, values: { ...row.values }, updatedAt: row.updatedAt };
    },
    async save(group, values) {
      rows.set(group, { values: { ...values }, updatedAt: now(), unreadable: false });
    },
    async clear(group) {
      rows.delete(group);
    },
    async status(group) {
      const row = rows.get(group);
      return row
        ? { set: !row.unreadable, updatedAt: row.updatedAt, unreadable: row.unreadable }
        : { set: false, updatedAt: null, unreadable: false };
    },
    corrupt(group) {
      const row = rows.get(group);
      if (row) row.unreadable = true;
    },
    raw: (group) => rows.get(group)?.values,
  };
}
