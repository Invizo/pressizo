# API and MCP: manage the Studio from your own tools

Claude and other tools can read and change what you can read and change in the Studio. There are two ways in with the
same operations and the same rules:

- **MCP** at `/mcp`, for Claude, ChatGPT, Codex, Grok, Muse and other MCP clients.
- **The REST API** at `/api/v1`, for scripts and other services. `/api/v1/openapi.json` describes it for machines.

A website that only shows posts does not use either. It has a key of its own: [docs/website-api.md](website-api.md).

## What a tool may do

A call is allowed only when all four agree, checked again on every call:

1. **The workspace settings** on the page MCP. An Owner decides who may create their own connection (nobody, Owners,
   chosen roles and people, or everyone), whether tools may only read, and whether they may publish. A new Studio starts
   with tools off, and "Nobody" stops every tool.
2. **The member** behind the tool: their role and their apps as they are now. A tool of a removed member stops at once.
3. **The scopes** of the token or the connected app.
4. **The apps** of a connection or a token, when it was limited to some.

| Scope     | What it allows                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| `read`    | See posts, the calendar, the plan, projects and tasks, files, numbers and activity that the member can see.         |
| `write`   | Create and change drafts, ideas, projects, tasks, writing skills and files. Nothing of this is visible on the site. |
| `publish` | Change what the public sees: show, schedule and hide posts, change or delete visible posts, send social posts.      |
| `docs`    | Read the docs and tables of the team, and together with `write` write, move, delete and comment on them.            |

A tool never reaches a doc that a member keeps for themselves, also not with a token of that member. The text from before
a tool's change stays in the doc's versions, and a deleted doc can be brought back for 30 days. Tools connected before
there were docs do not have the scope `docs`. The steps that create a connection offer it chosen to whoever works with docs,
and it can be left out there and again when the tool signs in. An access token, and a tool that connects without a
connection, get it only when somebody chooses it.

Without `publish`, or while "Allow publishing" is off, a social post that a tool puts in the queue waits for a person's
approval. No tool can sign people in, change roles, members or settings, connect accounts or GitHub, or read a stored key.

The Activity page names the tool on every entry it caused, for example "Claude, over MCP".

## Connections

A connection belongs to one member. It has a name, scopes, the apps it may reach, an end date if you want one, and its own
code in the address: `https://studio.example.com/mcp/<code>`. **Create a connection** on the page MCP asks for these in
steps and then shows the line to copy.

The code is not a password. A tool that uses it still has to be signed in by the member it belongs to; for anyone else the
sign-in is refused. Access that was given at one address works at that address only, and at `/api/v1`.

**Making them for others.** The permission **Manage connections** (Owner and Admin have it, an Owner can change that on the
Roles page) lets a member

- create connections for people they choose or for everyone with a role, each person with a code of their own (100 at once,
  20 live ones per person);
- see, change, pause and end everyone's connections, and end their access tokens and older apps. Those of an Owner only an
  Owner can touch.

Choosing a role makes one for each person who has it at that moment. Someone who gets the role later needs their own. The
Studio sends no message: give each person their line, or tell them to open their own page MCP, where it is shown too.

**Creating your own** depends on the setting "Who may create their own connection". One that a manager made for you works
whatever that setting says, except while it is "Nobody". You can always end it, but not change or resume it.

| State   | What a tool gets                                                       |
| ------- | ---------------------------------------------------------------------- |
| Paused  | 403 `connection_paused` until it is resumed. The tool stays signed in. |
| Ended   | 401, for good. The code never works again.                             |
| Changed | Less applies to the next call. For more, see below.                    |

**Giving a tool more, for example docs and tables.** Press **Change** next to your connection and choose what it may do. For
every tool that is signed in and lacks it, a second choice appears below, such as "Also give “Docs” to Claude Code, signed in
already". With that the tool has it from its next call on, and Activity says so. Start a new chat in it, because most tools
read the list of what they can do only once. Without that choice, and always for a connection of somebody else, the tool signs
in again and its member allows it. `studio_info` tells a tool what it was not given and what to say to its member.

## Connect an AI tool

The page MCP shows the steps of each tool with the address of the connection. They are kept in
`apps/web/src/lib/ai-tools.ts`. `https://studio.example.com/mcp/<code>` stands for that address here.

These run on your computer, so they also work with a Studio on `localhost`:

| Tool        | How                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| Claude Code | `claude mcp add --transport http pressizo <address>`, then `/mcp` in Claude Code                              |
| Codex       | `codex mcp add pressizo --url <address>`. It opens the browser to sign in; if not: `codex mcp login pressizo` |
| Grok Build  | `grok mcp add --transport http pressizo <address>`, then `grok mcp login pressizo`                            |
| Gemini CLI  | `gemini mcp add --scope user --transport http pressizo <address>`, then `/mcp auth pressizo` in it            |
| Cursor      | `{"mcpServers":{"pressizo":{"url":"<address>"}}}` in `~/.cursor/mcp.json`                                     |
| VS Code     | **MCP: Add Server** in the Command Palette, HTTP, the address                                                 |
| Antigravity | Plugins, Installed, MCP Servers, **Add MCP Server**, Custom, the address, **Add**, **Authenticate**           |
| Raycast     | **Install MCP Server**, HTTP, the address. Needs Raycast Pro                                                  |

These connect from their maker's servers, so the Studio needs a public address with https:

| Tool          | How                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| Claude apps   | Settings, Connectors, add a custom connector, the address                                               |
| ChatGPT       | chatgpt.com/plugins, plus button, **Add custom MCP server**, the address, OAuth, **Create as a plugin** |
| Grok          | grok.com/connectors, **New Connector**, Custom, the address                                             |
| Muse          | Ask in a chat: "Help me connect the Pressizo MCP server at `<address>` using OAuth 2.0"                 |
| Perplexity    | Plugins, **Add custom**, **Add MCP connector**, Remote, the address, OAuth, Streamable HTTP             |
| Manus         | Settings, Connectors, **Create**, Custom MCP, HTTP, the address                                         |
| Notion agents | Turn on custom MCP servers in Settings, Connections, Manage. Then add one in the agent's settings       |

**Any other MCP client** can connect with the address when it speaks Streamable HTTP and signs in with OAuth, PKCE (S256)
and no client secret. It introduces itself with a metadata document or registers at `/oauth/register`. A client whose
document prefers a signed key, as ChatGPT's does, is accepted when the document also lists `none`.

**What was tried**: on 23 December 2026 Claude Code 2.1.352 was connected to a Studio on `http://localhost:3100` with the
command of step 1 and nothing else.

| Step                               | Result                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| `claude mcp add ...`               | "Needs authentication": it had found the sign-in from the address                            |
| `claude mcp login pressizo`        | The Studio asked "Allow “Claude Code” to use your Studio?"; read and write were allowed      |
| "List the apps" and "Create draft" | Both worked. The new post was hidden                                                         |
| Activity                           | `tools.app_connected`, `tools.app_first_used`, `post.created`, the last two with Claude Code |
| `claude mcp logout pressizo`       | The Studio ended the access as well (`tools.app_ended`)                                      |

That was the address without a code. It still works for tools that were connected with it, and for a member who may create
their own connection. The page shows such tools as "Apps connected without a code".

What was tried, on 27 December 2026:

- **Signed in to a Studio on localhost:** Codex 0.180.0 and Grok Build 1.0.116, with their real command line programs. Both came back with a working entry.
- **Command only, without signing in:** Gemini CLI. It accepts the line and stores the entry.
- **Not tried with a Studio:** ChatGPT, Grok, Muse, Antigravity, Cursor, Manus, Notion agents, Perplexity, Raycast and VS Code. Their steps follow what the makers publish, and for Muse, Manus, Notion and Raycast what Buffer publishes for its own MCP server. ChatGPT's way of introducing itself is covered by `oauth.int.test.ts`.

## Scripts

Make an access token on the page API, under **Scripts**. It is shown once, ends on the day you choose (a year at most) and can be ended
there at any time.

```bash
curl -H "Authorization: Bearer $STUDIO_TOKEN" https://studio.example.com/api/v1/posts
```

