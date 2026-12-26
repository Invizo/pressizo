import { eq, notInArray } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { apps, repoConnection, settings } from "@studio/core/db/schema";
import {
  postFolder,
  SINGLE_APP,
  SLUG_PATTERN as SLUG,
  sectionsFolder,
  siteHost,
  type SiteProfile,
} from "@studio/core/site/profile";
import type { RepoConnection } from "./connection";
import { githubApi, fail, now, type Failure, type GithubActor, type GithubDeps } from "./deps";
import { GithubError, type GithubApi } from "./api";
import { connectedSite } from "./site";

export const REGISTRY_PATH = "src/apps/registry.ts";

export type DiscoveredApp = { slug: string; name: string };

/** Blanks out comments, keeping every other character and the line structure, so offsets stay valid. */
function withoutComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

export type RegistryResult = { ok: true; slugs: string[] } | { ok: false; error: string };

/**
 * Reads the site's registry: the `import { config as X } from "./<slug>/config"` lines and the array that
 * `appConfigs` is built from. The order of the array is the order of the apps on the site.
 */
export function parseRegistry(source: string): RegistryResult {
  const text = withoutComments(source);
  const imports = new Map<string, string>();
  for (const m of text.matchAll(
    /import\s*\{\s*config\s+as\s+(\w+)\s*\}\s*from\s*["']\.\/([^"']+)\/config["']/g,
  )) {
    imports.set(m[1]!, m[2]!);
  }
  const list = text.match(/appConfigs\b[^=]*=\s*\[([^\]]*)\]/);
  if (!list)
    return {
      ok: false,
      error: "The app registry has no list of apps the Studio can read (appConfigs = [...]).",
    };
  const names = list[1]!
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  if (names.length === 0) return { ok: false, error: "The app registry lists no apps." };
  const slugs: string[] = [];
  for (const name of names) {
    const slug = imports.get(name);
    if (!slug)
      return { ok: false, error: `The app registry lists "${name}" but does not import its config.` };
    if (!SLUG.test(slug))
      return { ok: false, error: `The app registry imports from an unusual folder name: "${slug}".` };
    if (!slugs.includes(slug)) slugs.push(slug);
  }
  return { ok: true, slugs };
}

/** The top level `name` of `export const config = { ... }`; nested names and comments are skipped. */
export function parseConfigName(source: string): string | null {
  const text = withoutComments(source);
  const start = text.match(/export\s+const\s+config\b[^=]*=\s*\{/);
  if (!start) return null;
  let depth = 1;
  let i = start.index! + start[0].length;
  const body = text;
  while (i < body.length && depth > 0) {
    const ch = body[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < body.length && body[j] !== ch) j += body[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") depth--;
    else if (depth === 1 && /[a-zA-Z_$]/.test(ch) && !/[\w$]/.test(body[i - 1] ?? " ")) {
      const m = body.slice(i).match(/^name\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/);
      if (m) {
        const name = m[2]!.trim();
        return name ? name : null;
      }
    }
    i++;
  }
  return null;
}

export type DiscoverResult = { ok: true; apps: DiscoveredApp[] } | { ok: false; error: string };

/** The folders of the site that hold posts; null when the folder they are in is not there. */
async function sectionFolders(
  api: GithubApi,
  { owner, repo }: Pick<RepoConnection, "owner" | "repo">,
  ref: string,
  site: Pick<SiteProfile, "postPath">,
): Promise<string[] | null> {
  const entries = await api.listDirectory(owner, repo, sectionsFolder(site)!, ref);
  const names = entries?.filter((e) => e.type === "dir" && SLUG.test(e.name)).map((e) => e.name) ?? null;
  if (!names || /\{app\}\/[^/]+$/.test(site.postPath)) return names;
  // The posts are one folder further down (content/guides/posts), and not every folder has one.
  const found = await Promise.all(
    names.map((name) => api.listDirectory(owner, repo, postFolder(site, name), ref)),
  );
  return names.filter((_, i) => found[i] !== null);
}

/**
 * The sections of the site as its setup says, read at one commit: one blog, the folders, or the registry plus the
 * blog folders with each config's name (the folder's name when there is none).
 */
export async function discoverApps(
  api: GithubApi,
  repo: Pick<RepoConnection, "owner" | "repo">,
  ref: string,
  site: SiteProfile,
): Promise<DiscoverResult> {
  if (site.sections === "single")
    return { ok: true, apps: [{ slug: SINGLE_APP, name: site.singleName || siteHost(site) }] };
  const folders = await sectionFolders(api, repo, ref, site);
  if (site.sections === "folders") {
    if (folders?.length) return { ok: true, apps: folders.map((slug) => ({ slug, name: slug })) };
    const folder = sectionsFolder(site)!;
    return {
      ok: false,
      error: folders
        ? `The folder ${folder} holds no folder with posts.`
        : `The folder ${folder} was not found in the repository.`,
    };
  }
  const file = await api.getFile(repo.owner, repo.repo, REGISTRY_PATH, ref);
  if (!file)
    return { ok: false, error: `The app registry ${REGISTRY_PATH} was not found in the repository.` };
  const parsed = parseRegistry(file.text);
  if (!parsed.ok) return parsed;
  const slugs = [...parsed.slugs];
  for (const name of folders ?? []) if (!slugs.includes(name)) slugs.push(name);
  const found: DiscoveredApp[] = [];
  for (const slug of slugs) {
    const config = await api.getFile(repo.owner, repo.repo, `src/apps/${slug}/config.ts`, ref);
    found.push({ slug, name: (config && parseConfigName(config.text)) || slug });
  }
  return { ok: true, apps: found };
}

export const APPS_STATUS_KEY = "github.apps_status";
export type AppsStatus = { checkedAt: string; error: string | null; count: number };

export async function getAppsStatus(db: GithubDeps["db"]): Promise<AppsStatus | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, APPS_STATUS_KEY));
  return (row?.value as AppsStatus | undefined) ?? null;
}

