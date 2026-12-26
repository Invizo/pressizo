import { and, asc, eq } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { githubInstallations, repoConnection } from "@studio/core/db/schema";
import { fetchInstallation, type InstallationInfo, type RepoInfo } from "./api";
import { fail, githubApi, now, type Failure, type GithubActor, type GithubDeps } from "./deps";
import { GITHUB_MESSAGES as M } from "./messages";

export type Installation = typeof githubInstallations.$inferSelect;

export const isInstallationId = (value: string): boolean => /^\d{1,15}$/.test(value);

/** Every installation the Studio knows, waiting ones included, by account name. */
export async function listInstallations(db: GithubDeps["db"]): Promise<Installation[]> {
  return db.select().from(githubInstallations).orderBy(asc(githubInstallations.accountLogin));
}

export async function getInstallation(
  db: GithubDeps["db"],
  installationId: string,
): Promise<Installation | null> {
  const [row] = await db
    .select()
    .from(githubInstallations)
    .where(eq(githubInstallations.installationId, installationId));
  return row ?? null;
}

/** Why the Studio must not use this installation, or null when it may. */
export async function installationProblem(
  db: GithubDeps["db"],
  installationId: string,
): Promise<Failure | null> {
  if (!isInstallationId(installationId)) return fail(400, "bad_installation", M.badInstallation);
  const row = await getInstallation(db, installationId);
  if (row?.status !== "approved") return fail(403, "installation_not_approved", M.notApproved);
  if (row.suspendedAt) return fail(409, "installation_suspended", M.suspended(row.accountLogin));
  return null;
}

async function log(
  deps: GithubDeps,
  action: string,
  installation: { installationId: string; accountLogin: string },
  actor: GithubActor | null = null,
): Promise<void> {
  await record(deps.db, {
    action: `github.installation_${action}`,
    memberId: actor?.memberId ?? null,
    actorEmail: actor?.email ?? null,
    actorName: actor?.name ?? null,
    ip: actor?.ip ?? null,
    targetType: "github_installation",
    targetId: installation.installationId,
    targetLabel: installation.accountLogin,
  });
}

const facts = (deps: GithubDeps, info: InstallationInfo) => ({
  accountLogin: info.account,
  accountType: info.accountType,
  suspendedAt: info.suspendedAt,
  updatedAt: now(deps),
});

/**
 * Stores installations that GitHub confirmed for the acting member (user-check.ts). They wait for an Owner, unless
 * `approve` says that an Owner has just chosen them on GitHub. Known ones get their name and state refreshed. Returns
 * the names of the accounts that are new, and of those approved by this call.
 */
export async function addInstallations(
  deps: GithubDeps,
  actor: GithubActor,
  confirmed: InstallationInfo[],
  options: { approve: boolean },
): Promise<{ added: string[]; approved: string[] }> {
  const added: string[] = [];
  const approved: string[] = [];
  for (const info of confirmed) {
    const [created] = await deps.db
      .insert(githubInstallations)
      .values({ installationId: info.id, addedBy: actor.memberId, ...facts(deps, info) })
      .onConflictDoNothing()
      .returning();
    if (created) {
      added.push(created.accountLogin);
      await log(deps, "added", created, actor);
    } else {
      await deps.db
        .update(githubInstallations)
        .set(facts(deps, info))
        .where(eq(githubInstallations.installationId, info.id));
    }
    // GitHub answered for this account a moment ago, so it is not asked again as approveInstallation() does.
    if (options.approve && !info.suspendedAt) {
      const row = await markApproved(deps, actor, info.id, info.account);
      if (row) approved.push(row.accountLogin);
    }
  }
  return { added, approved };
}

/** Null when it is approved already, gone, or no longer called what the Owner saw. */
async function markApproved(
  deps: GithubDeps,
  actor: GithubActor,
  installationId: string,
  accountLogin: string,
): Promise<Installation | null> {
  const t = now(deps);
  const [approved] = await deps.db
    .update(githubInstallations)
    .set({ status: "approved", approvedBy: actor.memberId, approvedAt: t, updatedAt: t })
    .where(
      and(
        eq(githubInstallations.installationId, installationId),
        eq(githubInstallations.accountLogin, accountLogin),
        eq(githubInstallations.status, "pending"),
      ),
    )
    .returning();
  if (!approved) return null;
  await log(deps, "approved", approved, actor);
  return approved;
}

