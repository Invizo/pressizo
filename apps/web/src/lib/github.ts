import { clientIp, jsonResponse } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { githubConfigFrom, resolveGithubConfig } from "@studio/github/config";
import type { GithubActor, GithubDeps, PostGithub } from "@studio/github/deps";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import type { AppSetupDeps } from "@studio/github/app-setup";
import { authDeps } from "./auth";
import { githubCredentialStore } from "@studio/github/core-credential-store";
import { credentialStore } from "./credentials";
import type { InstallOutcome } from "./integrations-text";

/**
 * The GitHub code's view of this process, or null when the GitHub App is not set up. The App's values come from
 * the environment when complete, else from the encrypted store (see resolveGithubConfig).
 */
export async function githubDeps(): Promise<GithubDeps | null> {
  const cfg = config();
  const { config: github } = await resolveGithubConfig(cfg, githubCredentialStore(credentialStore()));
  if (!github) return null;
  const auth = authDeps();
  return { db: db(), config: github, mailer: auth.mailer, appUrl: cfg.APP_URL };
}

/** The same for posts that are kept in the Studio: no App, and so no way to GitHub. */
export function studioOnlyDeps(): PostGithub {
  const auth = authDeps();
  return { db: db(), config: null, mailer: auth.mailer, appUrl: config().APP_URL };
}

export const notConfiguredResponse = (): Response =>
  jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });

/** Back to the Integrations page, which turns `outcome` into words (INSTALL_OUTCOMES in lib/integrations-text.ts). */
export function integrationsRedirect(outcome: InstallOutcome | null): Response {
  const target = new URL("/integrations", authDeps().appUrl);
  if (outcome) target.searchParams.set("github", outcome);
  return Response.redirect(target.toString(), 303);
}

/** The acting member, always as themselves (never a previewed role). */
export function githubActor(session: ResolvedSession, request: Request): GithubActor {
  return {
    memberId: session.member.id,
    email: session.member.email,
    name: session.member.name,
    ip: clientIp(request.headers, authDeps().trustProxy),
  };
}

/** What creating, checking and removing the stored GitHub App needs. Works before the App exists. */
export function githubSetupDeps(): AppSetupDeps {
  const cfg = config();
  return {
    db: db(),
    store: githubCredentialStore(credentialStore()),
    apiUrl: cfg.GITHUB_API_URL.replace(/\/$/, ""),
    webUrl: cfg.GITHUB_WEB_URL.replace(/\/$/, ""),
    appUrl: cfg.APP_URL,
    webhookBaseUrl: cfg.WEBHOOK_BASE_URL ?? null,
    secret: authDeps().secret,
    environmentComplete: githubConfigFrom(cfg) !== null,
  };
}
