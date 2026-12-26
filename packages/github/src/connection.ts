import { and, eq } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { members, repoConnection, roles } from "@studio/core/db/schema";
import { keptInStudio } from "@studio/core/site/storage";
import { githubApi, fail, now, type Failure, type GithubActor, type GithubDeps } from "./deps";
import { GithubError, NotApprovedError } from "./api";
import { getInstallation, installationProblem, syncInstallation } from "./installations";
import { GITHUB_MESSAGES as M } from "./messages";

export type RepoConnection = typeof repoConnection.$inferSelect;

export async function getConnection(db: GithubDeps["db"]): Promise<RepoConnection | null> {
  const [row] = await db.select().from(repoConnection).where(eq(repoConnection.id, 1));
  return row ?? null;
}

const who = (a: GithubActor) => ({
  memberId: a.memberId,
  actorEmail: a.email,
  actorName: a.name,
  ip: a.ip ?? null,
});

/** Why saving posts is off, or null when it is allowed. Task 11 and 12 call this before every save. */
export function savingBlockedReason(connection: RepoConnection | null): string | null {
  if (!connection) return M.savingBlocked.none;
  if (connection.status === "disconnected") return M.savingBlocked.disconnected;
  if (connection.status === "error") return M.savingBlocked.error;
  return null;
}

export type ConnectInput = { installationId: string; repository: string; branch: string };

/** "owner/name" in its two parts, or null when it is anything else. */
function splitRepository(repository: string): [owner: string, name: string] | null {
  const [owner, name, ...extra] = repository.split("/");
  return owner && name && extra.length === 0 ? [owner, name] : null;
}

/** Branch names of one repository of an approved installation, for the choices on the Integrations page. */
export async function listBranchNames(
  deps: GithubDeps,
  installationId: string,
  repository: string,
): Promise<{ ok: true; branches: string[] } | Failure> {
  const problem = await installationProblem(deps.db, installationId);
  if (problem) return problem;
  const parts = splitRepository(repository);
  if (!parts) return fail(422, "bad_repository", M.repoNotInInstallation);
  try {
    const branches = await githubApi(deps, installationId).listBranches(...parts);
    return { ok: true, branches: branches.map((b) => b.name) };
  } catch (error) {
    return githubFailure(error);
  }
}

function githubFailure(error: unknown): Failure {
  if (error instanceof NotApprovedError) return fail(403, "installation_not_approved", M.notApproved);
  if (error instanceof GithubError && (error.status === 404 || error.status === 401))
    return fail(404, "installation_unknown", M.installationUnknown);
  return fail(502, "github_failed", M.githubFailed);
}

/**
 * Connects one repository and branch from an approved installation of the App. Only short lived installation
 * tokens are used. One connection at a time: connecting a different repository needs a disconnect first.
 */
export async function connectRepository(
  deps: GithubDeps,
  actor: GithubActor,
  input: ConnectInput,
): Promise<{ ok: true; connection: RepoConnection } | Failure> {
  const problem = await installationProblem(deps.db, input.installationId);
  if (problem) return problem;
  const parts = splitRepository(input.repository);
  if (!parts) return fail(422, "bad_repository", M.repoNotInInstallation);
  const [owner, name] = parts;

  if (await keptInStudio(deps.db)) return fail(409, "kept_in_studio", M.keptInStudio);
  const existing = await getConnection(deps.db);
  if (
    existing &&
    existing.status !== "disconnected" &&
    `${existing.owner}/${existing.repo}` !== input.repository
  )
    return fail(409, "already_connected", M.alreadyConnected(`${existing.owner}/${existing.repo}`));

  let branches: string[];
  try {
    const api = githubApi(deps, input.installationId);
    const repos = await api.listRepositories();
    if (!repos.some((r) => r.fullName === input.repository))
      return fail(422, "repo_not_in_installation", M.repoNotInInstallation);
    branches = (await api.listBranches(owner, name)).map((b) => b.name);
  } catch (error) {
    return githubFailure(error);
  }
  if (!branches.includes(input.branch)) return fail(422, "branch_missing", M.branchMissing(input.branch));

  const t = now(deps);
  const values = {
    installationId: input.installationId,
    owner,
    repo: name,
    branch: input.branch,
    status: "connected" as const,
    lastCheckedAt: t,
    lastError: null,
    lastHeadSha: null,
    updatedAt: t,
  };
  const [row] = await deps.db
    .insert(repoConnection)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: repoConnection.id, set: values })
    .returning();
  await record(deps.db, {
    action: "github.connected",
    ...who(actor),
    targetType: "repository",
    targetLabel: input.repository,
    details: { branch: input.branch },
  });
  return { ok: true, connection: row! };
}

export async function changeBranch(
  deps: GithubDeps,
  actor: GithubActor,
  branch: string,
): Promise<{ ok: true; connection: RepoConnection } | Failure> {
  const connection = await getConnection(deps.db);
  if (!connection) return fail(404, "not_connected", M.notConnected);
  let names: string[];
  try {
    names = (
      await githubApi(deps, connection.installationId).listBranches(connection.owner, connection.repo)
    ).map((b) => b.name);
  } catch (error) {
    return githubFailure(error);
  }
  if (!names.includes(branch)) return fail(422, "branch_missing", M.branchMissing(branch));
  const [row] = await deps.db
    .update(repoConnection)
    .set({
      branch,
      status: "connected",
      lastError: null,
      lastHeadSha: null,
      lastCheckedAt: now(deps),
      updatedAt: now(deps),
    })
    .where(eq(repoConnection.id, 1))
    .returning();
  await record(deps.db, {
    action: "github.branch_changed",
    ...who(actor),
    targetType: "repository",
    targetLabel: `${connection.owner}/${connection.repo}`,
    details: { from: connection.branch, to: branch },
  });
  return { ok: true, connection: row! };
}

