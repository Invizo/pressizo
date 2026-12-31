import { AI_PROVIDERS, type AiProviderId } from "@studio/core/ai/catalogue";
import { nextRun } from "@studio/core/backup/schedule";
import { formatInZone } from "@studio/core/blog/time";
import { SCOPE_TEXT, type ToolScope } from "@studio/core/tools/scopes";
import { missing, nameIn, NOTHING, short, type Data, type FindTarget, type Reader } from "./about-target";

/** Cards about the Studio itself: its people, roles, settings, connections and backups, and the member's own settings. */

const person = (p: Data) => (p.name ? `${p.name as string} (${p.email as string})` : (p.email as string));
const texts = (value: unknown) => (value as string[] | undefined) ?? [];

/** An entry of a list that a read without an input gives. */
const inList =
  (
    read: string,
    key: string,
    what: string,
    link: string,
    name: (row: Data, r: Reader) => string,
    before: (row: Data) => Data = (row) => row,
    id = "id",
  ): FindTarget =>
  async (r, input) => {
    const row = (await r.rows(read, key)).find((entry) => entry.id === input[id]);
    return row ? { item: name(row, r), link, before: before(row), revision: null } : missing(what);
  };
/** Settings there are only once: the card shows them without naming an item. */
const settings =
  (read: string, link: string, before: (data: Data, input: Data) => Data = (data) => data): FindTarget =>
  async (r, input) => ({ ...NOTHING, link, before: before(await r.whole(read), input) });

const role: FindTarget = async (r, input) => {
  const { roles = [], permissions = [] } = (await r.whole("list_roles")) as Record<string, Data[]>;
  const found = roles.find((row) => row.id === input.id);
  if (!found) return missing("That role");
  const target = { item: found.name as string, link: "/team/roles", before: found, revision: null };
  if (!Array.isArray(input.permissions)) return target;
  const [now, then] = [texts(found.permissions), texts(input.permissions)];
  const names = (keys: string[]) =>
    keys.map((k) => nameIn(permissions, "key", k, (p) => p.label as string)).join(", ");
  const [more, less] = [then.filter((k) => !now.includes(k)), now.filter((k) => !then.includes(k))];
  // Two lists of thirty names hide the one that matters.
  return {
    ...target,
    said: ["permissions"],
    also: [
      ...(more.length > 0 ? [{ label: "May also", before: null, after: names(more) }] : []),
      ...(less.length > 0 ? [{ label: "May no longer", before: null, after: names(less) }] : []),
    ],
  };
};

const websiteKey: FindTarget = async (r, input) => {
  const { keys = [] } = ((await r.whole("get_workspace")).websites as { keys?: Data[] } | undefined) ?? {};
  const key = keys.find((k) => k.id === input.id);
  return key
    ? {
        item: `${key.name as string} (ends with ${key.lastFour as string})`,
        link: "/developers/api",
        before: {},
        revision: null,
      }
    : missing("That key");
};

const connection = (key: string, what: string, page = "/developers/mcp") =>
  inList(
    "list_connections",
    key,
    what,
    page,
    (row) => `${row.name as string} (${row.member as string})`,
    (row) => ({ name: row.name, scopes: row.scopes, apps: row.apps, paused: row.state === "paused" }),
  );

const repository: FindTarget = async (r) => {
  const now = (await r.whole("get_github")).repository as Data | null | undefined;
  return {
    ...NOTHING,
    item: (now?.name as string | undefined) ?? null,
    link: "/integrations",
    before: { branch: now?.branch, repository: now?.name },
  };
};

