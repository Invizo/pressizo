import type { ActivityEvent } from "@studio/core/activity/record";
import type { CredentialActor, CredentialStore, StoredStatus } from "./credential-store";
import { networkSettings, type NetworkSettings, type StoredSettings } from "./accounts/config";
import { NETWORK_NAMES, type NetworkId } from "./media-limits";
import { guideFor, setupGroupOf, type SetupField, type SetupGroup } from "./setup-guides";
import { LINKEDIN_ACCESS, type LinkedInApp, type StoredValues } from "./setup-shapes";

type Cfg = Parameters<typeof networkSettings>[0];

/** What the setup pages need from the outside. `audit` writes the activity log entry (never with values). */
export type SetupDeps = {
  cfg: Cfg;
  store: CredentialStore;
  audit: (event: ActivityEvent) => Promise<void>;
};

export type SetupActor = CredentialActor;

/** What a browser may learn about a network's setup. No secret, ever. */
export type SetupStatus = {
  network: NetworkId;
  /** Null for Bluesky. */
  group: SetupGroup | null;
  /** The networks that become connectable when this setup is saved. */
  sharedWith: NetworkId[];
  /** Where the values in use come from. */
  source: NetworkSettings["source"];
  /** The network can be connected now. */
  ready: boolean;
  /** Shown back in the form. Present for stored values only; the environment's id is not echoed. */
  clientId: string | null;
  /** What the LinkedIn developer app can do. Null for every other network. */
  access: LinkedInApp | null;
  secretSaved: boolean;
  updatedAt: string | null;
  /** Values are saved but the encryption key no longer opens them. */
  unreadable: boolean;
  /** The environment decides, so the form cannot change anything. */
  lockedByServer: boolean;
};

export type SetupFailure = {
  ok: false;
  status: 404 | 409 | 422 | 500;
  code:
    | "unknown_network"
    | "no_setup_needed"
    | "missing_field"
    | "too_long"
    | "unknown_access"
    | "set_by_server"
    | "store_unavailable";
  message: string;
  field?: "clientId" | "clientSecret" | "access";
};

export const SETUP_MESSAGES = {
  unknown: "Choose one of the listed networks.",
  noneNeeded: (name: string) => `${name} needs no developer app, so there is nothing to set up.`,
  missing: (field: SetupField, network: string) =>
    `Enter the ${field.label} from your ${network} developer app. Nothing was saved.`,
  tooLong: (field: SetupField) =>
    `The ${field.label} is too long to be right. Check you copied the whole value and nothing else.`,
  unknownAccess: "Choose one of the listed kinds of app. Nothing was saved.",
  setByServer: "These values are set by the server, so they cannot be changed here.",
  storeDown: "The Studio could not save the values just now. Nothing was saved. Try again in a minute.",
  unreadable: "The saved values can no longer be read, because the encryption key changed. Enter them again.",
  saved: (name: string) => `${name} setup saved.`,
  cleared: (name: string) => `${name} setup removed.`,
} as const;

const MAX_LENGTH = 1024;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Names the Owner sees for a group: Meta covers two networks. */
export function groupLabel(network: NetworkId): string {
  const shared = guideFor(network).sharedWith;
  return shared.map((id) => NETWORK_NAMES[id]).join(" and ");
}

/** Reads each stored group, for `networkSettings`. A group that cannot be opened counts as absent. */
export async function loadStored(store: CredentialStore): Promise<StoredSettings> {
  const groups: SetupGroup[] = ["x", "linkedin", "meta", "threads", "google"];
  const out: StoredSettings = {};
  await Promise.all(
    groups.map(async (group) => {
      try {
        const values = await store.get(group);
        if (values?.clientId && values.clientSecret) out[group] = values;
      } catch {
        // A store that fails to answer leaves the group not set up; the setup page says so.
      }
    }),
  );
  return out;
}

/** The network settings in force: environment first, then what an Owner saved. */
export async function resolveNetworkSettings(
  cfg: Cfg,
  store: CredentialStore,
): Promise<ReturnType<typeof networkSettings>> {
  return networkSettings(cfg, await loadStored(store));
}

