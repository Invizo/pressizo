/**
 * The groups of setup values an Owner can enter in the Studio, and the environment variable each
 * field also has. A group is "complete" when every required field has a value.
 */
export const CREDENTIAL_GROUPS = ["github_app", "x", "linkedin", "meta", "threads", "google"] as const;
export type CredentialGroup = (typeof CREDENTIAL_GROUPS)[number];

export type FieldDef = {
  /** Key in the stored values and in what the store returns. */
  field: string;
  /** Environment variable that overrides it. */
  env: string;
  /** Plain label for forms and messages. */
  label: string;
  required: boolean;
  /** The field is a secret: never shown, shown only as "Saved". */
  secret: boolean;
};

export type GroupDef = {
  group: CredentialGroup;
  /** Words for the activity log ("LinkedIn setup changed"). */
  label: string;
  fields: readonly FieldDef[];
};

const idAndSecret = (
  idEnv: string,
  secretEnv: string,
  idLabel = "Client ID",
  secretLabel = "Client secret",
) =>
  [
    { field: "clientId", env: idEnv, label: idLabel, required: true, secret: false },
    { field: "clientSecret", env: secretEnv, label: secretLabel, required: true, secret: true },
  ] as const;

export const GROUP_DEFS: Record<CredentialGroup, GroupDef> = {
  github_app: {
    group: "github_app",
    label: "GitHub App",
    fields: [
      { field: "appId", env: "GITHUB_APP_ID", label: "App ID", required: true, secret: false },
      {
        field: "appSlug",
        env: "GITHUB_APP_SLUG",
        label: "App name in the address",
        required: true,
        secret: false,
      },
      {
        field: "privateKey",
        env: "GITHUB_APP_PRIVATE_KEY",
        label: "Private key",
        required: true,
        secret: true,
      },
      {
        field: "webhookSecret",
        env: "GITHUB_WEBHOOK_SECRET",
        label: "Webhook secret",
        required: true,
        secret: true,
      },
      // For the GitHub sign-in that proves a member has access to an installation. Without them nothing new can be installed.
      { field: "clientId", env: "GITHUB_APP_CLIENT_ID", label: "Client ID", required: false, secret: false },
      {
        field: "clientSecret",
        env: "GITHUB_APP_CLIENT_SECRET",
        label: "Client secret",
        required: false,
        secret: true,
      },
      // "true" or "false": whether the App was created with an active webhook (set by the creation flow only).
      { field: "webhookActive", env: "", label: "Webhook active", required: false, secret: false },
    ],
  },
  x: { group: "x", label: "X", fields: idAndSecret("X_CLIENT_ID", "X_CLIENT_SECRET") },
  linkedin: {
    group: "linkedin",
    label: "LinkedIn",
    fields: [
      ...idAndSecret("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"),
      {
        field: "access",
        env: "LINKEDIN_ACCESS",
        label: "What the app can do",
        required: false,
        secret: false,
      },
    ],
  },
  meta: {
    group: "meta",
    label: "Facebook and Instagram (Meta)",
    fields: idAndSecret("META_APP_ID", "META_APP_SECRET", "App ID", "App secret"),
  },
  threads: {
    group: "threads",
    label: "Threads",
    fields: idAndSecret("THREADS_APP_ID", "THREADS_APP_SECRET", "App ID", "App secret"),
  },
  google: {
    group: "google",
    label: "YouTube (Google)",
    fields: idAndSecret("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
  },
};

export function isCredentialGroup(value: string): value is CredentialGroup {
  return (CREDENTIAL_GROUPS as readonly string[]).includes(value);
}

/** The network id (as used on Accounts) to its credential group. Bluesky has none. */
export const NETWORK_GROUP: Record<string, CredentialGroup | undefined> = {
  x: "x",
  linkedin: "linkedin",
  facebook: "meta",
  instagram: "meta",
  threads: "threads",
  youtube: "google",
  bluesky: undefined,
};
