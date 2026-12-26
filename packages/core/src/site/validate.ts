import type { SiteProfile } from "./profile";

export type ProfileProblem = { field: string; message: string };
export type ReadProfile = { ok: true; profile: SiteProfile } | { ok: false; problems: ProfileProblem[] };

/** The longest description the Studio keeps, whatever the site allows (blog/draft.ts). */
const DESCRIPTION_LIMIT = 1000;
const PART = /^[A-Za-z0-9_][A-Za-z0-9._ -]*$/;
const NAME = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z][A-Za-z0-9_-]*){0,2}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Why a folder cannot be used, or null. A part that starts with a dot is refused: .git and .github run code. */
function folderProblem(parts: string[]): string | null {
  for (const part of parts) {
    if (part === "{app}") continue;
    if (/[{}]/.test(part)) return `"${part}" is not known here. Use {app} for the section.`;
    if (!PART.test(part) || part.includes(".."))
      return `"${part}" cannot be part of the path. Use a folder inside the repository, without a slash or a dot at the start.`;
  }
  return parts.filter((p) => p === "{app}").length > 1 ? "{app} can stand in the path once." : null;
}

/**
 * Reads a setup that a person typed or a request sent. The result decides which files of the repository the Studio
 * writes, so everything that is not plainly a path, a name or an address is refused, with the field and the reason.
 */
export function readProfile(input: unknown): ReadProfile {
  const raw = record(input);
  const problems: ProfileProblem[] = [];
  const problem = (field: string, message: string) => void problems.push({ field, message });

  const siteUrl = text(raw.siteUrl).replace(/\/+$/, "");
  let address: URL | null;
  try {
    address = new URL(siteUrl);
  } catch {
    address = null;
  }
  if (
    !address ||
    !/^https?:$/.test(address.protocol) ||
    address.username ||
    address.password ||
    address.search ||
    address.hash ||
    /\s/.test(siteUrl)
  )
    problem("siteUrl", "Write the full address of the site, for example https://blog.example.com.");

  const siteBranch = text(raw.siteBranch);
  if (!BRANCH.test(siteBranch) || siteBranch.includes(".."))
    problem("siteBranch", "Write the branch the site is built from, for example main.");

  const sections = raw.sections;
  const knownSections = sections === "single" || sections === "folders" || sections === "registry";
  if (!knownSections) problem("sections", "Choose whether the site has one blog or several sections.");
  const single = sections === "single";

  const singleName = text(raw.singleName);
  if (single && (!singleName || singleName.length > 60))
    problem("singleName", "Write a name for the blog, 60 characters at most.");

  const postPath = text(raw.postPath);
  const postParts = postPath.split("/");
  const postHasApp = postParts.includes("{app}");
  const postFolderProblem = folderProblem(postParts.slice(0, -1));
  if (postParts.at(-1) !== "{slug}.md" || postParts.length < 2)
    problem(
      "postPath",
      "The path has to be a folder and end with {slug}.md, for example content/posts/{slug}.md.",
    );
  else if (postFolderProblem) problem("postPath", postFolderProblem);
  else if (knownSections && single && postHasApp)
    problem("postPath", "One blog has no sections, so the path cannot hold {app}.");
  else if (knownSections && !single && !postHasApp)
    problem("postPath", "With sections the path needs {app} where the name of the section stands.");
  else if (postParts[0] === "{app}")
    problem(
      "postPath",
      "Name the folder the sections are in before {app}, for example content/{app}/{slug}.md.",
    );

  const imagePath = text(raw.imagePath).replace(/\/+$/, "");
  const imageParts = imagePath.split("/");
  const imageHasApp = imageParts.includes("{app}");
  const imageProblem = folderProblem(imageParts);
  if (imageProblem || !imagePath)
    problem("imagePath", imageProblem && imagePath ? imageProblem : "Write the folder of the images.");
  else if (single && imageHasApp)
    problem("imagePath", "One blog has no sections, so the folder cannot hold {app}.");

  const imageUrl = text(raw.imageUrl).replace(/\/+$/, "");
  const imageUrlParts = imageUrl.split("/").slice(1);
  if (!imageUrl.startsWith("/") || imageUrlParts.length === 0 || folderProblem(imageUrlParts))
    problem("imageUrl", "Write how a post refers to the image folder, for example /images.");
  else if (!imageProblem && imagePath && imageUrlParts.includes("{app}") !== imageHasApp)
    problem("imageUrl", "The image folder and the image address must both hold {app}, or neither.");

  const postUrl = text(raw.postUrl);
  const urlParts = postUrl.split("/").filter(Boolean);
  const urlProblem = folderProblem(urlParts.filter((p) => p !== "{slug}"));
  if (!/^\/(?!\/)/.test(postUrl) || urlParts.filter((p) => p === "{slug}").length !== 1 || urlProblem)
    problem("postUrl", "Write where a post is on the site, with {slug}, for example /posts/{slug}/.");
  else if (knownSections && single && urlParts.includes("{app}"))
    problem("postUrl", "One blog has no sections, so the address cannot hold {app}.");
  else if (knownSections && !single && !urlParts.includes("{app}"))
    problem("postUrl", "With sections the address needs {app} where the name of the section stands.");

  const rawFields = record(raw.fields);
  const rawVisibility = record(rawFields.visibility);
  const names: [string, string][] = [];
  const name = (key: string, value: unknown, needed: boolean): string | null => {
    const typed = text(value);
    const field = `fields.${key}`;
    if (!typed) {
      if (needed) problem(field, "Write the name of this field in the frontmatter.");
      return null;
    }
    if (!NAME.test(typed) || typed.split(".").some((part) => part in {})) {
      problem(
        field,
        "A field name has letters, numbers, - and _, and a dot for a group, such as cover.image.",
      );
      return null;
    }
    const clash = names.find(
      ([, n]) => n === typed || n.startsWith(`${typed}.`) || typed.startsWith(`${n}.`),
    );
    if (clash) problem(field, `"${typed}" is already used for another field.`);
    else names.push([key, typed]);
    return typed;
  };
  const fields: SiteProfile["fields"] = {
    title: name("title", rawFields.title, true) ?? "",
    date: name("date", rawFields.date, true) ?? "",
    visibility: {
      field: name("visibility", rawVisibility.field, true) ?? "",
      visibleWhen: rawVisibility.visibleWhen === true,
    },
    description: name("description", rawFields.description, false),
    cover: name("cover", rawFields.cover, false),
    coverAlt: name("coverAlt", rawFields.coverAlt, false),
    tags: name("tags", rawFields.tags, false),
    seoTitle: name("seoTitle", rawFields.seoTitle, false),
    canonicalUrl: name("canonicalUrl", rawFields.canonicalUrl, false),
  };

  const rawDescription = record(raw.description);
  const required = rawDescription.required === true;
  const max = rawDescription.max ?? null;
  if (required && !fields.description && !problems.some((p) => p.field === "fields.description"))
    problem("fields.description", "Name the field for the description, or say that the site needs none.");
  if (max !== null && !(Number.isInteger(max) && Number(max) >= 1 && Number(max) <= DESCRIPTION_LIMIT))
    problem("description.max", `Write a whole number from 1 to ${DESCRIPTION_LIMIT}, or leave it empty.`);

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    profile: {
      siteUrl,
      siteBranch,
      sections: sections as SiteProfile["sections"],
      singleName: single ? singleName : null,
      postPath,
      imagePath,
      imageUrl,
      postUrl,
      fields,
      description: { required, max: max as number | null },
      keepUnknown: raw.keepUnknown === true,
    },
  };
}