/** An Owner allows the Studio to use an installation. GitHub is asked again, so the name they saw is still the account's name. */
export async function approveInstallation(
  deps: GithubDeps,
  actor: GithubActor,
  installationId: string,
): Promise<{ ok: true; installation: Installation } | Failure> {
  const known = isInstallationId(installationId) ? await getInstallation(deps.db, installationId) : null;
  if (!known) return fail(404, "installation_unknown", M.installationUnknown);
  if (known.status === "approved") return { ok: true, installation: known };
  const { state, installation } = await syncInstallation(deps, known);
  if (state === "gone") return fail(404, "installation_unknown", M.installationUnknown);
  if (state === "unreachable") return fail(502, "github_failed", M.githubFailed);
  if (installation.accountLogin !== known.accountLogin)
    return fail(409, "account_changed", M.accountChanged(installation.accountLogin));
  if (state === "suspended")
    return fail(409, "installation_suspended", M.suspended(installation.accountLogin));
  const approved = await markApproved(deps, actor, installationId, known.accountLogin);
  if (!approved) return fail(404, "installation_unknown", M.installationUnknown);
  return { ok: true, installation: approved };
}

/** Declines a waiting installation, or stops using an approved one. The App stays installed on GitHub. */
export async function removeInstallation(
  deps: GithubDeps,
  actor: GithubActor,
  installationId: string,
): Promise<{ ok: true } | Failure> {
  const [connection] = await deps.db.select().from(repoConnection).where(eq(repoConnection.id, 1));
  if (connection?.installationId === installationId && connection.status !== "disconnected")
    return fail(409, "installation_in_use", M.installationInUse(`${connection.owner}/${connection.repo}`));
  const [removed] = await deps.db
    .delete(githubInstallations)
    .where(eq(githubInstallations.installationId, installationId))
    .returning();
  if (!removed) return fail(404, "installation_unknown", M.installationUnknown);
  await log(deps, removed.status === "approved" ? "removed" : "declined", removed, actor);
  return { ok: true };
}

/** The App was uninstalled there: the approval goes too, so a later install starts from the beginning. */
export async function forgetInstallation(deps: GithubDeps, installation: Installation): Promise<void> {
  const gone = await deps.db
    .delete(githubInstallations)
    .where(eq(githubInstallations.installationId, installation.installationId))
    .returning();
  if (gone.length > 0) await log(deps, "uninstalled", installation);
}

/** Suspended (a time) or not (null). Logged once per change. */
export async function setSuspended(
  deps: GithubDeps,
  installation: Installation,
  suspendedAt: Date | null,
): Promise<void> {
  await deps.db
    .update(githubInstallations)
    .set({ suspendedAt, updatedAt: now(deps) })
    .where(eq(githubInstallations.installationId, installation.installationId));
  if (Boolean(installation.suspendedAt) !== Boolean(suspendedAt))
    await log(deps, suspendedAt ? "suspended" : "unsuspended", installation);
}

export type InstallationState = "active" | "suspended" | "gone" | "unreachable";

/** Asks GitHub what became of an installation and stores the answer. This is how a Studio without webhooks finds out. */
export async function syncInstallation(
  deps: GithubDeps,
  known: Installation,
): Promise<{ state: InstallationState; installation: Installation }> {
  let info: InstallationInfo | null;
  try {
    info = await fetchInstallation(deps.config, known.installationId);
  } catch {
    return { state: "unreachable", installation: known };
  }
  if (!info) {
    await forgetInstallation(deps, known);
    return { state: "gone", installation: known };
  }
  await setSuspended(deps, known, info.suspendedAt);
  const current = facts(deps, info);
  await deps.db
    .update(githubInstallations)
    .set(current)
    .where(eq(githubInstallations.installationId, known.installationId));
  return { state: info.suspendedAt ? "suspended" : "active", installation: { ...known, ...current } };
}

/** Every repository of one approved account, the last changed first. GitHub is asked for the account's state as well. */
export async function listAccountRepositories(
  deps: GithubDeps,
  installationId: string,
): Promise<{ ok: true; account: string; repositories: RepoInfo[] } | Failure> {
  const problem = await installationProblem(deps.db, installationId);
  if (problem) return problem;
  const { state, installation } = await syncInstallation(
    deps,
    (await getInstallation(deps.db, installationId))!,
  );
  if (state === "gone") return fail(404, "installation_unknown", M.installationUnknown);
  if (state === "suspended")
    return fail(409, "installation_suspended", M.suspended(installation.accountLogin));
  try {
    const repositories = await githubApi(deps, installationId).listRepositories();
    const changed = (r: RepoInfo) => r.pushedAt?.getTime() ?? 0;
    repositories.sort((a, b) => changed(b) - changed(a) || a.fullName.localeCompare(b.fullName));
    return { ok: true, account: installation.accountLogin, repositories };
  } catch {
    return fail(502, "github_failed", M.githubFailed);
  }
}
