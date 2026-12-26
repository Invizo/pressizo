# Set up your site

This page is for posts that are stored on GitHub. **Integrations** first asks where to store post data:

- **On my own server (database)**: posts and all their versions stay in the Studio. Nothing else has to be set up,
  and you add your apps by name. Nothing is sent to a website.
- **GitHub**: posts are files in a repository that your website is built from. The rest of this page is about that.

You can change the answer later. To your own server, the Studio copies the posts it knows and disconnects the
repository; the files there stay. To GitHub, posts you wrote or changed in the Studio keep their text as unsaved
changes until you save them to the repository.

The Studio has to know how your site keeps its blog. You tell it once, on **Integrations** under **Your
site**, after you connected the repository. Until then it reads no posts and saves none. Saving the setup
changes nothing in your repository.

## What it can work with

Markdown files that end in `.md`, with YAML frontmatter between two `---` lines, one file per post, in one
folder or in one folder per section. File names use small letters, digits and hyphens.

Not read, and never changed: MDX, TOML or JSON frontmatter, posts kept as folders (`hello/index.md`). They
are listed on Integrations with the reason.

## Two layouts to start from

|                             | Astro                        | Hugo                      |
| --------------------------- | ---------------------------- | ------------------------- |
| Post files                  | `src/content/blog/{slug}.md` | `content/posts/{slug}.md` |
| Address of a post           | `/blog/{slug}/`              | `/posts/{slug}/`          |
| Image folder                | `public/images`              | `static/images`           |
| Image address in a post     | `/images`                    | `/images`                 |
| Date field                  | `pubDate`                    | `date`                    |
| Field that hides a post     | `draft`                      | `draft`                   |
| Every post needs a summary? | yes                          | no                        |

These are the usual places, not a promise. Open one of your posts and compare. For any other site builder
that uses such files, start from the empty form.

## The fields

- **Address of the site**: the full address, such as `https://blog.example.com`. A server setting
  `BLOG_BASE_URL` wins over it.
- **Branch the site is built from**: the Studio says that a post goes live only when it saves to this branch.
- **Posts are in**: one blog, or one folder for each section. With sections, write `{app}` where the name of
  the folder stands: `content/{app}/{slug}.md` and `/{app}/{slug}/`.
- **Image folder** and **Image address in a post**: where a file goes, and how a post refers to it. With
  `static/images` and `/images`, the file `static/images/bed.png` is `/images/bed.png` in a post.
- **Names in the frontmatter**: how your site names each field. Leave it empty when your site has none. For a
  field in a group write a dot: `cover.image` is

  ```yaml
  cover:
    image: /images/bed.png
  ```

- **Longest description**: only when your site refuses longer ones.

Fields that you do not name here stay in your posts exactly as they are.

## Hidden posts: test this first

A hidden post is saved to the repository too, with `draft: true` or whatever you chose. Only your site
decides whether visitors see it. If your site ignores that field, **a hidden post is public**.

Hugo leaves out `draft: true` on its own. In Astro and most others, the pages that list and show posts have
to filter by the field.

1. Write a post with nothing private in it and save it hidden.
2. Wait until your site is built again.
3. Open the address the post would have, and your list of posts, your feed and your sitemap. It must be in
   none of them.

If the repository is public, everyone can read hidden posts there.

## Change it later

Choose **Change the setup**. When you change where posts are, the posts of the old folder leave the list;
their files stay. The Studio refuses the change while a post on GitHub has unsaved text, waits for review or
is scheduled, and names those posts.