MCP clients that cannot open a browser take the same token as a fixed header:
`claude mcp add --transport http pressizo https://studio.example.com/mcp --header "Authorization: Bearer $STUDIO_TOKEN"`.

## Rules for every call

- **Input.** A `GET` or `DELETE` takes its fields from the address, everything else a JSON object. Unknown fields are refused.
- **Times** without a zone are read in the workspace's time zone. Times in answers are UTC.
- **Plan dates.** An idea can be planned for this month or a later one, not for a month or a day that has passed in the
  workspace's time zone. The answer is then `planned_past` and nothing is saved. An idea that already has a date in the
  past keeps it when you change something else.
- **Lists** return at most 100 items and `nextCursor`. Send it as `cursor` for the next page; `null` means there is no more.
- **Revisions.** An item that can be changed has a `revision`. Send back the one you read. When someone changed the item
  since, the answer is `conflict` and nothing is changed: read it again.
- **Repeats.** Send your own key with a change (`Idempotency-Key`, or `repeatKey` over MCP). When you got no answer, send the
  same call with the same key again: within 24 hours you get the first answer, and nothing happens twice.
- **Limits.** 120 calls a minute per token or app, 30 of them changes. The answer 429 says in `Retry-After` how long to wait.

Every failure has the same shape. Over MCP the tool answers with the same JSON as an error result.

```json
{
  "error": {
    "code": "invalid_input",
    "message": "title: Required",
    "requestId": "1f0c9a52",
    "problems": [{ "field": "title", "message": "Required" }]
  }
}
```

| Status | Codes                                                                                                                                             | Meaning                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 400    | `invalid_input` and the codes of a rule                                                                                                           | The input is wrong. `problems` names the fields.                                                                               |
| 401    | `signed_out`                                                                                                                                      | No token, or one that has ended. The header `WWW-Authenticate` leads to the sign-in.                                           |
| 403    | `tools_off`, `tools_owners_only`, `tools_not_chosen`, `connection_paused`, `tools_read_only`, `publishing_off`, `insufficient_scope`, `forbidden` | Not allowed. The message names the setting, scope or permission.                                                               |
| 404    | `not_found`                                                                                                                                       | It does not exist, or the member cannot see it.                                                                                |
| 409    | `conflict`, `in_progress`, `repeat_key_reused`, `in_review`                                                                                       | Changed meanwhile, the first call still runs, the key was used for something else, or the post waits for review and is locked. |
| 429    | `rate_limited`                                                                                                                                    | Too many calls.                                                                                                                |

Within version 1 no field is removed and none changes its meaning. New fields and operations can come at any time.

## Operations

<!-- prettier-ignore-start -->
<!-- operations: written from the catalogue -->

### The Studio itself

#### `studio_info`

`GET /api/v1/me`, scope `read`, for every member.

The member this tool acts for, what the tool may do, the apps it reaches and the workspace time zone. Call it first: other calls need an app's short name and times in this time zone.

#### `needs_attention`

`GET /api/v1/attention`, scope `read`, for every member.

What the member has to deal with, the same list as on Home: posts waiting for approval, failures, failing backups, website keys that end soon or are over their limit, accounts to reconnect, posts sent back, and what goes out in the next 24 hours. When nothing waits, `next` holds what is scheduled next.

#### `get_numbers`

`GET /api/v1/numbers`, scope `read`, permission `workspace.analytics`.

How much was published, failed and planned in the last 7, 30 or 90 days, next to the period before, in total, per app and per network, and how the social posts did. A number a network does not give is null.

| Field | Type | What it is |
| --- | --- | --- |
| `days` (optional) | number | The period: 7, 30 or 90 days. |
| `app` (optional) | string | Only this app. Leave it out for all. |

#### `list_activity`

`GET /api/v1/activity`, scope `read`, permission `workspace.activity`.

Who did what in the Studio, newest first. Entries of connected tools name the tool. Members who are limited to some apps see only entries of those apps.

| Field | Type | What it is |
| --- | --- | --- |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |
| `app` (optional) | string | Only entries of this app. |
| `action` (optional) | string | Only this action code, such as post.made_visible. |
| `memberId` (optional) | string | Only entries of this member. |
| `from` (optional) | string | The first day, as 2027-01-31 in the workspace time zone. |
| `to` (optional) | string | The last day, as 2027-01-31 in the workspace time zone. |

#### `switch_app`

`PATCH /api/v1/apps/{slug}`, scope `write`, permission `workspace.apps`.

Turns the blog, social posting or the names of authors on or off for one app in the Studio. Posts that are already on the site stay there.

| Field | Type | What it is |
| --- | --- | --- |
| `slug` | string | The app's short name (slug), as studio_info lists it. |
| `blog` (optional) | boolean | true turns the blog on for this app, false turns it off. |
| `social` (optional) | boolean | true turns social posting on for this app, false turns it off. |
| `authors` (optional) | boolean | true gives websites the author's name with a post. |

#### `list_app_terms`

`GET /api/v1/apps/{slug}/terms`, scope `read`, permission `blog.categories`.

Lists the categories and the tags that were set up for one app in the Studio, by name. Posts do not have to use them.

| Field | Type | What it is |
| --- | --- | --- |
| `slug` | string | The app's short name (slug), as studio_info lists it. |

#### `add_app_term`

`POST /api/v1/apps/{slug}/terms`, scope `write`, permission `blog.categories`.

Adds one category or one tag to the list of an app. Posts are not changed.

| Field | Type | What it is |
| --- | --- | --- |
| `slug` | string | The app's short name (slug), as studio_info lists it. |
| `kind` | `category`, `tag` | Whether it is a category or a tag. |
| `name` | string | The name. At most 40 characters and no comma. The same name in other capitals counts as the same. |

#### `rename_app_term`

`PATCH /api/v1/apps/{slug}/terms/{id}`, scope `write`, permission `blog.categories`.

Gives one category or one tag in the list of an app another name. Posts that are already written keep the old word.

| Field | Type | What it is |
| --- | --- | --- |
| `slug` | string | The app's short name (slug), as studio_info lists it. |
| `id` | string | The ID of the category or tag. |
| `name` | string | The name. At most 40 characters and no comma. The same name in other capitals counts as the same. |

#### `remove_app_term`

`DELETE /api/v1/apps/{slug}/terms/{id}`, scope `write`, permission `blog.categories`. It removes or replaces something.

Takes one category or one tag out of the list of an app. Posts that are already written keep the word.

| Field | Type | What it is |
| --- | --- | --- |
| `slug` | string | The app's short name (slug), as studio_info lists it. |
| `id` | string | The ID of the category or tag. |

### Blog

#### `list_posts`

`GET /api/v1/posts`, scope `read`, permission `blog.view`.

Blog posts of the apps this tool reaches, newest first, without their text. Only apps whose blog is on. Read one with get_post.

| Field | Type | What it is |
| --- | --- | --- |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |
| `app` (optional) | string | Only posts on this app's website, as their main one or another. |
| `status` (optional) | `hidden`, `in_review`, `scheduled`, `visible`, `failed` | hidden: a draft. in_review, scheduled, visible: on the site. failed: a planned publish did not work. |
| `author` (optional) | string | Only posts of this author, by the full name. |
| `search` (optional) | string | Part of the title or address. |

#### `get_post`

`GET /api/v1/posts/{id}`, scope `read`, permission `blog.view`.

One post with its text as the editor shows it: the unsaved draft when there is one, else the saved post. Send `revision` back with every change.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |

#### `get_post_history`

`GET /api/v1/posts/{id}/history`, scope `read`, permission `blog.view`.

The last 30 saved versions of a post, newest first, from the site's repository. With `version` the answer also holds the whole file of that version, to compare it or before restore_post_version.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `version` (optional) | string | The version's ID from get_post_history. |

#### `create_post`

`POST /api/v1/posts`, scope `write`, permission `blog.write`.

Starts a hidden post for one app with a title; its address is made from the title. Send the text and the other fields along, or write them later with update_post_draft.

