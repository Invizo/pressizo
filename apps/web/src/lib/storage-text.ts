/** Words of the first question on Integrations: where posts are kept. */
export const storageText = {
  heading: "Where to store post data",
  studio: "On my own server (database)",
  studioHelp: "Works at once, and no GitHub account is needed. Your website reads the posts with a key.",
  recommended: "Recommended",
  github: "GitHub",
  githubHelp:
    "Each post is a Markdown file in your own repository, and your website is built from it. In a public repository everyone can read hidden posts too.",
  noPermission: "An Owner or Admin can change this.",
  toStudio: (posts: number, repository: string | null) =>
    [
      posts === 0
        ? null
        : `${posts} ${posts === 1 ? "post is" : "posts are"} copied into this Studio, as the Studio last read ${posts === 1 ? "it" : "them"}.`,
      repository
        ? `${repository} is disconnected. Its files stay on GitHub, and new changes no longer reach it.`
        : posts > 0
          ? "The files on GitHub stay as they are, and new changes no longer reach them."
          : null,
      "Older versions stay on GitHub.",
    ]
      .filter(Boolean)
      .join(" "),
  toGithub:
    "You connect a repository next. Until then posts cannot be saved. Posts you changed in this Studio keep their text as unsaved changes, and published posts are drafts until they are on GitHub.",
  useStudio: "Store posts on my own server",
  useGithub: "Continue with GitHub",
  saving: "Saving",
  cancel: "Cancel",
  nowStudio: (posts: number) =>
    posts === 0
      ? "Posts are now stored on your own server."
      : `Posts are now stored on your own server. ${posts} ${posts === 1 ? "was" : "were"} copied.`,
  nowGithub: "Posts go to GitHub. Connect it below.",
  failed: "That did not work. Nothing was changed. Try again.",
  addApp: "Add site or product",
  addAppLabel: "Name of the site or product",
  addAppHelp: "The name people know it by. A pasted web address becomes a name.",
  addingApp: "Adding",
  appAdded: (name: string) => `${name} was added.`,
  appsHelp: "Turn Blog and Social on or off for each one.",
  noApps: "Add the first one to start writing.",
} as const;
