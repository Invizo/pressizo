# Your website: read posts with a key

A website can show the visible posts that are kept in this Studio. It asks for them at `/api/content/v1` with a key of its
own. This is a different door from the one for tools (`docs/api-and-mcp.md`): a website key belongs to no member, reads
the visible posts of one app, and cannot change anything.

`/api/content/v1/openapi.json` describes every address and field for machines.

## Set it up

1. Add your site or product on **Integrations** and leave its Blog on. Every key belongs to one.
2. An Owner opens **API, Your website** and chooses **Create a key**: a name, one app, 60, 120 or 600 requests a
   minute, and how long it works (30 days, 90 days, or until you end it). **Connect** on the card of the app under Integrations
   leads there too. With a website chosen in the sidebar, the page shows and creates keys for that one only; "Show all apps" brings the others back.
3. Copy the key. It is shown once. The Studio keeps a fingerprint and the last four characters, so nobody can look it up
   again, in the database or in a backup either.
4. Put it into the **server settings** of the website:

   ```bash
   PRESSIZO_URL=https://studio.example.com
   PRESSIZO_CONTENT_KEY=<the key>
   ```

   Never write it into a page, an app or a repository. Whoever has it can read the visible posts until it is ended.

A key can be made only when `APP_URL` starts with https. A Studio on your own computer is the exception.

## Ask for posts

```bash
curl -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" "$PRESSIZO_URL/api/content/v1/my-app/posts"
```

