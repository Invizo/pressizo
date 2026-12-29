import { chosenStorage } from "@studio/core/site/storage";
import { getSiteProfile } from "@studio/core/site/store";
import {
  changeBranch,
  checkConnection,
  connectRepository,
  disconnectRepository,
  getConnection,
  listBranchNames,
} from "@studio/github/connection";
import type { GithubDeps } from "@studio/github/deps";
import { syncRepository, type SyncResult } from "@studio/github/import";
import {
  approveInstallation,
  listAccountRepositories,
  listInstallations,
  removeInstallation,
} from "@studio/github/installations";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { changePostStorage } from "@studio/github/post-storage";
import { z } from "zod";
import {
  isoOrNull,
  operation,
  OperationError,
  postDepsOf,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";

/**
 * Where blog posts are kept and the repository they are saved to. Only the assistant has these. Creating the GitHub App
 * and giving it repositories happens at GitHub, where the person signs in themselves.
 */

const message = z.string().describe("What happened, in words for people.");
const link = z.string().describe("The page in the Studio.");
const done = z.object({ link, message });
const answer = (ctx: OperationContext, text: string) => ({
  link: new URL("/integrations", ctx.studio.appUrl).href,
  message: text,
});

/** Everything about a repository goes through the GitHub App. */
async function githubOf(ctx: OperationContext): Promise<GithubDeps> {
  const { config, ...github } = (await postDepsOf(ctx)).github;
  if (!config) throw new OperationError(503, "github_not_configured", GITHUB_MESSAGES.notConfigured);
  return { ...github, config };
}

const GITHUB = {
  area: "github",
  scope: "write",
  only: "assistant",
  permissions: ["workspace.github"],
} as const;
const OWNER = { ...GITHUB, permissions: ["workspace.setup"] } as const;
const PLAIN = { destructive: false, public: false };

const account = z
  .string()
  .regex(/^\d{1,15}$/)
  .describe("The ID of the GitHub account, as get_github gives it.");
const repository = z
  .string()
  .max(200)
  .regex(/^[^/\s]+\/[^/\s]+$/, "Write it as owner/name.")
  .describe("The repository as owner/name.");
const branch = z.string().min(1).max(250).describe("The branch.");

function readIn(result: SyncResult): string {
  if (!result.ok) return result.message;
  const { imported, updated, removed, skipped, appsError } = result;
  const parts = [`${imported} new, ${updated} changed and ${removed} removed posts`];
  if (skipped.length > 0) parts.push(`${skipped.length} files could not be read`);
  return `${parts.join(", ")}.${appsError ? ` ${appsError}` : ""}`;
}

export const githubOperations: readonly Operation[] = [
  operation({
    ...GITHUB,
    name: "get_github",
    title: "Show where posts are kept",
    description:
      "Whether posts are kept in the Studio or on GitHub, the connected repository with its state, and the GitHub accounts the Studio may use or that wait for an Owner.",
    scope: "read",
    http: { method: "GET", path: "/github" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: z.object({
      storage: z.enum(["studio", "github"]).describe("Where posts are kept."),
      repository: z
        .object({
          name: z.string().describe("The repository as owner/name."),
          branch: z.string().describe("The branch posts are saved to."),
          status: z.string().describe("connected, disconnected or error."),
          problem: z.string().nullable().describe("What is wrong."),
          checked: time.nullable().describe("When GitHub was last asked, UTC."),
        })
        .nullable()
        .describe("null: none is connected."),
      siteSetUp: z.boolean().describe("Whether the Studio knows how the website keeps its posts."),
      accounts: z.array(
        z.object({
          id: z.string().describe("The account's ID."),
          name: z.string().describe("Its name on GitHub."),
          status: z.string().describe("approved, or pending until an Owner allows it."),
          suspended: z.boolean().describe("true: switched off on GitHub."),
        }),
      ),
    }),
    async run({ studio }) {
      const [storage, connection, site, accounts] = await Promise.all([
        chosenStorage(studio.db),
        getConnection(studio.db),
        getSiteProfile(studio.db),
        listInstallations(studio.db),
      ]);
      return {
        storage: storage ?? "github",
        repository: connection && {
          name: `${connection.owner}/${connection.repo}`,
          branch: connection.branch,
          status: connection.status,
          problem: connection.lastError,
          checked: isoOrNull(connection.lastCheckedAt),
        },
        siteSetUp: site !== null,
        accounts: accounts.map((a) => ({
          id: a.installationId,
          name: a.accountLogin,
          status: a.status,
          suspended: a.suspendedAt !== null,
        })),
      };
    },
  }),

  operation({
    ...GITHUB,
    name: "list_github_repositories",
    title: "List the repositories of a GitHub account",
    description: "The repositories an allowed account gave the Studio, the last changed first.",
    scope: "read",
    http: { method: "GET", path: "/github/repositories" },
    marks: PLAIN,
    input: z.strictObject({ account }),
    output: z.object({
      items: z.array(
        z.object({
          name: z.string().describe("The repository as owner/name."),
          defaultBranch: z.string().describe("Its default branch."),
          private: z.boolean().describe("Whether it is private."),
        }),
      ),
    }),
    async run(ctx, input) {
      const { repositories } = unwrap(await listAccountRepositories(await githubOf(ctx), input.account));
      return {
        items: repositories.map((r) => ({
          name: r.fullName,
          defaultBranch: r.defaultBranch,
          private: r.private,
        })),
      };
    },
  }),

  operation({
    ...GITHUB,
    name: "list_github_branches",
    title: "List the branches of a repository",
    description: "The branches of one repository of an allowed account.",
    scope: "read",
    http: { method: "GET", path: "/github/branches" },
    marks: PLAIN,
    input: z.strictObject({ account, repository }),
    output: z.object({ items: z.array(z.string()).describe("The names of the branches.") }),
    async run(ctx, input) {
      const { branches } = unwrap(
        await listBranchNames(await githubOf(ctx), input.account, input.repository),
      );
      return { items: branches };
    },
  }),

  operation({
    ...GITHUB,
    name: "connect_repository",
    title: "Connect a repository",
    description:
      "Saves blog posts to this repository from now on, and reads the apps and posts that are in it. One repository at a time.",
    http: { method: "POST", path: "/github/repository" },
    marks: PLAIN,
    input: z.strictObject({ account, repository, branch }),
    output: done,
    async run(ctx, input) {
      const github = await githubOf(ctx);
      unwrap(await connectRepository(github, ctx.actor, { ...input, installationId: input.account }));
      return answer(ctx, `Connected. ${readIn(await syncRepository(github, ctx.actor))}`);
    },
  }),

  operation({
    ...GITHUB,
    name: "change_branch",
    title: "Change the branch",
    description: "Saves posts to another branch of the connected repository from now on.",
    http: { method: "PATCH", path: "/github/repository" },
    marks: PLAIN,
    input: z.strictObject({ branch }),
    output: done,
    async run(ctx, input) {
      const { connection } = unwrap(await changeBranch(await githubOf(ctx), ctx.actor, input.branch));
      return answer(ctx, `Posts are saved to the branch ${connection.branch} now.`);
    },
  }),

  operation({
    ...GITHUB,
    name: "refresh_from_github",
    title: "Refresh apps and posts from GitHub",
    description: "Checks the connection and reads the apps and posts of the website's repository again.",
    http: { method: "POST", path: "/github/refresh" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: done,
    async run(ctx) {
      const github = await githubOf(ctx);
      await checkConnection(github);
      const result = await syncRepository(github, ctx.actor);
      if (!result.ok) throw new OperationError(result.status, result.code, result.message);
      return answer(ctx, readIn(result));
    },
  }),

  operation({
    ...GITHUB,
    name: "disconnect_repository",
    title: "Disconnect the repository",
    description:
      "The Studio stops saving posts to GitHub until a repository is connected again. What is on GitHub and in the Studio stays.",
    http: { method: "DELETE", path: "/github/repository" },
    marks: { destructive: true, public: false },
    input: z.strictObject({}),
    output: done,
    async run(ctx) {
      unwrap(await disconnectRepository(await githubOf(ctx), ctx.actor));
      return answer(ctx, "The repository is disconnected.");
    },
  }),

  operation({
    ...GITHUB,
    name: "choose_post_storage",
    title: "Choose where posts are kept",
    description:
      "studio keeps all posts in the Studio, copies those from GitHub and disconnects the repository. github waits for a repository to be connected.",
    http: { method: "PUT", path: "/github/storage" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ storage: z.enum(["studio", "github"]).describe("Where posts are kept.") }),
    output: done,
    async run(ctx, { storage }) {
      const { posts } = unwrap(await changePostStorage(ctx.studio.db, ctx.actor, storage, ctx.studio.now()));
      return answer(
        ctx,
        storage === "studio"
          ? `Posts are kept in the Studio now. ${posts} came along.`
          : "Posts are kept on GitHub from now on. Connect a repository next.",
      );
    },
  }),

  operation({
    ...OWNER,
    name: "allow_github_account",
    title: "Allow a GitHub account",
    description: "Lets the Studio use the repositories a waiting GitHub account gave it.",
    http: { method: "POST", path: "/github/accounts/{account}/allow" },
    marks: PLAIN,
    input: z.strictObject({ account }),
    output: done,
    async run(ctx, input) {
      const { installation } = unwrap(
        await approveInstallation(await githubOf(ctx), ctx.actor, input.account),
      );
      return answer(ctx, `The Studio may use the repositories of ${installation.accountLogin}.`);
    },
  }),

  operation({
    ...OWNER,
    name: "remove_github_account",
    title: "Remove a GitHub account",
    description:
      "Declines a waiting GitHub account or stops using an allowed one. The App stays installed on GitHub.",
    http: { method: "DELETE", path: "/github/accounts/{account}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ account }),
    output: done,
    async run(ctx, input) {
      unwrap(await removeInstallation(await githubOf(ctx), ctx.actor, input.account));
      return answer(ctx, "The account is removed.");
    },
  }),
];