| Field | Type | What it is |
| --- | --- | --- |
| `app` | string | The app's short name (slug), as studio_info lists it. |
| `title` | string | The title. |
| `date` (optional) | string | The date shown on the site, as 2027-01-31. Today when left out. |
| `slug` (optional) | string | The last part of the address: small letters, digits and hyphens. |
| `description` (optional) | string | One or two sentences. studio_info says how long the site allows it to be. |
| `cover` (optional) | string | The cover image: the blogAddress of a file, from upload_image or get_file. Empty removes it. |
| `coverAlt` (optional) | string | What the cover image shows, for people who cannot see it. |
| `seoTitle` (optional) | string | A title for search engines. Sent to the site when its setup has a field for it. |
| `canonicalUrl` (optional) | string | The address of the original, when the text appeared elsewhere first. Sent to the site when its setup has a field for it. |
| `focusKeyword` (optional) | string | The word or phrase the post should be found for. The SEO checks of the editor look for it; it stays in the Studio. Empty removes it. |
| `schemaMarkup` (optional) | string | Structured data for search engines, as JSON-LD: one object or a list, each with "@context": "https://schema.org" and "@type", such as FAQPage. It says only what the post says. Websites have article data of their own, so leave that out. Empty removes it. |
| `showContents` (optional) | boolean | true: websites get a table of contents before the first ## heading, with a link to each one. Do not write such a list into the text as well. |
| `tags` (optional) | list of string | Replaces all tags. Sent to the site when its setup has a field for it. |
| `category` (optional) | string | The category on its app's website. list_app_terms has those that were set up. Empty removes it. |
| `body` (optional) | string | The whole text in Markdown; it replaces the old text. Images use a file's blogAddress. Only a link that opens in a new tab or is nofollow, sponsored or UGC is a tag, with the parts of target and rel it needs: \<a href="https://example.com" target="_blank" rel="noopener nofollow sponsored ugc">text\</a>. |

#### `update_post_draft`

`PATCH /api/v1/posts/{id}`, scope `write`, permission `blog.write`.

Changes the fields you send and keeps the others. The change stays a draft in the Studio: the site and its repository are not touched until save_post. The answer lists what still has to be fixed.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `title` (optional) | string | The title, on one line. |
| `date` (optional) | string | The date shown on the site, as 2027-01-31. |
| `slug` (optional) | string | The last part of the address: small letters, digits and hyphens. |
| `description` (optional) | string | One or two sentences. studio_info says how long the site allows it to be. |
| `cover` (optional) | string | The cover image: the blogAddress of a file, from upload_image or get_file. Empty removes it. |
| `coverAlt` (optional) | string | What the cover image shows, for people who cannot see it. |
| `seoTitle` (optional) | string | A title for search engines. Sent to the site when its setup has a field for it. |
| `canonicalUrl` (optional) | string | The address of the original, when the text appeared elsewhere first. Sent to the site when its setup has a field for it. |
| `focusKeyword` (optional) | string | The word or phrase the post should be found for. The SEO checks of the editor look for it; it stays in the Studio. Empty removes it. |
| `schemaMarkup` (optional) | string | Structured data for search engines, as JSON-LD: one object or a list, each with "@context": "https://schema.org" and "@type", such as FAQPage. It says only what the post says. Websites have article data of their own, so leave that out. Empty removes it. |
| `showContents` (optional) | boolean | true: websites get a table of contents before the first ## heading, with a link to each one. Do not write such a list into the text as well. |
| `tags` (optional) | list of string | Replaces all tags. Sent to the site when its setup has a field for it. |
| `category` (optional) | string | The category on its app's website. list_app_terms has those that were set up. Empty removes it. |
| `body` (optional) | string | The whole text in Markdown; it replaces the old text. Images use a file's blogAddress. Only a link that opens in a new tab or is nofollow, sponsored or UGC is a tag, with the parts of target and rel it needs: \<a href="https://example.com" target="_blank" rel="noopener nofollow sponsored ugc">text\</a>. |
| `websites` (optional) | list of object | The other websites the post is on. Each entry has app, and may have slug, category, tags and date for that website. It replaces the list, so a website you leave out is taken off. What you leave out of an entry stays as it is; a new one starts with the post's address and date. Adding one works only while posts are kept in the Studio. |

#### `save_post`

`POST /api/v1/posts/{id}/save`, scope `write`, permission `blog.write`. The public can see the result.

Checks the draft against the site's rules and commits it, with its images, to the site's repository. A hidden post stays hidden. Saving a visible or scheduled post changes the site, so it needs the publish scope.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `minorEdit` (optional) | boolean | true: a published post keeps its updated date, as for a typo. Leave out for a change that readers should know of. |

#### `restore_post_version`

`POST /api/v1/posts/{id}/restore`, scope `write`, permission `blog.write`. The public can see the result.

Makes the post equal to an older version, as a new commit. The unsaved draft is dropped. Needs the publish scope when the post is visible or scheduled, or when the older version was visible.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `version` | string | The version's ID from get_post_history. |

#### `delete_post`

`DELETE /api/v1/posts/{id}`, scope `write`, permission `blog.delete`. The public can see the result.

Deletes a post and removes its file from the site's repository with a commit. undelete_post brings it back. Needs the publish scope when the post is visible or scheduled.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |

#### `undelete_post`

`POST /api/v1/posts/{id}/undelete`, scope `write`, permission `blog.delete`. The public can see the result.

Brings a deleted post back as it was. Needs the publish scope when it was visible, because it then returns to the site.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |

#### `send_post_for_review`

`POST /api/v1/posts/{id}/send-for-review`, scope `write`, permission `blog.write`.

Saves the draft to the site's repository as a hidden post and asks the members who may publish to look at it.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |

#### `take_post_back`

`POST /api/v1/posts/{id}/take-back`, scope `write`, permission `blog.write`.

Ends the review of a post that was sent for it, so its author can go on writing. The members who may publish see it no longer.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |

#### `move_post_to_app`

`POST /api/v1/posts/{id}/move`, scope `write`, permission `blog.write`. The public can see the result.

Moves a saved post with its pictures to another app, as one commit. When the post is on that website already, the two swap. A post that was never saved gets its app with update_post_draft. Needs the publish scope when the post is visible or scheduled.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `app` | string | The short name of the app it moves to. |

#### `list_post_authors`

`GET /api/v1/posts/{id}/authors`, scope `read`, permission `blog.publish`.

The members who may write for the website of a post, with the IDs set_post_author takes.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |

#### `set_post_author`

`PUT /api/v1/posts/{id}/author`, scope `publish`, permission `blog.publish`. The public can see the result.

Gives a post to another member, who then hears about its reviews. Where the app shows authors, readers see the name.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `authorId` | string | The ID of the member, from list_post_authors. |

#### `show_post`

`POST /api/v1/posts/{id}/show`, scope `publish`, permission `blog.publish`. The public can see the result.

Saves the draft and makes the post visible. The site shows it after its next deploy. Send the revision you read, so nobody's newer text goes out unread.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |

#### `hide_post`

`POST /api/v1/posts/{id}/hide`, scope `publish`, permission `blog.publish`. The public can see the result.

Takes a visible post off the site. It leaves the site after its next deploy.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |

#### `schedule_post`

`POST /api/v1/posts/{id}/schedule`, scope `publish`, permission `blog.publish`. The public can see the result.

Saves the draft now and makes the post visible at a time in the workspace time zone, which studio_info gives.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `at` | string | The local time in the workspace time zone, as 2027-01-31T09:00. |

#### `cancel_post_schedule`

`POST /api/v1/posts/{id}/cancel-schedule`, scope `publish`, permission `blog.publish`.

The scheduled post stays hidden and goes back to the drafts.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |

#### `approve_post`

`POST /api/v1/posts/{id}/approve`, scope `publish`, permission `blog.publish`.

Accepts a post that waits for review and tells its author. It stays hidden until show_post or schedule_post.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |

#### `send_post_back`

`POST /api/v1/posts/{id}/send-back`, scope `publish`, permission `blog.publish`.

Returns a post that waits for review, with a note that says what has to change.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the post. |
| `note` | string | What has to change. The author reads it in the editor and by email. |

### Social posts

#### `list_social_posts`

`GET /api/v1/social-posts`, scope `read`, permission `social.draft`.

Social posts with their state, newest first, and for each account whether it went out, its address on the network and why it failed. Drafts are included. Read one with read_social_post for its full text.