| Address                               | Answer                                                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/content/v1/{app}/posts`         | Visible posts, newest first. `?limit=` from 1 to 100, 20 without it. `?cursor=` with `nextCursor` gives the next page. `?category=` gives only the posts of one category.                     |
| `/api/content/v1/{app}/posts/{slug}`  | One post under `post`, with its text as `markdown` and as `html`. In `html`, links have the `target` and `rel` their writer chose, other HTML is shown as text and unsafe links are left out. |
| `/api/content/v1/{app}/categories`    | The categories that visible posts have, by name, each with the number of its posts.                                                                                                           |
| `/api/content/v1/{app}/images/{file}` | A picture that a visible post uses. It needs no key, because visitors' browsers load it.                                                                                                      |

Next.js, on the server:

```ts
const res = await fetch(`${process.env.PRESSIZO_URL}/api/content/v1/my-app/posts`, {
  headers: { Authorization: `Bearer ${process.env.PRESSIZO_CONTENT_KEY}` },
  next: { revalidate: 60 },
});
if (!res.ok) throw new Error(`Posts: ${res.status}`);
const { posts } = await res.json();
```

Let the website keep each answer for a minute or longer. Every answer has an `ETag`: send it back as `If-None-Match`, and
an unchanged answer comes as an empty 304.

### Links

A writer can let a link open in a new tab and mark it as nofollow, sponsored or UGC. In `html` such a link has `target` and `rel`.
In `markdown` it is a tag in the text, `<a href="https://example.com" target="_blank" rel="noopener sponsored">text</a>`, because
Markdown has no sign for it. A website that renders the Markdown itself has to allow that tag, or the words stay without their
link. `html` needs nothing. A link without options is `[text](https://example.com)` as always.

### Description

`description` is for lists and for the `<meta name="description">` of the post's page. Do not print it above the text there: it is
what writers fill in as the meta description, and readers would see it as a stray first paragraph.

### Table of contents

A writer can tick **Table of contents** below the text. `html` then has a `<nav class="post-contents">` with links before the first
`h2`, and every `h2` has an `id`. With fewer than two such headings nothing is added. `markdown` stays as it was written. A website
that makes a list of its own from the headings should leave this one out: remove the `nav`, or tell writers not to tick it.

### Schema markup

One post has `schema`: a list of JSON-LD objects the writer pasted under SEO, Advanced, or `null`. Print each in a script tag of its
own, beside the article data the website makes itself. The text may hold `<`, so write it as `\u003c`, or a `</script>` inside it
would end the tag:

```tsx
{
  post.schema?.map((item, i) => (
    <script
      key={i}
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(item).replace(/</g, "\\u003c") }}
    />
  ));
}
```

### Published and updated

`date` is the day the post carries, for "Published on". `updatedOn` is the day readers last got something new, in the Studio's
time zone, for "Updated on". It is `null` when there is nothing to show: the post was never updated, or on the day of `date`. So a
website shows it whenever it is there and compares nothing.

It moves when the title, description, text, cover or description of the cover of a published post change. Tags, categories and
search fields do not move it, and neither does a save with **Minor edit, don't change the date** ticked. `updatedAt` moves with
every change, so use it for a cache and not for readers.

### Authors

With `author` come `authorBio`, plain text, and `authorPicture` with the `url`, `width` and `height` of a square WebP. All three are
`null` until a member switches **Author names** on for the website, on Integrations. The author is chosen in the post editor, under
Status.

- `author` is the name of the account now, so a new name shows on old posts too. For somebody who has left, it is the name they had.
  An email address is never sent, so a member without a name stays `null`.
- `authorBio` is what the author wrote about themselves in Settings, once for all their posts.
- `authorPicture` is `null` until there is a bio. Pictures are for the team until somebody writes a text for readers.

Each can be `null` by itself: show the name alone then. Escape the bio like any other text.

### Categories

A post on several websites has a category of its own on each. In every answer, `category` is the one of the website whose key
asks, or `null`. For a menu, ask for the list, then for the posts of one name:

```bash
curl -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" "$PRESSIZO_URL/api/content/v1/my-app/categories"
# {"categories":[{"name":"Guides","posts":4},{"name":"News","posts":2}]}

curl -G -H "Authorization: Bearer $PRESSIZO_CONTENT_KEY" --data-urlencode "category=Guides" \
  "$PRESSIZO_URL/api/content/v1/my-app/posts"
```

- The list is counted from visible posts. A category that was set up in the Studio and has only drafts is not in it.
- The name counts exactly as written, with capitals. An unknown one gives an empty list.
- Check the name your visitor asks for against the list first. A made-up one then costs no extra request.
- With `cursor`, send `category` again.
- After a category is renamed, posts keep the old name until they are saved with the new one.

### Errors

| Status | Meaning                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------- |
| 400    | A wrong page size, cursor or category.                                                                   |
| 401    | No key in the header, a wrong one, one that was ended or is past its last day, or the token of a member. |
| 404    | No visible post there. It does not say whether a hidden one exists.                                      |
| 405    | Only `GET` and `HEAD` are answered.                                                                      |
| 429    | Over a limit. `Retry-After` says how many seconds to wait.                                               |
| 503    | Paused by an Owner, or too much at once. `Retry-After` says when to try again.                           |

## What is never sent

Drafts, unsaved changes, hidden, scheduled and deleted posts (or that they exist), addresses of members, names, bios and pictures of
members who wrote nothing visible or whose website has Author names off, review notes, history and social posts. One file, `packages/core/src/website/read.ts`, reads the database for websites, with named
columns only.

## Limits and protection

- **Each key:** the chosen number of requests a minute.
- **Wrong keys:** after 30 in a quarter of an hour a network address is refused for that time. A made-up key is recognised
  without asking the database.
- **All websites together:** at most 20 requests for posts and 20 for pictures at the same moment, on four database
  connections of their own, each stopped after a few seconds. More get 503 at once, so the Studio goes on working.
- **Pictures:** 300 a minute for each network address.
- **Pause website access** on the page stops all of it at once. Home warns Owners when 100 or more requests of a key were
  refused within an hour, and 30 days before the last day of a key that is in use.

Limits are counted in the memory of the web process. After a restart they begin again.

### Against a very large attack

No program on your server can stop a flood that fills the server's line. Put a service such as Cloudflare in front:

1. Send the Studio's address through the service, and let the server accept traffic from that service only.
2. Let it keep pictures: everything under `/api/content/v1/*/images/` and `/api/content/v1/*/authors/`.
3. Do not let it keep answers that carry a key.
4. Limit `/api/content/` to 1,000 requests a minute for each network address.
5. Set `CLIENT_IP_HEADER` in the Studio to the header that names the visitor (`cf-connecting-ip` at Cloudflare), together
   with `TRUST_PROXY=true`. Without the first step, leave it empty: anybody could write that header. Without a known
   address, limits for each network address are off and only the others work.

## Change or end a key

Make the new key first, put it into the website, then end the old one. Both work in between. An ended key gets 401 from its
next request on and cannot be turned on again. A backup from before that day does not bring it back.

A picture can stay in a visitor's browser, or in a service in front, for up to a day after its post was hidden, and that of an author for up to a day after they removed it.
