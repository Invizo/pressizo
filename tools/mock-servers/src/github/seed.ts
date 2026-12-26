/** The repository shaped like the real site: app registry, one config per app with its `name`, empty blog folders. */
export const OWNER = "example-org";
export const REPO = "example-store";
/** Two sites that keep their posts another way: one blog, and folders without an app registry. */
export const BLOG_REPO = "example-blog";
export const GUIDES_REPO = "example-guides";
export const INSTALLATION_ID = 1001;
export const APP_ID = 12345;
export const BRANCH = "main";

export const APPS = [
  { slug: "gridora", name: "Gridora" },
  { slug: "odoosync", name: "OdooSync" },
  { slug: "fraudguard", name: "FraudGuard" },
  { slug: "invizoai", name: "InvizoAI" },
] as const;

function registry(): string {
  const imports = APPS.map((a) => `import { config as ${a.slug} } from "./${a.slug}/config";`).join("\n");
  return `import { validateAppConfig } from "./_shared/schema";
import type { AppConfig } from "./_shared/types";
${imports}

// Every app on the store, in hub card order. Each gets its own pages and blog.
export const appConfigs: AppConfig[] = [${APPS.map((a) => a.slug).join(", ")}].map(
  validateAppConfig,
);

export function getApp(slug: string): AppConfig {
  const app = appConfigs.find((config) => config.slug === slug);
  if (!app) throw new Error(\`Unknown app "\${slug}"\`);
  return app;
}
`;
}

function appConfig(slug: string, name: string): string {
  return `import type { AppConfig } from "../_shared/types";

export const config: AppConfig = {
  slug: "${slug}",
  name: "${name}",
};
`;
}

/**
 * One blog in content/posts whose posts hold more than the Studio knows, next to files the Studio does not read. All
 * of it is written for the tests.
 */
function blogFiles(): Record<string, string> {
  return {
    "README.md": "# Example blog\n\nTest fixture for the Studio mock GitHub.\n",
    "content/posts/_index.md": "---\ntitle: Posts\n---\n",
    "content/posts/first-harvest.md": `---
title: 'First harvest' # shown on the front page
summary: What came out of the first bed.
date: 2026-05-01T10:00:00Z
author: sam
layout: wide
tags: [garden, "summer",beds]
cover:
    image: /images/bed.png
    alt: ""
---
The first bed is done.

![](/images/chart.png)

More next week.
`,
    "content/posts/winter-plan.md": `---
title: Winter plan
date: 2026-11-20
draft: true
---

Not finished.
`,
    "content/posts/interactive.mdx": "---\ntitle: Interactive\ndate: 2026-06-01\n---\n\n<Chart />\n",
    "content/posts/old-format.md": '+++\ntitle = "Old format"\ndate = 2025-01-01\n+++\n\nText.\n',
    "content/posts/with-pictures/index.md": "---\ntitle: With pictures\ndate: 2026-07-01\n---\n\nText.\n",
    "static/images/chart.png": "not a real picture",
    "static/images/bed.png": "not a real picture",
  };
}

/** Guides and news in a folder each, with `published` instead of `draft`. */
function guidesFiles(): Record<string, string> {
  const post = (title: string, published: boolean) =>
    `---\ntitle: ${title}\ndescription: About this.\ndate: 2026-04-01\npublished: ${published}\n---\n\nText.\n`;
  return {
    "README.md": "# Example guides\n\nTest fixture for the Studio mock GitHub.\n",
    "content/guides/install.md": post("Install", true),
    "content/guides/upgrade.md": post("Upgrade", false),
    "content/news/spring-release.md": post("Spring release", true),
    "public/img/guides/.gitkeep": "",
  };
}

export function seedFiles(name: string = REPO): Record<string, string> {
  if (name === BLOG_REPO) return blogFiles();
  if (name === GUIDES_REPO) return guidesFiles();

  const files: Record<string, string> = {
    "README.md": "# Example store\n\nTest fixture for the Studio mock GitHub.\n",
    "src/apps/registry.ts": registry(),
  };
  for (const a of APPS) {
    files[`src/apps/${a.slug}/config.ts`] = appConfig(a.slug, a.name);
    files[`src/content/blog/${a.slug}/.gitkeep`] = "";
    files[`public/blog/${a.slug}/.gitkeep`] = "";
  }
  return files;
}
