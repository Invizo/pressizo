import type { CredentialGroup } from "@studio/core/credentials/groups";
import type { CredentialStore as CoreStore } from "@studio/core/credentials/store";
import type { CredentialStore } from "./credential-store";
import type { SetupGroup, StoredValues } from "./setup-shapes";

/**
 * The network setup's CredentialStore on top of the shared encrypted store (`connection_credentials`).
 * Takes the process's one shared store (not a database handle) so its short read cache sees every save.
 * The groups of the two stores have the same names. A value the store cannot open reads as nothing here and
 * as "unreadable" in `status`, so the page asks for the values again.
 */
export function wireCredentialStore(core: CoreStore): CredentialStore {
  const group = (g: SetupGroup): CredentialGroup => g;
  return {
    async get(g) {
      const read = await core.get(group(g));
      if (read.state !== "set") return null;
      const { clientId, clientSecret, access } = read.values;
      return clientId && clientSecret ? { clientId, clientSecret, ...(access ? { access } : {}) } : null;
    },
    async status(g) {
      const s = await core.status(group(g));
      return {
        set: s.state === "set",
        clientId: s.state === "set" ? (s.display.clientId ?? null) : null,
        access: s.state === "set" ? (s.display.access ?? null) : null,
        updatedAt: s.updatedAt,
        unreadable: s.state === "unreadable",
      };
    },
    async set(g, values: StoredValues, actor) {
      const result = await core.save(group(g), values, actor);
      if (!result.ok) throw new Error(`credential save refused: ${result.code} ${result.field}`);
    },
    async delete(g, actor) {
      await core.clear(group(g), actor);
    },
  };
}