| Field | Type | What it is |
| --- | --- | --- |
| `status` (optional) | `draft`, `waiting_approval`, `queued`, `publishing`, `published`, `partly_failed`, `failed`, `missed` | Only posts in this state. |
| `app` (optional) | string | Only posts to accounts of this app. |
| `network` (optional) | `x`, `linkedin`, `bluesky`, `facebook`, `instagram`, `threads`, `youtube` | Only posts to accounts on this network. |
| `search` (optional) | string | Only posts with these words in the main text. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `read_social_post`

`GET /api/v1/social-posts/{id}`, scope `read`, permission `social.draft`.

One social post: text, versions per network, files, accounts, what a network would refuse, and for each account whether it was sent.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |

#### `check_social_post`

`POST /api/v1/social-posts/check`, scope `read`, permission `social.draft`.

Checks a text with its files against the rules of the chosen accounts' networks: length, media, titles. Nothing is saved.

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The text. Each network has its own limit: check_social_post. |
| `accountIds` | list of string | IDs of the social accounts to post to, from list_social_accounts. |
| `link` (optional) | string or null | A web address to share with the post, or null for none. |
| `firstComment` (optional) | string or null | A comment each account adds under its own post right after it is published, or null for none. Networks this Studio may not comment on get the post without it. |
| `shortLinks` (optional) | boolean | Send the link, and addresses in the first comment, as short links of this Studio that count clicks. |
| `fileIds` (optional) | list of string | IDs of images or a video from Files, in the order they are shown. |
| `versions` (optional) | object | Own versions per network. A network without one gets the main text. |

#### `create_social_post`

`POST /api/v1/social-posts`, scope `write`, permission `social.draft`.

Saves a draft. Nothing is sent. The answer names what a network would refuse. Then use queue_social_post.

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The text. Each network has its own limit: check_social_post. |
| `accountIds` (optional) | list of string | IDs of the social accounts to post to, from list_social_accounts. |
| `link` (optional) | string or null | A web address to share with the post, or null for none. |
| `firstComment` (optional) | string or null | A comment each account adds under its own post right after it is published, or null for none. Networks this Studio may not comment on get the post without it. |
| `shortLinks` (optional) | boolean | Send the link, and addresses in the first comment, as short links of this Studio that count clicks. |
| `fileIds` (optional) | list of string | IDs of images or a video from Files, in the order they are shown. |
| `versions` (optional) | object | Own versions per network. A network without one gets the main text. |

#### `update_social_post`

`PATCH /api/v1/social-posts/{id}`, scope `write`, permission `social.draft`. It removes or replaces something.

Changes the given fields of a draft and leaves the others. Only drafts can be changed: use social_post_to_drafts first for one in the queue.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `text` (optional) | string | The text. Each network has its own limit: check_social_post. |
| `accountIds` (optional) | list of string | Replaces the chosen accounts. |
| `link` (optional) | string or null | A web address to share with the post, or null for none. |
| `firstComment` (optional) | string or null | A comment each account adds under its own post right after it is published, or null for none. Networks this Studio may not comment on get the post without it. |
| `shortLinks` (optional) | boolean | Send the link, and addresses in the first comment, as short links of this Studio that count clicks. |
| `fileIds` (optional) | list of string | Replaces the attached files, in this order. |
| `versions` (optional) | object | Replaces all versions per network. |

#### `queue_social_post`

`POST /api/v1/social-posts/{id}/queue`, scope `write`, permission `social.draft`. The public can see the result.

Schedules a draft for a time or the next free posting time. Without the publish scope, or when the member may not schedule, it waits for approval instead: see status and message. To send at once use send_social_post_now.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |
| `at` (optional) | string | Clock time in the Studio's time zone, for example 2027-01-31T09:00. |
| `nextFreeSlot` (optional) | `true` | Instead of a time: the next posting time that is free on every account of the post. |

#### `send_social_post_now`

`POST /api/v1/social-posts/{id}/send-now`, scope `publish`, permission `social.schedule`. The public can see the result.

Sends a draft, a scheduled or a missed post to its accounts at once. A post that waits for approval has to be approved first.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |

#### `social_post_to_drafts`

`POST /api/v1/social-posts/{id}/to-drafts`, scope `write`, permission `social.draft`.

Takes a waiting, scheduled or missed post out of the queue, so it can be changed. It is not sent.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |

#### `approve_social_post`

`POST /api/v1/social-posts/{id}/approve`, scope `publish`, permission `social.approve`. The public can see the result.

Approves a waiting post into the queue. Give a time when its own has passed or it has none; the author is told.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |
| `at` (optional) | string | Clock time in the Studio's time zone, for example 2027-01-31T09:00. |

#### `send_back_social_post`

`POST /api/v1/social-posts/{id}/send-back`, scope `publish`, permission `social.approve`.

Returns a waiting post to its author's drafts with a note that says what to change.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |
| `note` | string | What the author should change. |

#### `move_social_post`

`POST /api/v1/social-posts/{id}/move`, scope `publish`, permission `social.draft`. The public can see the result.

Gives a waiting, scheduled or missed post another time, or the next free posting time. A waiting post keeps waiting for approval.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |
| `at` (optional) | string | Clock time in the Studio's time zone, for example 2027-01-31T09:00. |
| `nextFreeSlot` (optional) | `true` | Instead of a time: the next posting time that is free on every account of the post. |

#### `retry_social_post`

`POST /api/v1/social-posts/{id}/retry`, scope `publish`, permission `social.schedule`. The public can see the result.

Sends a post again to the accounts where it failed, and only to them. Accounts that have it are not touched.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |
| `accountId` (optional) | string | The ID of one account, to retry only that one. |

#### `duplicate_social_post`

`POST /api/v1/social-posts/{id}/duplicate`, scope `write`, permission `social.draft`.

Makes a new draft from any post, also one that was sent. The time, the results and the approval stay with the first one.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |

#### `delete_social_draft`

`DELETE /api/v1/social-posts/{id}`, scope `write`, permission `social.draft`. It removes or replaces something.

Deletes a draft for good. A post in the queue goes back to drafts first, one that was sent stays.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |

#### `close_client_page`

`DELETE /api/v1/social-posts/{id}/client-page`, scope `write`, permission `social.draft`. It removes or replaces something.

Ends the page that shows a post to a client, at once. A new one is made in the Studio, which shows its address once.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social post. |

### Ideas and writing skills

#### `list_calendar`

`GET /api/v1/calendar`, scope `read`, permission `blog.view` or `social.draft` or `social.schedule` or `social.approve` or `social.accounts`.

Blog and social posts with a day, in time order: scheduled, waiting, published and failed ones. Drafts have no day. At most 100 days at once.

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string | The first day, in the Studio's time zone, for example 2027-01-01. |
| `to` | string | The last day, included. |
| `app` (optional) | string | Only this app. |
| `network` (optional) | `x`, `linkedin`, `bluesky`, `facebook`, `instagram`, `threads`, `youtube` | Only social posts to this network. |
| `status` (optional) | `scheduled`, `published`, `waiting`, `failed` | Only posts in this state. |
| `also` (optional) | list of `rows`, `tasks` | What to add to the posts. rows: the rows of tables in Docs that show in the Calendar. At most 1,000 of them. They need the scope docs, and a filter leaves them out. tasks: the tasks of projects on the day they are due, at most 1,000. A filter for a network or a state leaves them out. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `list_ideas`

`GET /api/v1/ideas`, scope `read`, permission `social.draft` or `blog.write`.

The ideas of the content plan with their full text, newest first.

| Field | Type | What it is |
| --- | --- | --- |
| `app` (optional) | string | Only ideas for this app. |
| `topic` (optional) | string | Only ideas with this topic tag. |
| `kind` (optional) | `blog`, `social` | Only ideas for the blog, or for social posts. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `create_idea`

`POST /api/v1/ideas`, scope `write`, permission `social.draft` or `blog.write`.

Adds an idea to the content plan. It is for the blog and social posts unless you say otherwise.

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The idea. Bold, italic, links, lists and quotes work in Markdown. |
| `kind` (optional) | `blog`, `social`, `both` | For the blog, for social posts, or for both. |
| `app` (optional) | string or null | The app it is for, or null for every app. |
| `topics` (optional) | list of string | Topic tags. |
| `plannedFor` (optional) | string or null | 2027-03 for some time that month, 2027-03-14 for that day, null for no date yet. A month or day that has passed is refused. |
| `writingSkillId` (optional) | string or null | The ID of the writing skill to draft it with, or null for none. |

