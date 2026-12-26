import { fetchInstallation, fetchUserInstallations, type InstallationInfo } from "./api";
import { now, type GithubActor, type GithubDeps } from "./deps";
import { pkce, readCheckState, signCheckState, signInstallState } from "./install-state";
import { addInstallations } from "./installations";

/**
 * GitHub sends the browser to the Setup URL with an `installation_id` that anyone can type. GitHub's own advice is to
 * sign the person in with the App and check that the installation is theirs:
 * https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url
 */

const TIMEOUT_MS = 15_000;

const redirectUri = (deps: GithubDeps) => `${deps.appUrl.replace(/\/$/, "")}/api/github/callback`;

export const canCheckUsers = (deps: Pick<GithubDeps, "config">): boolean =>
  Boolean(deps.config.clientId && deps.config.clientSecret);

/** GitHub's own page for choosing the account and the repositories. It returns to the Setup URL with this state. */
export function installPageUrl(deps: GithubDeps, secret: string, memberId: string): string {
  const { webUrl, appSlug } = deps.config;
  const url = new URL(`${webUrl}/apps/${encodeURIComponent(appSlug)}/installations/new`);
  url.searchParams.set("state", signInstallState(secret, memberId, now(deps)));
  return url.toString();
}

/**
 * The GitHub address that signs the member in. `installationId` is the number from the Setup URL, or null to look for
 * every installation they can access. Null when the App's client id or secret is missing.
 */
export function startUserCheck(
  deps: GithubDeps,
  secret: string,
  memberId: string,
  installationId: string | null,
): string | null {
  const { clientId, webUrl } = deps.config;
  if (!clientId || !canCheckUsers(deps)) return null;
  const state = signCheckState(secret, memberId, installationId, now(deps));
  const url = new URL(`${webUrl}/login/oauth/authorize`);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri(deps));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", pkce(secret, state).challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export type CheckProblem = "state" | "denied" | "client" | "unavailable" | "no_access" | "none";
/** "none": the member looked for any installation they can access, and there is none the Studio does not know. */
export type CheckResult =
  | {
      ok: true;
      /** Accounts new to the Studio. */ added: string[];
      /** Accounts approved by this return. */ approved: string[];
    }
  | { ok: false; problem: CheckProblem };

/**
 * The return from that sign-in. Stores the installation only when GitHub says that this person can access it (their
 * token) and that it belongs to this App (the App's own key). The token is used once and given back.
 *
 * `mayApprove` is true for a member who may approve installations. The one they have just chosen on GitHub is then
 * approved. Installations that were looked for without a number still wait: nobody chose each of them.
 */
export async function completeUserCheck(
  deps: GithubDeps,
  secret: string,
  actor: GithubActor,
  memberId: string,
  answer: { code: string | null; state: string | null; error: string | null },
  options: { mayApprove: boolean },
): Promise<CheckResult> {
  const problem = (p: CheckProblem): CheckResult => ({ ok: false, problem: p });
  const asked = readCheckState(secret, memberId, answer.state, now(deps));
  if (!asked) return problem("state");
  if (answer.error) return problem("denied");
  if (!canCheckUsers(deps)) return problem("client");
  if (!answer.code) return problem("state");

  const exchanged = await exchangeCode(deps, answer.code, pkce(secret, answer.state!).verifier);
  if (!exchanged.ok) return problem(exchanged.problem);
  const found: InstallationInfo[] = [];
  try {
    const accessible = await fetchUserInstallations(deps.config, exchanged.token);
    const wanted = asked.installationId
      ? accessible.filter((i) => i.id === asked.installationId)
      : accessible;
    for (const { id } of wanted) {
      const confirmed = await fetchInstallation(deps.config, id);
      if (confirmed?.account) found.push(confirmed);
    }
  } catch {
    return problem("unavailable");
  } finally {
    await giveBack(deps, exchanged.token);
  }
  if (found.length === 0) return problem(asked.installationId ? "no_access" : "none");
  const chosen = asked.installationId !== null;
  const { added, approved } = await addInstallations(deps, actor, found, {
    approve: chosen && options.mayApprove,
  });
  return added.length === 0 && !chosen ? problem("none") : { ok: true, added, approved };
}

async function exchangeCode(
  deps: GithubDeps,
  code: string,
  verifier: string,
): Promise<{ ok: true; token: string } | { ok: false; problem: CheckProblem }> {
  try {
    const res = await fetch(deps.config.tokenUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "user-agent": "pressizo",
      },
      body: JSON.stringify({
        client_id: deps.config.clientId,
        client_secret: deps.config.clientSecret,
        code,
        redirect_uri: redirectUri(deps),
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // GitHub answers a refused code with status 200 and an `error` field.
    const answer = (await res.json()) as { access_token?: unknown; error?: unknown };
    if (typeof answer.access_token === "string" && answer.access_token)
      return { ok: true, token: answer.access_token };
    if (answer.error === "incorrect_client_credentials") return { ok: false, problem: "client" };
    return { ok: false, problem: answer.error ? "state" : "unavailable" };
  } catch {
    return { ok: false, problem: "unavailable" };
  }
}

/** Ends the token now instead of in eight hours. A failure changes nothing: the Studio has already dropped it. */
async function giveBack(deps: GithubDeps, token: string): Promise<void> {
  const { apiUrl, clientId, clientSecret } = deps.config;
  try {
    await fetch(`${apiUrl}/applications/${encodeURIComponent(clientId!)}/token`, {
      method: "DELETE",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "content-type": "application/json",
        "user-agent": "pressizo",
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // It expires by itself.
  }
}