/** The item of each address, the longer address first. */
export const STUDIO_TARGETS: readonly [string, FindTarget][] = [
  ["/team/members/{id}", inList("list_team", "members", "That member", "/team", person)],
  [
    "/team/invitations/{id}",
    inList("list_team", "invitations", "That invitation", "/team", (i) => i.email as string),
  ],
  [
    "/team/registrations/{id}",
    inList("list_team", "waiting", "That registration", "/team", person, () => ({})),
  ],
  ["/roles/{id}", role],
  ["/workspace/website-keys/{id}", websiteKey],
  ["/workspace/tools", settings("get_workspace", "/developers/mcp", (w) => (w.tools as Data) ?? {})],
  ["/workspace/websites", settings("get_workspace", "/developers/api", (w) => (w.websites as Data) ?? {})],
  [
    "/workspace/picture-model",
    settings("get_workspace", "/settings", (w, { service }) => ({
      model: (w.pictureModels as Data | undefined)?.[service as string],
    })),
  ],
  ["/workspace", settings("get_workspace", "/settings", ({ name, timeZone }) => ({ name, timeZone }))],
  ["/connections/{id}", connection("connections", "That connection")],
  ["/connected-apps/{id}", connection("connectedApps", "That app")],
  ["/access-tokens/{id}", connection("accessTokens", "That token", "/developers/api/scripts")],
  ["/backups/settings", settings("get_backups", "/settings/backup")],
  [
    "/backups/{id}",
    inList("get_backups", "backups", "That backup", "/settings/backup", (b, { studio }) =>
      formatInZone(new Date(b.startedAt as string), studio.timeZone, "EEEE d MMMM yyyy, HH:mm"),
    ),
  ],
  [
    "/backup-storages/{id}",
    inList("get_backups", "storages", "That storage", "/settings/backup", (s) => s.name as string),
  ],
  [
    "/github/accounts/{account}",
    inList(
      "get_github",
      "accounts",
      "That GitHub account",
      "/integrations",
      (a) => a.name as string,
      () => ({}),
      "account",
    ),
  ],
  ["/github/repository", repository],
  ["/github/storage", settings("get_github", "/integrations", ({ storage }) => ({ storage }))],
  [
    "/autopilot",
    async (r, input) => {
      const rule = (await r.rows("get_autopilot", "items")).find((i) => i.app === input.app);
      const item =
        input.app === null
          ? "Ideas without an app"
          : nameIn(await r.apps(), "slug", input.app, (a) => a.name as string);
      return { item, link: "/plan/autopilot", before: rule ?? {}, revision: null, said: ["app"] };
    },
  ],
  [
    "/my-account/ai",
    settings("get_my_account", "/settings", (me, { service }) => {
      const services = (me.ai as Data[] | undefined) ?? [];
      return {
        service: services.find((s) => s.inUse)?.service,
        model: services.find((s) => s.service === service)?.model,
      };
    }),
  ],
  ["/my-account/calendar", settings("get_my_account", "/calendar", (me) => me.calendar as Data)],
  ["/my-account", settings("get_my_account", "/settings", ({ name, theme, bio }) => ({ name, theme, bio }))],
];

export const STUDIO_LABELS: Record<string, string> = {
  access: "Who may connect tools",
  account: "GitHub account",
  allIdeas: "Every planned idea",
  alsoCopies: "Copies in the storages too",
  apps: "Apps",
  authors: "Names of authors",
  autopilot: "Autopilot",
  bio: "About you",
  branch: "Branch",
  company: "Account of the company",
  days: "Works for",
  direct: "Goes out without approval",
  email: "Email",
  enabled: "Backups by themselves",
  frequency: "When",
  leadDays: "Written before the day",
  local: "Kept on this server",
  localCopy: "The copy on this server",
  members: "Members",
  model: "Model",
  noticeId: "Notice",
  paused: "Paused",
  permissions: "May",
  publishing: "May change what the public sees",
  readOnly: "May only read",
  repository: "Repository",
  roleId: "Role",
  roles: "Roles",
  s3: "Kept in each storage",
  s3Enabled: "Copies outside this server",
  scopes: "May do",
  service: "AI service",
  sessionId: "Device",
  storage: "Posts are kept",
  storageIds: "Storages",
  tableRows: "Rows of tables in the Calendar",
  tasks: "Tasks in the Calendar",
  theme: "Theme",
  timeZone: "Time zone",
  timeoutSeconds: "Stopped after",
  what: "Taken off the list",
};
/** Said as "Yes" and "No". */
export const STUDIO_YES_OR_NO = [
  "allIdeas",
  "alsoCopies",
  "company",
  "direct",
  "paused",
  "publishing",
  "readOnly",
];