#### `update_idea`

`PATCH /api/v1/ideas/{id}`, scope `write`, permission `social.draft` or `blog.write`. It removes or replaces something.

Changes the given fields of an idea and leaves the others.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the idea. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `text` (optional) | string | The idea. Bold, italic, links, lists and quotes work in Markdown. |
| `kind` (optional) | `blog`, `social`, `both` | For the blog, for social posts, or for both. |
| `app` (optional) | string or null | The app it is for, or null for every app. |
| `topics` (optional) | list of string | Topic tags. |
| `plannedFor` (optional) | string or null | 2027-03 for some time that month, 2027-03-14 for that day, null for no date yet. A month or day that has passed is refused. |
| `writingSkillId` (optional) | string or null | The ID of the writing skill to draft it with, or null for none. |

#### `delete_idea`

`DELETE /api/v1/ideas/{id}`, scope `write`, permission `social.draft` or `blog.write`. It removes or replaces something.

Deletes an idea for good. Posts made from it stay.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the idea. |

#### `idea_to_blog_draft`

`POST /api/v1/ideas/{id}/to-post`, scope `write`, permission `blog.write`.

Makes a hidden blog post from an idea that has an app, with your title and text or with the idea's own. An idea that already has a post answers with that one and changes nothing.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the idea. |
| `draft` (optional) | object | The written post. Without it the idea's own text becomes the first draft. |

#### `idea_to_social_draft`

`POST /api/v1/ideas/{id}/to-social-post`, scope `write`, permission `social.draft`.

Makes a draft social post from an idea, with your text and accounts or with the idea's own text. An idea that already has one answers with that one and changes nothing. Nothing is sent.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the idea. |
| `draft` (optional) | object | The written post. Without it the idea's own text is used, without accounts. |

#### `list_writing_skills`

`GET /api/v1/writing-skills`, scope `read`, permission `social.draft` or `blog.write`.

The writing skills with their instructions, oldest first. Follow the one that fits before you write for an app.

| Field | Type | What it is |
| --- | --- | --- |
| `app` (optional) | string | Only skills for this app and those for every app. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `create_writing_skill`

`POST /api/v1/writing-skills`, scope `write`, permission `social.draft` or `blog.write`.

Saves instructions for writing posts, for the blog, social posts or both.

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | A short name, used once. |
| `instructions` | string | What a writer or an AI should follow: tone, structure, words. |
| `kind` (optional) | `blog`, `social`, `both` | For the blog, for social posts, or for both. |
| `app` (optional) | string or null | The app it is for, or null for every app. |

#### `update_writing_skill`

`PATCH /api/v1/writing-skills/{id}`, scope `write`, permission `social.draft` or `blog.write`. It removes or replaces something.

Changes the given fields of a writing skill and leaves the others.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the writing skill. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `name` (optional) | string | A short name, used once. |
| `instructions` (optional) | string | What a writer or an AI should follow: tone, structure, words. |
| `kind` (optional) | `blog`, `social`, `both` | For the blog, for social posts, or for both. |
| `app` (optional) | string or null | The app it is for, or null for every app. |

#### `delete_writing_skill`

`DELETE /api/v1/writing-skills/{id}`, scope `write`, permission `social.draft` or `blog.write`. It removes or replaces something.

Deletes a writing skill for good. Ideas that used it stay, without a skill.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the writing skill. |

### Docs

#### `write_idea_brief`

`POST /api/v1/ideas/{id}/brief`, scopes `docs` and `write`, permission `marketing.docs`.

Makes a doc for an idea from the template for briefs, with the words of the idea on top. An idea that already has one answers with that one and changes nothing. add_to_doc and update_doc fill it.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the idea. |

#### `list_docs`

`GET /api/v1/docs`, scope `docs`, permission `marketing.docs`.

The docs without their text, newest first. A doc can stand inside another one: parentId names it. A table is a doc too, and so is each of its rows: rows are only found with search, list_table_rows has them all. With search the best matches come first, at most 50 and without further pages. With inside they come in the order of the page.

| Field | Type | What it is |
| --- | --- | --- |
| `search` (optional) | string | Only docs with these words in the title or the text. |
| `inside` (optional) | `top` or string | Only docs that stand directly in this one, by its ID, or at the top. |
| `tables` (optional) | boolean | true: only tables. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `get_doc`

`GET /api/v1/docs/{id}`, scope `docs`, permission `marketing.docs`.

One doc with its whole text in Markdown. For a row of a table row has its values too. Links to /docs/ID, /posts/ID and /compose?post=ID lead to other docs and posts of the Studio, which you can read by their ID. A picture is a file: get_file has more about it.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |

#### `create_doc`

`POST /api/v1/docs`, scopes `docs` and `write`, permission `marketing.docs`.

Adds a doc that everybody who works with docs can open, at the top or inside another doc. It starts with your text, from a template or empty.

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | The title, at most 200 characters. |
| `text` (optional) | string | The text, in Markdown: headings, bold, links, lists, to-dos as - [ ], quotes and tables. The title is not part of it. Beyond usual Markdown: [@Name]\(person:ID) mentions a member and tells them, [@Title]\(/docs/ID) and [@Title]\(/posts/ID) mention a doc or a post, [@Date]\(day:2027-03-14) a day. A link to /docs/ID, /posts/ID or /compose?post=ID that stands alone in a paragraph is a card, and [Ideas]\(/plan?app=SLUG&month=2027-03&topic=TOPIC) alone lists ideas of the content plan. A link to /docs/TABLE_ID?view=first alone shows a table with its rows, with VIEW_ID in place of first in that view. A quote that begins with [!NOTE] is a note. \<details>, \<summary>Title\</summary>, an empty line, the text, an empty line and \</details> make a toggle. ![description]\(/api/media/FILE_ID/file) shows a picture of Files. |
| `template` (optional) | string | A template to start from instead of a text. |
| `parentId` (optional) | string or null | The ID of the doc it goes into, or null for the top. |

#### `update_doc`

`PATCH /api/v1/docs/{id}`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Gives a doc another title, another text or both. The text replaces the whole one, so read it first and send all of it back with your change. Paragraphs you leave as they are keep their comments, and the text from before stays as a version. To only add something use add_to_doc.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `title` (optional) | string | The title, at most 200 characters. |
| `text` (optional) | string | The text, in Markdown: headings, bold, links, lists, to-dos as - [ ], quotes and tables. The title is not part of it. It has the same signs as in create_doc. |

#### `add_to_doc`

`POST /api/v1/docs/{id}/add`, scopes `docs` and `write`, permission `marketing.docs`.

Puts text at the end of a doc and leaves the rest as it is. It works while people are writing in the doc.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `text` | string | The text, in Markdown: headings, bold, links, lists, to-dos as - [ ], quotes and tables. The title is not part of it. It has the same signs as in create_doc. |

#### `move_doc`

`POST /api/v1/docs/{id}/move`, scopes `docs` and `write`, permission `marketing.docs`.

Puts a doc, with everything inside it, into another doc or to the top, and in front of one of the docs there or at the end.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `parentId` | string or null | The ID of the doc it goes into, or null for the top. |
| `before` (optional) | string | The ID of the doc it goes in front of. At the end without it. |
| `share` (optional) | boolean | true when a doc that only the member sees goes into one of the team, which then sees it. |

#### `duplicate_doc`

`POST /api/v1/docs/{id}/duplicate`, scopes `docs` and `write`, permission `marketing.docs`.

Makes a second doc with the same text right after the first. Docs inside it are not copied. Of a table the columns and views are copied, without the rows, and of a row its values too.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |

#### `pin_doc`

`PUT /api/v1/docs/{id}/pin`, scopes `docs` and `write`, permission `marketing.docs`.

Pins a doc to the top of this member's own list of docs, or takes it from there.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `pinned` | boolean | false: takes it from there. |

#### `lock_doc`

`PUT /api/v1/docs/{id}/lock`, scopes `docs` and `write`, permission `marketing.manage`.

Locks a doc so that nobody can change its text, or opens it again. Comments still work.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `locked` | boolean | false: opens it again. |

