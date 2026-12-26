import { randomBytes } from "node:crypto";
import { isPublicHttps } from "@studio/core/net/public-address";

/** The GitHub App manifest the Studio sends to GitHub (https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest). */

export type AppManifest = {
  name: string;
  url: string;
  /** Left out when GitHub cannot reach the Studio: it refuses a local webhook address even when `active` is false. */
  hook_attributes?: { url: string; active: true };
  redirect_url: string;
  callback_urls: string[];
  setup_url: string;
  /** Also return after the App's repositories were changed, so choosing an account that already has it comes back too. */
  setup_on_update: true;
  /** Installable on any account. An installation is used only after an Owner approved it (installations.ts). */
  public: true;
  default_permissions: { contents: "write" };
  /** Sent only together with `hook_attributes`. */
  default_events?: ["push"];
};

export type ManifestPlan = {
  /** Where the browser POSTs the form field `manifest`. The caller appends `?state=`. */
  action: string;
  manifest: AppManifest;
  webhookActive: boolean;
};

const trim = (url: string): string => url.replace(/\/+$/, "");

/** App names are unique across GitHub (34 characters at most), so a plain "Pressizo" works for one Studio only. */
const appName = (): string => `Pressizo ${randomBytes(2).toString("hex")}`;

const ORG_LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/** The organization's name from what a person types or pastes (a name, a github.com address, `owner/repository`), or null. */
export function orgLogin(typed: string): string | null {
  const [login = ""] = typed
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/^(?:orgs|organizations)\//, "")
    .replace(/^@/, "")
    .split(/[/?#]/);
  return ORG_LOGIN.test(login) ? login : null;
}

/** WEBHOOK_BASE_URL when it is set and public, else APP_URL when that is public, else null: GitHub cannot call this Studio. */
export function webhookBase(opts: { appUrl: string; webhookBaseUrl?: string | null }): string | null {
  const found = [opts.webhookBaseUrl, opts.appUrl].find((url) => url && isPublicHttps(url));
  return found ? trim(found) : null;
}

export function buildManifest(opts: {
  appUrl: string;
  webhookBaseUrl?: string | null;
  webUrl: string;
  /** The organization that will own the App. Left out: the account signed in on GitHub owns it. */
  org?: string | null;
}): ManifestPlan {
  if (opts.org != null && !ORG_LOGIN.test(opts.org)) throw new Error("Not a GitHub organization name");
  const appUrl = trim(opts.appUrl);
  const webUrl = trim(opts.webUrl);
  const hookBase = webhookBase(opts);
  const install = `${appUrl}/api/github/callback`;
  return {
    // Only who owns the App. It is public either way, so any personal account or organization can install it.
    action: opts.org
      ? `${webUrl}/organizations/${opts.org}/settings/apps/new`
      : `${webUrl}/settings/apps/new`,
    webhookActive: hookBase !== null,
    manifest: {
      name: appName(),
      url: appUrl,
      redirect_url: `${appUrl}/api/github/app/callback`,
      callback_urls: [install],
      setup_url: install,
      setup_on_update: true,
      public: true,
      default_permissions: { contents: "write" },
      ...(hookBase
        ? {
            hook_attributes: { url: `${hookBase}/api/github/webhook`, active: true as const },
            default_events: ["push"] as ["push"],
          }
        : {}),
    },
  };
}