async function saveStatus(deps: GithubDeps, status: AppsStatus): Promise<void> {
  await deps.db
    .insert(settings)
    .values({ key: APPS_STATUS_KEY, value: status })
    .onConflictDoUpdate({ target: settings.key, set: { value: status, updatedAt: now(deps) } });
}

export type RefreshResult =
  | { ok: true; added: string[]; removed: string[]; count: number; head: string }
  | (Failure & { head?: undefined });

/**
 * Reads the app list from the connected repository and updates the Studio's apps.
 * A new app starts switched off for blog and social; a single blog is there to be written, so its blog is on. An app gone from the site stays in the table (its posts
 * keep working) but is marked not in the site. If the registry cannot be read the last known list stays and
 * the error is saved for the Integrations page.
 */
export async function refreshApps(
  deps: GithubDeps,
  actor: GithubActor | null,
  headSha?: string,
): Promise<RefreshResult> {
  const connected = await connectedSite(deps.db);
  if (!connected.ok) return connected;
  const { connection, site } = connected;
  const api = githubApi(deps, connection.installationId);
  let head: string;
  let result: DiscoverResult;
  try {
    head = headSha ?? (await api.branchHead(connection.owner, connection.repo, connection.branch));
    result = await discoverApps(api, connection, head, site);
  } catch (error) {
    const message =
      error instanceof GithubError && error.status === 404
        ? "GitHub could not find the branch or repository."
        : "GitHub did not answer. The last known apps are kept.";
    await keepLastList(deps, message);
    return fail(502, "github_failed", message);
  }
  if (!result.ok) {
    await keepLastList(deps, result.error);
    return fail(422, "registry_unreadable", result.error);
  }

  const before = new Map(
    (await deps.db.select({ slug: apps.slug, inSite: apps.inSite }).from(apps)).map((a) => [
      a.slug,
      a.inSite,
    ]),
  );
  const t = now(deps);
  for (const app of result.apps) {
    await deps.db
      .insert(apps)
      .values({ slug: app.slug, name: app.name, inSite: true, blogEnabled: site.sections === "single" })
      .onConflictDoUpdate({
        target: apps.slug,
        set: { name: app.name, inSite: true, removedAt: null, updatedAt: t },
      });
  }
  const slugs = result.apps.map((a) => a.slug);
  await deps.db.update(apps).set({ inSite: false, updatedAt: t }).where(notInArray(apps.slug, slugs));
  const added = slugs.filter((s) => !before.has(s));
  const removed = [...before].filter(([s, inSite]) => inSite && !slugs.includes(s)).map(([s]) => s);
  await deps.db
    .update(repoConnection)
    .set({ lastHeadSha: head, updatedAt: t })
    .where(eq(repoConnection.id, 1));
  await saveStatus(deps, { checkedAt: t.toISOString(), error: null, count: slugs.length });
  if (added.length || removed.length) {
    await record(deps.db, {
      action: "github.apps_refreshed",
      memberId: actor?.memberId ?? null,
      actorEmail: actor?.email ?? null,
      actorName: actor?.name ?? null,
      ip: actor?.ip ?? null,
      details: { added, removed },
    });
  }
  return { ok: true, added, removed, count: slugs.length, head };
}

async function keepLastList(deps: GithubDeps, error: string): Promise<void> {
  const previous = await getAppsStatus(deps.db);
  await saveStatus(deps, {
    checkedAt: now(deps).toISOString(),
    error,
    count: previous?.count ?? 0,
  });
}