#### `delete_doc`

`DELETE /api/v1/docs/{id}`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Deletes a doc with everything inside it: a table with its rows, or a row of a table. undelete_doc brings it back for 30 days. Refused while it or a doc inside it is locked.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |

#### `list_deleted_docs`

`GET /api/v1/deleted-docs`, scope `docs`, permission `marketing.docs`.

The docs that were deleted in the last 30 days and can be brought back, the last deleted first.

| Field | Type | What it is |
| --- | --- | --- |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `undelete_doc`

`POST /api/v1/deleted-docs/{id}/undelete`, scopes `docs` and `write`, permission `marketing.docs`.

Brings a deleted doc back with everything that was inside it, where it stood, or at the top when that place is gone.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |

#### `list_doc_comments`

`GET /api/v1/docs/{id}/comments`, scope `docs`, permission `marketing.docs`.

The comments on a doc with their answers, oldest first, also the settled ones.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `comment_on_doc`

`POST /api/v1/docs/{id}/comments`, scopes `docs` and `write`, permission `marketing.docs`.

Writes a comment on a paragraph of a doc, on the whole doc, or as an answer to a comment. The people concerned are told. It works on a locked doc too.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `text` | string | The comment, as plain text. |
| `words` (optional) | string | Some words of the paragraph it is about, as they stand in the doc. Without them it is about the whole doc. |
| `answerTo` (optional) | string | The ID of the comment it answers. |

#### `settle_doc_comment`

`PATCH /api/v1/docs/{id}/comments/{commentId}`, scopes `docs` and `write`, permission `marketing.docs`.

Marks a comment with its answers as done, or opens it again. It stays readable either way.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `commentId` | string | The ID of the comment, not of an answer. |
| `settled` | boolean | false: opens it again. |

#### `delete_doc_comment`

`DELETE /api/v1/docs/{id}/comments/{commentId}`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Deletes a comment this member wrote, while nobody has answered it.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `commentId` | string | The ID of the comment. |

#### `list_doc_versions`

`GET /api/v1/docs/{id}/versions`, scope `docs`, permission `marketing.docs`.

The kept versions of a doc without their text, newest first, at most 50.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |

#### `read_doc_version`

`GET /api/v1/docs/{id}/versions/{versionId}`, scope `docs`, permission `marketing.docs`.

The text a doc had at a time, in Markdown, and the values it had as a row of a table.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `versionId` | string | The ID of the version. |

#### `restore_doc_version`

`POST /api/v1/docs/{id}/versions/{versionId}/restore`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Puts the text of a version back into the doc, and the values of a row back into its table. What was there before stays as a version.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `versionId` | string | The ID of the version. |

#### `list_doc_templates`

`GET /api/v1/doc-templates`, scope `docs`, permission `marketing.docs`.

The templates a doc can start from: those of the Studio and those the team kept.

#### `get_doc_template`

`GET /api/v1/doc-templates/{id}`, scope `docs`, permission `marketing.docs`.

The text of a template, in Markdown.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The template's ID, as list_doc_templates has it. Those of the Studio begin with studio:. |

#### `keep_doc_template`

`POST /api/v1/docs/{id}/template`, scopes `docs` and `write`, permission `marketing.docs`.

Keeps the text of a doc as a template for the team. A template with the same name is replaced; docs made from it stay as they are.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `name` | string | The template's name. |
| `share` (optional) | boolean | true when only the member sees the doc. Everybody who works with docs can read the template. |

#### `delete_doc_template`

`DELETE /api/v1/doc-templates/{id}`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Deletes a template that the team kept. Docs made from it stay as they are. Those of the Studio cannot be deleted.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The template's ID, as list_doc_templates has it. Those of the Studio begin with studio:. |

#### `list_doc_people`

`GET /api/v1/doc-people`, scope `docs`, permission `marketing.docs`.

The active members with the IDs that a mention needs. A mention of somebody who does not work with docs is only a name.

#### `doc_to_blog_draft`

`POST /api/v1/docs/{id}/to-post`, scopes `docs` and `write`, permission `blog.write`.

Makes a hidden blog post with the title and the text of a doc. The doc stays, and shows the post at its end. What a post cannot hold becomes something simpler, and the answer says what.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the doc. |
| `app` | string | The app's short name (slug), as studio_info lists it. |

### Tables in Docs

#### `get_table`

`GET /api/v1/tables/{id}`, scope `docs`, permission `marketing.docs`.

The columns and views of a table, without its rows. list_docs with tables finds tables, get_doc reads the text below one.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |

#### `list_table_rows`

`GET /api/v1/tables/{id}/rows`, scope `docs`, permission `marketing.docs`.

The rows of a table with their values. With view they are those of that view in its order, otherwise all of them as they were added. Your own filters and order take the place of the view's. A row is a doc: get_doc with its ID has the text on its page.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `view` (optional) | string | The view, by its name or its ID. |
| `search` (optional) | string | Only rows with these words in their name. |
| `filters` (optional) | list of object | Only rows that fit all of them. In a query each is a JSON object. |
| `orderBy` (optional) | string | The column that gives the order, by its name or its ID. |
| `descending` (optional) | boolean | true: the last, the latest or the largest first. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `create_table`

`POST /api/v1/tables`, scopes `docs` and `write`, permission `marketing.docs`.

Makes a table with its columns and first rows, at the top of Docs or inside a doc. To show it in the text of a doc, put a link to it alone in a paragraph there, as create_doc describes.

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | Its name, at most 200 characters. |
| `columns` (optional) | list of object | Its columns beside the name of a row, from the left. |
| `rows` (optional) | list of object | Its first rows, at most 100. add_table_rows adds more. |
| `parentId` (optional) | string or null | The ID of the doc it goes into, or null for the top. |

#### `add_table_rows`

`POST /api/v1/tables/{id}/rows`, scopes `docs` and `write`, permission `marketing.docs`.

Adds rows at the end of a table. Either all of them are added or none.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `rows` | list of object | The rows, at most 100. |

#### `change_table_rows`

`PATCH /api/v1/tables/{id}/rows`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Changes names and values of rows. What you do not send stays as it is. Either all of them are changed or none. update_doc changes the text on the page of a row, delete_doc deletes a row.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `rows` | list of object | The rows with what changes, at most 100. |

#### `link_table_rows`

`PUT /api/v1/tables/{id}/rows/{rowId}/links`, scopes `docs` and `write`, permission `marketing.docs`.

Links a row to rows of another table, or takes the links away, in a column of the kind rows. Both tables show it.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `rowId` | string | The ID of the row. |
| `column` | string | The column, by its name or its ID. |
| `rows` | list of string | The IDs of the rows of the other table. |
| `linked` | boolean | false: takes these links away. |

#### `add_table_column`

`POST /api/v1/tables/{id}/columns`, scopes `docs` and `write`, permission `marketing.docs`.

Adds a column in front of another one or at the end.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `name` | string | Its name. |
| `kind` | `text`, `number`, `choice`, `choices`, `person`, `date`, `tick`, `link`, `post`, `rows` | text, number, choice (one of a list), choices (several of a list), person (of the team), date, tick (yes or nothing), link (a website), post (a post of the Studio), rows (rows of another table). |
| `choices` (optional) | list of object | For choice and choices: the list, in its order. A choice without one starts with To do, In progress and Done. |
| `otherTable` (optional) | string | For rows: the ID of the other table. It gets a column too, with the rows of this one. |
| `before` (optional) | string | The column it goes in front of. At the end without it. |

#### `change_table_column`

`PATCH /api/v1/tables/{id}/columns/{column}`, scopes `docs` and `write`, permission `marketing.docs`.

Gives a column another name or another place. change_table_choices changes its list, turn_table_column its kind.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `column` | string | The column, by its name or its ID. |
| `name` (optional) | string | Its new name. |
| `before` (optional) | string or null | The column it goes in front of. null: to the end. |

#### `change_table_choices`

`PUT /api/v1/tables/{id}/columns/{column}/choices`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Replaces the list of a column of the kind choice or choices. Send all of it in its order. A choice you leave out is taken from the rows that have it. One with the name or the ID of a choice that is there keeps its rows.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `column` | string | The column, by its name or its ID. |
| `choices` | list of object | The whole list, in its order. |
| `loseValues` (optional) | boolean | true when values are lost that do not fit. Without it such a change is refused and says how many. |