/** Forgets the connection in the Studio. Posts and history already imported stay. Uninstalling the App is done on GitHub. */
export async function disconnectRepository(
  deps: GithubDeps,
  actor: GithubActor,
): Promise<{ ok: true } | Failure> {
  const connection = await getConnection(deps.db);
  if (!connection) return fail(404, "not_connected", M.notConnected);
  await deps.db.delete(repoConnection).where(eq(repoConnection.id, 1));
  await record(deps.db, {
    action: "github.disconnected",
    ...who(actor),
    targetType: "repository",
    targetLabel: `${connection.owner}/${connection.repo}`,
  });
  return { ok: true };
}

/** The App was uninstalled, suspended or lost the repository: show "Disconnected", stop saving, email the Owners once. */
export async function markConnectionLost(
  deps: GithubDeps,
  reason: string = M.disconnectedReason,
): Promise<{ changed: boolean }> {
  const connection = await getConnection(deps.db);
  if (!connection) return { changed: false };
  if (connection.status === "disconnected") {
    // Already announced. Only the reason on the page changes, for example suspended first and then uninstalled.
    if (connection.lastError !== reason)
      await deps.db
        .update(repoConnection)
        .set({ lastError: reason, updatedAt: now(deps) })
        .where(eq(repoConnection.id, 1));
    return { changed: false };
  }
  await deps.db
    .update(repoConnection)
    .set({ status: "disconnected", lastError: reason, updatedAt: now(deps) })
    .where(eq(repoConnection.id, 1));
  const repository = `${connection.owner}/${connection.repo}`;
  await record(deps.db, {
    action: "github.connection_lost",
    targetType: "repository",
    targetLabel: repository,
    details: { reason },
  });
  const owners = await deps.db
    .select({ email: members.email })
    .from(members)
    .innerJoin(roles, eq(members.roleId, roles.id))
    .where(and(eq(roles.builtInKey, "owner"), eq(members.status, "active")));
  const url = `${deps.appUrl.replace(/\/$/, "")}/integrations`;
  for (const owner of owners) {
    try {
      await deps.mailer.send({
        to: owner.email,
        subject: M.mailSubject,
        text: M.mailBody(repository, reason, url),
      });
    } catch {
      // The page still says "Disconnected"; one failed email must not hide that from the others.
    }
  }
  return { changed: true };
}

/**
 * Asks GitHub whether the connection still works and stores the answer and the time of the check. A disconnected
 * repository comes back when its approved installation can reach it again (the App was suspended, then unsuspended).
 */
export async function checkConnection(deps: GithubDeps): Promise<RepoConnection | null> {
  const connection = await getConnection(deps.db);
  if (!connection) return null;
  const wasLost = connection.status === "disconnected";
  const lost = async (reason: string = M.disconnectedReason) => {
    await markConnectionLost(deps, reason);
    return getConnection(deps.db);
  };
  const unclear = (message: string) =>
    wasLost ? Promise.resolve(connection) : saveCheck(deps, "error", message, null);

  const known = await getInstallation(deps.db, connection.installationId);
  // An uninstall already removed the row and gave the reason.
  if (known?.status !== "approved") return wasLost ? connection : lost();
  const { state, installation } = await syncInstallation(deps, known);
  if (state === "gone") return lost();
  if (state === "suspended") return lost(M.suspendedReason(installation.accountLogin));
  if (state === "unreachable") return unclear(M.githubFailed);

  const api = githubApi(deps, connection.installationId);
  const repository = `${connection.owner}/${connection.repo}`;
  try {
    const repos = await api.listRepositories();
    if (!repos.some((r) => r.fullName === repository)) return lost();
  } catch (error) {
    if (error instanceof GithubError && (error.status === 404 || error.status === 401)) return lost();
    return unclear(M.githubFailed);
  }
  try {
    const head = await api.branchHead(connection.owner, connection.repo, connection.branch);
    if (wasLost)
      await record(deps.db, {
        action: "github.connection_restored",
        targetType: "repository",
        targetLabel: repository,
      });
    return saveCheck(deps, "connected", null, head);
  } catch (error) {
    if (error instanceof GithubError && error.status === 404)
      return saveCheck(deps, "error", M.branchMissing(connection.branch), null);
    return unclear(M.githubFailed);
  }
}

async function saveCheck(
  deps: GithubDeps,
  status: "connected" | "error",
  lastError: string | null,
  head: string | null,
): Promise<RepoConnection | null> {
  const [row] = await deps.db
    .update(repoConnection)
    .set({
      status,
      lastError,
      ...(head ? { lastHeadSha: head } : {}),
      ...(status === "connected" ? { lastCheckedAt: now(deps) } : {}),
      updatedAt: now(deps),
    })
    .where(eq(repoConnection.id, 1))
    .returning();
  return row ?? null;
}