export async function getSetupStatus(
  deps: Pick<SetupDeps, "cfg" | "store">,
  network: NetworkId,
): Promise<SetupStatus> {
  const group = setupGroupOf(network);
  const guide = guideFor(network);
  const nothing: StoredStatus = {
    set: false,
    clientId: null,
    access: null,
    updatedAt: null,
    unreadable: false,
  };
  let status = nothing;
  if (group) {
    try {
      status = await deps.store.status(group);
    } catch {
      status = nothing;
    }
  }
  const settings = networkSettings(deps.cfg, group && status.set ? await loadStored(deps.store) : {})[
    network
  ];
  const source = group ? settings.source : "none";
  return {
    network,
    group,
    sharedWith: guide.sharedWith,
    source,
    ready: group ? settings.missing.length === 0 : settings.missing.length === 0,
    clientId: source === "stored" || (source === "none" && status.set) ? status.clientId : null,
    access: network === "linkedin" ? settings.linkedinAccess : null,
    secretSaved: status.set,
    updatedAt: status.updatedAt ? status.updatedAt.toISOString() : null,
    unreadable: status.unreadable,
    lockedByServer: source === "environment",
  };
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function saveSetup(
  deps: SetupDeps,
  actor: SetupActor,
  network: NetworkId,
  input: { clientId?: unknown; clientSecret?: unknown; access?: unknown },
): Promise<{ ok: true; status: SetupStatus; message: string } | SetupFailure> {
  const guide = guideFor(network);
  const group = setupGroupOf(network);
  const name = groupLabel(network);
  if (!group)
    return {
      ok: false,
      status: 409,
      code: "no_setup_needed",
      message: SETUP_MESSAGES.noneNeeded(NETWORK_NAMES[network]),
    };
  const before = await getSetupStatus(deps, network);
  if (before.lockedByServer)
    return { ok: false, status: 409, code: "set_by_server", message: SETUP_MESSAGES.setByServer };

  const values: StoredValues = { clientId: clean(input.clientId), clientSecret: clean(input.clientSecret) };
  for (const field of guide.fields) {
    const value = values[field.key];
    if (!value)
      return {
        ok: false,
        status: 422,
        code: "missing_field",
        field: field.key,
        message: SETUP_MESSAGES.missing(field, name),
      };
    if (value.length > MAX_LENGTH || CONTROL.test(value))
      return {
        ok: false,
        status: 422,
        code: "too_long",
        field: field.key,
        message: SETUP_MESSAGES.tooLong(field),
      };
  }
  if (group === "linkedin") {
    const access = LINKEDIN_ACCESS.find((a) => a === (clean(input.access) || "profile"));
    if (!access)
      return {
        ok: false,
        status: 422,
        code: "unknown_access",
        field: "access",
        message: SETUP_MESSAGES.unknownAccess,
      };
    values.access = access;
  }
  try {
    await deps.store.set(group, values, actor);
  } catch {
    return { ok: false, status: 500, code: "store_unavailable", message: SETUP_MESSAGES.storeDown };
  }
  await deps.audit({
    action: "network.setup_changed",
    memberId: actor.memberId,
    actorEmail: actor.email ?? null,
    actorName: actor.name ?? null,
    ip: actor.ip ?? null,
    targetType: "network_setup",
    targetId: group,
    targetLabel: name,
    details: { group, replaced: before.secretSaved, ...(values.access ? { access: values.access } : {}) },
  });
  return { ok: true, status: await getSetupStatus(deps, network), message: SETUP_MESSAGES.saved(name) };
}

export async function clearSetup(
  deps: SetupDeps,
  actor: SetupActor,
  network: NetworkId,
): Promise<{ ok: true; status: SetupStatus; message: string } | SetupFailure> {
  const group = setupGroupOf(network);
  const name = groupLabel(network);
  if (!group)
    return {
      ok: false,
      status: 409,
      code: "no_setup_needed",
      message: SETUP_MESSAGES.noneNeeded(NETWORK_NAMES[network]),
    };
  const before = await getSetupStatus(deps, network);
  if (before.lockedByServer)
    return { ok: false, status: 409, code: "set_by_server", message: SETUP_MESSAGES.setByServer };
  try {
    await deps.store.delete(group, actor);
  } catch {
    return { ok: false, status: 500, code: "store_unavailable", message: SETUP_MESSAGES.storeDown };
  }
  await deps.audit({
    action: "network.setup_cleared",
    memberId: actor.memberId,
    actorEmail: actor.email ?? null,
    actorName: actor.name ?? null,
    ip: actor.ip ?? null,
    targetType: "network_setup",
    targetId: group,
    targetLabel: name,
    details: { group },
  });
  return { ok: true, status: await getSetupStatus(deps, network), message: SETUP_MESSAGES.cleared(name) };
}