const WORDS: Record<string, Record<string, string>> = {
  access: {
    off: "Nobody",
    owners: "Owners",
    chosen: "Chosen roles and members, and Owners",
    everyone: "Everybody in the team",
  },
  localCopy: { keep: "Stays", delete: "Is deleted once every storage has one" },
  storage: { studio: "In the Studio", github: "On GitHub" },
  theme: { light: "Light", dark: "Dark", system: "As your device" },
  what: { failed: "Backups that failed", deleted: "Backups that are nowhere any more" },
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const keep = ({ count: backups, days, gigabytes }: Record<string, number>) =>
  [
    ...(backups ? [count(backups, "backup", "backups")] : []),
    ...(days ? [`for ${count(days, "day", "days")}`] : []),
    ...(gigabytes ? [`up to ${gigabytes} GB`] : []),
  ].join(", ") || "All of them";

/** "0 3 * * *" says nothing to most people, two days with their time do. */
function runs({ studio }: Reader, frequency: string): string {
  try {
    const first = nextRun(frequency, studio.now(), studio.timeZone);
    const on = (at: Date) => formatInZone(at, studio.timeZone, "EEEE d MMMM, HH:mm");
    return `${on(first)}, then ${on(nextRun(frequency, first, studio.timeZone))} (${frequency})`;
  } catch {
    return frequency;
  }
}

/** A value as a person reads it, for the fields that only these operations have. Undefined for any other. */
export async function spokenStudio(r: Reader, field: string, value: unknown): Promise<string | undefined> {
  if (field === "apps") {
    if (value === null) return "Every app";
    const apps = await r.apps();
    return texts(value)
      .map((slug) => nameIn(apps, "slug", slug, (a) => a.name as string))
      .join(", ");
  }
  if (field === "days") return value === null ? "No end date" : count(value as number, "day", "days");
  if (field === "autopilot" && value === null) return "As for its app";
  if (value === null || value === undefined || value === "") return undefined;
  if (field in WORDS) return WORDS[field]![value as string] ?? String(value);
  switch (field) {
    case "roleId":
      return nameIn(await r.rows("list_team", "roles"), "id", value, (row) => row.name as string);
    case "roles":
    case "members":
      return names(
        await r.rows("list_team", field),
        value,
        field === "roles" ? (x) => x.name as string : person,
      );
    case "storageIds":
      return names(await r.rows("get_backups", "storages"), value, (s) => s.name as string);
    case "account":
      return nameIn(await r.rows("get_github", "accounts"), "id", value, (a) => a.name as string);
    case "sessionId":
      return nameIn(await r.rows("get_my_account", "signedIn"), "id", value, (s) => s.device as string);
    case "noticeId":
      return nameIn(await r.rows("list_my_notices", "items"), "id", value, (n) => short(n.text as string));
    case "permissions":
      return texts(value)
        .map(await labelsOfPermissions(r))
        .join(", ");
    case "scopes":
      return texts(value)
        .map((scope) => SCOPE_TEXT[scope as ToolScope]?.label ?? scope)
        .join(", ");
    case "service":
      return AI_PROVIDERS[value as AiProviderId]?.name ?? String(value);
    case "frequency":
      return runs(r, value as string);
    case "leadDays":
      return `${count(value as number, "day", "days")} before`;
    case "timeoutSeconds":
      return count(Math.round((value as number) / 60), "minute", "minutes");
    case "local":
    case "s3":
      return keep(value as Record<string, number>);
    default:
      return undefined;
  }
}

const names = (rows: Data[], ids: unknown, name: (row: Data) => string) =>
  texts(ids)
    .map((id) => nameIn(rows, "id", id, name))
    .join(", ");
async function labelsOfPermissions(r: Reader) {
  const all = await r.rows("list_roles", "permissions");
  return (key: string) => nameIn(all, "key", key, (p) => p.label as string);
}