#### `turn_table_column`

`POST /api/v1/tables/{id}/columns/{column}/kind`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Changes a column to another kind and keeps every value that fits. Words become a list of choices. person, post and rows cannot be chosen for this. restore_table_column takes it back for a day.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `column` | string | The column, by its name or its ID. |
| `kind` | `text`, `number`, `choice`, `choices`, `person`, `date`, `tick`, `link`, `post`, `rows` | text, number, choice (one of a list), choices (several of a list), person (of the team), date, tick (yes or nothing), link (a website), post (a post of the Studio), rows (rows of another table). |
| `loseValues` (optional) | boolean | true when values are lost that do not fit. Without it such a change is refused and says how many. |

#### `delete_table_column`

`DELETE /api/v1/tables/{id}/columns/{column}`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Deletes a column with its values, and takes it out of the views. A column of the kind rows goes from the other table too. restore_table_column brings it back for a day.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `column` | string | The column, by its name or its ID. |

#### `restore_table_column`

`POST /api/v1/tables/{id}/deleted-columns/{columnId}/restore`, scopes `docs` and `write`, permission `marketing.docs`.

Brings back a column that was deleted, or that was changed to another kind, with its values. It works for a day.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `columnId` | string | Its ID, from get_table or as the restoreId of the change. |

#### `add_table_view`

`POST /api/v1/tables/{id}/views`, scopes `docs` and `write`, permission `marketing.docs`.

Adds a way to look at a table that everybody then has. A board needs a column of the kind choice or person, a calendar one of the kind date.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `kind` | `table`, `board`, `calendar`, `list` | What it looks like. |
| `name` (optional) | string | Its name. Without one it is called by its kind. |
| `column` (optional) | string | What a board is grouped by, or the days of a calendar. Without it the first that fits. |
| `filters` (optional) | list of object | Only rows that fit all of them are shown. |
| `orderBy` (optional) | string | The column that gives the order, by its name or its ID. |
| `descending` (optional) | boolean | true: the last, the latest or the largest first. |
| `hidden` (optional) | list of string | The columns this view does not show, by their names. |

#### `change_table_view`

`PATCH /api/v1/tables/{id}/views/{view}`, scopes `docs` and `write`, permission `marketing.docs`.

Changes the name, the filters, the order, the hidden columns or the place of a view, for everybody. What you do not send stays as it is. Filters and hidden columns replace the ones before.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `view` | string | The view, by its name or its ID. |
| `name` (optional) | string | Its new name. |
| `column` (optional) | string | What a board is grouped by, or the days of a calendar. |
| `filters` (optional) | list of object | Only rows that fit all of them are shown. An empty list: all rows. |
| `orderBy` (optional) | string or null | The column that gives the order. null: as they were added. |
| `descending` (optional) | boolean | true: the last, the latest or the largest first. |
| `hidden` (optional) | list of string | The columns this view does not show, by their names. |
| `before` (optional) | string or null | The view it goes in front of. null: to the end. |

#### `delete_table_view`

`DELETE /api/v1/tables/{id}/views/{view}`, scopes `docs` and `write`, permission `marketing.docs`. It removes or replaces something.

Deletes a view for everybody. The rows and columns stay. The last view cannot be deleted.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `view` | string | The view, by its name or its ID. |

#### `show_table_in_calendar`

`PUT /api/v1/tables/{id}/calendar`, scopes `docs` and `write`, permission `marketing.docs`.

Puts the rows of a table on their days in the Calendar of the Studio, next to the posts, or takes them out of it. The same for everybody who can open the table.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The table's ID. It is the ID of its doc. |
| `column` | string or null | The column with the days, by its name or its ID. null: takes them out. |

### Projects and tasks

#### `list_projects`

`GET /api/v1/projects`, scope `read`, permission `marketing.tasks`.

The projects of the team with how many of their tasks are done and late, by name. Without archived, only the active ones.

| Field | Type | What it is |
| --- | --- | --- |
| `archived` (optional) | boolean | true: the archived ones instead. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `find_tasks`

`GET /api/v1/task-search`, scope `read`, permission `marketing.tasks`.

Projects with these words in their name, and tasks with them in their name or text, the open ones first and what was changed last first. Without words: what was changed last.

| Field | Type | What it is |
| --- | --- | --- |
| `words` (optional) | string | The words to look for. |
| `limit` (optional) | number | How many of each at most. 20 without it. |

#### `get_project`

`GET /api/v1/projects/{id}`, scope `read`, permission `marketing.tasks`.

One project with its states in their order and the people who can be given its tasks. list_project_tasks has the tasks.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the project. |

#### `create_project`

`POST /api/v1/projects`, scope `write`, permission `marketing.manage`.

Creates a project for a client or a goal. It begins with a set of states, or with names of your own.

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | The project's name: the client, or what it is for. |
| `app` (optional) | string or null | The app it belongs to, or null for the whole team. Members limited to other apps do not see it. |
| `states` (optional) | `simple`, `client`, `software` or list of string | simple: To do, In work, Done. client: To do, In work, With the client, Done. software: Ideas, Next, In work, Testing, Done. Or a list of names, the last one for what is done. Without it: simple. |

#### `update_project`

`PATCH /api/v1/projects/{id}`, scope `write`, permission `marketing.manage`. It removes or replaces something.

Changes a project's name, app or states, and leaves what is not sent. States are sent as a whole, in their new order. Tasks of a state that is left out move to the one before it.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the project. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `name` (optional) | string | The project's name: the client, or what it is for. |
| `app` (optional) | string or null | The app it belongs to, or null for the whole team. It decides who sees the project. |
| `states` (optional) | list of object | All states in their new order. The last one stays the one for what is done. |

#### `archive_project`

`PUT /api/v1/projects/{id}/archived`, scope `write`, permission `marketing.manage`.

Puts a finished project away. Its open tasks leave the lists of everybody and come back with it. Nothing is deleted.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the project. |
| `archived` | boolean | false: brings it back. |

#### `list_my_tasks`

`GET /api/v1/my-tasks`, scope `read`, permission `marketing.tasks`.

The open tasks of this member from every active project, by their day. A task that waits for another one is left out until two days before its own day.

| Field | Type | What it is |
| --- | --- | --- |
| `waiting` (optional) | boolean | true: also those that wait for another task. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `list_project_tasks`

`GET /api/v1/projects/{projectId}/tasks`, scope `read`, permission `marketing.tasks`.

The tasks of a project, the open ones first and by their day.

| Field | Type | What it is |
| --- | --- | --- |
| `projectId` | string | The ID of the project. |
| `done` (optional) | boolean | true: only what is done. false: only what is open. |
| `person` (optional) | string or `nobody` | Only the tasks of the member with this ID, or nobody for those without a person. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `get_task`

`GET /api/v1/tasks/{id}`, scope `read`, permission `marketing.tasks`.

One task with its text, parts, files and comments, and who changed its state, person or day.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |

#### `create_task`

`POST /api/v1/projects/{projectId}/tasks`, scope `write`, permission `marketing.tasks`.

Creates a task in a project. Without a state it stands in the first one. Look for the project and its people first.

| Field | Type | What it is |
| --- | --- | --- |
| `projectId` | string | The ID of the project. |
| `name` | string | What has to be done, in a few words. |
| `stateId` (optional) | string | The ID of the state it starts in, from get_project. |
| `personId` (optional) | string or null | The ID of who does it, from the people in get_project, or null for nobody. They are told. |
| `dueOn` (optional) | string or null | The day it is due, for example 2027-01-31, or null. |
| `startsOn` (optional) | string or null | The day it starts, for example 2027-01-31, or null. |
| `priority` (optional) | `urgent`, `high`, `low` or null | null: normal. |
| `plannedHours` (optional) | number or null | How many hours it should take, for example 1.5, or null. |
| `note` (optional) | string | What is to do, as plain text. Addresses in it become links. |
| `parts` (optional) | list of string | The names of its parts, each to be ticked on its own. |
| `waitsFor` (optional) | string or null | The ID of another task of the same project that has to be done first, or null. |
| `repeat` (optional) | object or null | Makes the next one when it is done, due one interval after this one. It needs a day. null: once. |
| `fileIds` (optional) | list of string | IDs of files from Files that belong to it. |

