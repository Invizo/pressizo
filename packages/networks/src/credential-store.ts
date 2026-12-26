import type { CredentialActor } from "@studio/core/credentials/store";
import type { SetupGroup, StoredValues } from "./setup-shapes";

export type { StoredValues };

export type StoredStatus = {
  set: boolean;
  /** The id is not a secret and is shown back in the form. Null when nothing is stored or it cannot be read. */
  clientId: string | null;
  /** LinkedIn only: what the developer app can do. Null when nothing was chosen. */
  access: string | null;
  updatedAt: Date | null;
  /** A row exists but the encryption key no longer opens it: treat as not set up and ask for the values again. */
  unreadable: boolean;
};

/** Who acted. The whole actor goes to the shared store, which writes the activity entry. */
export type { CredentialActor };

/**
 * What the network setup needs from the encrypted `connection_credentials` store (workspace-credentials spec).
 * Server side only. `get` returns secrets and must never be called from code that answers a browser;
 * `status` is the only read a response may be built from.
 */
export interface CredentialStore {
  get(group: SetupGroup): Promise<StoredValues | null>;
  status(group: SetupGroup): Promise<StoredStatus>;
  set(group: SetupGroup, values: StoredValues, actor: CredentialActor): Promise<void>;
  delete(group: SetupGroup, actor: CredentialActor): Promise<void>;
}

/** Holds values in memory for tests. Not used by the running app. */
export function createMemoryCredentialStore(
  options: { now?: () => Date; unreadable?: SetupGroup[] } = {},
): CredentialStore & { dump(): Record<string, StoredValues> } {
  const rows = new Map<SetupGroup, { values: StoredValues; updatedAt: Date }>();
  const unreadable = new Set(options.unreadable ?? []);
  const now = options.now ?? (() => new Date());
  return {
    async get(group) {
      if (unreadable.has(group)) return null;
      return rows.get(group)?.values ?? null;
    },
    async status(group) {
      if (unreadable.has(group))
        return { set: false, clientId: null, access: null, updatedAt: null, unreadable: true };
      const row = rows.get(group);
      return row
        ? {
            set: true,
            clientId: row.values.clientId,
            access: row.values.access ?? null,
            updatedAt: row.updatedAt,
            unreadable: false,
          }
        : { set: false, clientId: null, access: null, updatedAt: null, unreadable: false };
    },
    async set(group, values) {
      unreadable.delete(group);
      rows.set(group, { values: { ...values }, updatedAt: now() });
    },
    async delete(group) {
      unreadable.delete(group);
      rows.delete(group);
    },
    dump: () => Object.fromEntries([...rows].map(([g, r]) => [g, { ...r.values }])),
  };
}