#### `update_task`

`PATCH /api/v1/tasks/{id}`, scope `write`, permission `marketing.tasks`. It removes or replaces something.

Changes the fields of a task that are sent, and leaves the others. done: true finishes it, and makes the next one of a task that comes again.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `name` (optional) | string | What has to be done, in a few words. |
| `done` (optional) | boolean | true: it is done and moves to the last state. false: it is open again. |
| `stateId` (optional) | string | The ID of the state to move it to, from get_task. |
| `personId` (optional) | string or null | The ID of who does it, from the people in get_project, or null for nobody. They are told. |
| `dueOn` (optional) | string or null | The day it is due, for example 2027-01-31, or null. |
| `startsOn` (optional) | string or null | The day it starts, for example 2027-01-31, or null. |
| `priority` (optional) | `urgent`, `high`, `low` or null | null: normal. |
| `plannedHours` (optional) | number or null | How many hours it should take, for example 1.5, or null. |
| `note` (optional) | string | The whole new text of what is to do. |
| `waitsFor` (optional) | string or null | The ID of another task of the same project that has to be done first, or null. |
| `repeat` (optional) | object or null | Makes the next one when it is done, due one interval after this one. It needs a day. null: once. |
| `fileIds` (optional) | list of string | All files that belong to it from now on. |

#### `delete_task`

`DELETE /api/v1/tasks/{id}`, scope `write`, permission `marketing.tasks`. It removes or replaces something.

Deletes a task with its parts and comments. undelete_task brings it back for 30 days.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |

#### `list_deleted_tasks`

`GET /api/v1/projects/{projectId}/deleted-tasks`, scope `read`, permission `marketing.tasks`.

What was deleted from a project in the last 30 days, newest first.

| Field | Type | What it is |
| --- | --- | --- |
| `projectId` | string | The ID of the project. |

#### `undelete_task`

`POST /api/v1/projects/{projectId}/deleted-tasks/{id}/undelete`, scope `write`, permission `marketing.tasks`.

Brings a deleted task back with its parts and comments, in the state it stood in.

| Field | Type | What it is |
| --- | --- | --- |
| `projectId` | string | The ID of the project. |
| `id` | string | The ID of the task. |

#### `add_task_parts`

`POST /api/v1/tasks/{id}/parts`, scope `write`, permission `marketing.tasks`.

Adds parts at the end of a task, each to be ticked on its own. Send all of them in one call.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |
| `parts` | list of string | The names of the new parts. |

#### `change_task_part`

`PATCH /api/v1/tasks/{id}/parts/{partId}`, scope `write`, permission `marketing.tasks`.

Ticks a part of a task, opens it again, or gives it another name.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |
| `partId` | string | The part's ID, from get_task. |
| `done` (optional) | boolean | true: ticks it. false: opens it again. |
| `name` (optional) | string | Its new name. |

#### `delete_task_part`

`DELETE /api/v1/tasks/{id}/parts/{partId}`, scope `write`, permission `marketing.tasks`. It removes or replaces something.

Deletes a part of a task for good.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |
| `partId` | string | The ID of the part. |

#### `comment_on_task`

`POST /api/v1/tasks/{id}/comments`, scope `write`, permission `marketing.tasks`.

Writes a comment on a task. The person of the task is told, and everybody named in it with @ and their name.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |
| `text` | string | The comment, as plain text. |

#### `delete_task_comment`

`DELETE /api/v1/tasks/{id}/comments/{commentId}`, scope `write`, permission `marketing.tasks`. It removes or replaces something.

Deletes a comment this member wrote on a task.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the task. |
| `commentId` | string | The ID of the comment. |

### Accounts

#### `list_social_accounts`

`GET /api/v1/accounts`, scope `read`, permission `social.draft` or `social.schedule` or `social.approve` or `social.accounts`.

The connected social accounts with their state, posting times and what is in their queue. Their IDs are needed to create a social post. Connecting an account is done in the Studio.

| Field | Type | What it is |
| --- | --- | --- |
| `app` (optional) | string | Only accounts linked to this app. |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |

#### `set_posting_times`

`PUT /api/v1/accounts/{id}/posting-times`, scope `write`, permission `social.accounts`.

Replaces the daily posting times of one account. Posts that already have a time keep it. null goes back to the workspace's default times.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social account. |
| `postingTimes` | list of string or null | The times of day, for example 09:00 and 17:00, or null for the default. |

#### `pause_account_queue`

`POST /api/v1/accounts/{id}/pause`, scope `write`, permission `social.accounts`.

Stops sending to one account. Its scheduled posts wait until the queue is resumed; other accounts carry on.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social account. |

#### `resume_account_queue`

`POST /api/v1/accounts/{id}/resume`, scope `publish`, permission `social.accounts`. The public can see the result.

Starts sending to one account again. Posts whose time has passed while it was paused can go out at once.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the social account. |

### Files

#### `list_files`

`GET /api/v1/files`, scope `read`, permission `blog.view`.

Images and videos in the library, newest first. Read one with get_file to see where it is used.

| Field | Type | What it is |
| --- | --- | --- |
| `limit` (optional) | number | How many items, at most 100. |
| `cursor` (optional) | string | From the last answer's nextCursor, for the next page. |
| `app` (optional) | string | An app's short name for files of that app only, or "company" for shared files, which the posts of every app can use. |
| `kind` (optional) | `image`, `video` | Only images or only videos. |
| `search` (optional) | string | Part of the file's name or description. |

#### `get_file`

`GET /api/v1/files/{id}`, scope `read`, permission `blog.view`.

One file with where it is used, whether it can be deleted, and the address a blog post uses for it. `link` opens the file itself for 15 minutes without signing in.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the file. |

#### `upload_image`

`POST /api/v1/files`, scope `write`, permission `blog.upload`.

Adds one JPEG, PNG, WebP, GIF or SVG image of at most 4 MB to the library, with its description. Camera and place data are removed. For larger files and videos use the Files page or POST /api/v1/media. The Studio never fetches a file from an address.

| Field | Type | What it is |
| --- | --- | --- |
| `app` | string | An app's short name for files of that app only, or "company" for shared files, which the posts of every app can use. |
| `fileName` | string | The file's name, such as warehouse.jpg. |
| `description` | string | What the picture shows, for people who cannot see it. Posts use it as the image's text. |
| `data` | string | The image file as base64, at most 4 MB when decoded. |

#### `describe_file`

`PATCH /api/v1/files/{id}`, scope `write`, permission `blog.upload`. The public can see the result.

Replaces the text that says what a picture shows. Blog posts that already use the file keep their own text; a social post sends the text of that moment, so while one is queued this needs the publish scope. A tool limited to some apps changes a shared file only when its member added it, or when the description is still empty.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the file. |
| `revision` | string | The revision from the last read. A newer item is not overwritten. |
| `description` | string | What the picture shows, for people who cannot see it. Posts use it as the image's text. |

#### `delete_file`

`DELETE /api/v1/files/{id}`, scope `write`, permission `blog.upload`. It removes or replaces something.

Removes a file from the library for good. Refused while a visible or scheduled post uses it, and for a shared file that another member added when the tool is limited to some apps. There is no way back.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the file. |

#### `make_blog_copy`

`POST /api/v1/files/{id}/blog-copy`, scope `write`, permission `blog.upload`.

For an image over 1 MB, which the site does not take in a post: saves a smaller copy as a new file. The original stays.

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The ID of the image. |
| `crop` | `cover`, `fit` | cover: cut to 16:9, for a cover image. fit: keep the whole picture. |
| `position` (optional) | `centre`, `top`, `bottom`, `left`, `right` | With cover: which part of the picture to keep. |

#### `upload_file` (REST only)

`POST /api/v1/media`, scope `write`, permission `blog.upload`.

Uploads a file as the raw request body, up to the size limits of the browser upload. The headers `x-app` (an app's slug, or `company`) and `x-file-name` are required, `x-description` is optional. URL encode the name and the description.

<!-- end of the operations -->
<!-- prettier-ignore-end -->
