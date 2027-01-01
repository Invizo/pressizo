# Release notes

Versions follow [Semantic Versioning](https://semver.org). Before 1.0.0 a new minor version may change settings; these
notes say what to do.

## 0.1.25

- **A list of your social posts.** "Social posts" is the first entry under Social, and works like Posts for the blog. Tabs show what
  is a draft, waits for approval, is scheduled, went out or failed. Every row says to which accounts the post goes, with "View post"
  where it is out and the reason where an account did not take it. You can change the time, publish now, send again, duplicate and
  delete from the row.
- **Content plan, Calendar and Files have their own group, Planning.** All three are for blog posts and social posts, so they no
  longer stand under Social or Blog. The pages and their addresses did not change.
- **Drafts moved from Queue to the Drafts tab of Social posts.** Queue shows what will go out, and what waits for approval.
- Connected tools and the assistant can see for each account whether a post went out, its link and the reason of a failure. Start a
  new chat after the update if listing social posts fails in an open one.

To update, deploy again. The database does not change.

## 0.1.24

- **A table of contents for a blog post.** Tick "Table of contents" below the text. Readers get a list of the H2 headings before the
  first one, and a click goes to that part. The preview shows it.
- **Schema markup for a blog post.** Under SEO, Advanced, paste JSON-LD such as FAQ schema, with or without its script tag. The Studio
  says when it is not valid. The website API sends it as `schema`, and your website has to print it: see `docs/website-api.md`.
- **The preview no longer shows the description above the text.** It is for lists and search results.
- Connected tools and the assistant can set both.

To update, deploy again. The database gets two new columns for posts.

## 0.1.23

- **A chat with the assistant no longer ends because it is long.** After a few blog posts it said "This chat has become too long.
  Start a new one.", and "Try again" did not help. Now you can go on, also in a chat that had stopped. When a chat gets long, the
  AI provider gets a shorter version of its older part. You still see everything, and the assistant reads an item again when it
  needs it.

To update, deploy again. The database does not change.

## 0.1.22

- **No more empty white page under the Studio.** A long chat with the assistant made the page itself longer, so you could scroll
  past the end of it into nothing. The chat now scrolls only in its panel. The narrow sidebar did the same in a low window.

To update, deploy again. The database does not change.

## 0.1.21

- **Integrations shows the app you chose in the sidebar.** Choose an app and only its card is there. "Show all apps" brings the
  others back.
- **Connect a website from the card of its app.** The new row "Website" says whether a website reads the posts of the app.
  "Connect" opens the page where you create its key, and "Manage" the keys it has. With posts in GitHub there is no such row: the
  website reads the repository.
- **A new app opens Integrations.** Wherever you add it, you get to its card, ready to set up. Until now only the first app did.
- **API and MCP are two pages.** API holds the keys for your website and, under Scripts, the access tokens. MCP holds the
  connections of your AI tools and who may connect them. Old bookmarks lead to the right page. The addresses that programs call
  stay as they were, so nothing has to be connected again.
- **Messages go away by themselves.** After one was closed with the mouse, every later one stayed until you closed it too. Now
  "Saved" and the like close after half a second. Errors, and messages with more to read or a button such as Undo, stay for six
  seconds, and longer while the mouse is on them.

To update, deploy again. The database does not change.

## 0.1.20

- **Connect an AI provider once for the whole team.** With "Share with the team" on, everybody whose role has "Use AI writing help"
  writes with your key: writing help, covers, the assistant and Autopilot. They see which provider they use and nothing to set up.
  The key itself stays hidden from them. You choose the model.
- **Roles decide who connects.** The new permission "Connect AI providers" starts with Owner and Admin. Give it to other roles
  under Team, Roles. A role without it can use the team's provider and cannot connect a new one; a key somebody connected before
  stays theirs.
- **Accounts of the whole company are there for everybody.** Members who work on some apps only did not see them. Now they can
  choose them for posts and see them in Accounts and Queue. Changing them stays with people who work on every app.

**Before you update:** keys that Owners connected are shared with the team by the update, so the provider bills them for what the
team writes. To keep yours for yourself, turn "Share with the team" off in Settings afterwards. Keys of everybody else stay their own.

- **Your website can show "Updated on".** The Studio remembers when readers of a published post last got something new, and the
  website API sends the day as `updatedOn`. The published date stays as it is. For a typo, tick "Minor edit, don't change the date"
  beside Save. Posts that are published already get the day of their last real change, as far as Activity knows it.
- **Something about the author.** Write two or three sentences about you in Settings, once. Websites with "Author names" on get them
  with your picture as `authorBio` and `authorPicture`, for every post you wrote.
- **The author's name is the one your account has now**, also under posts from before. Email addresses are never sent.

**Before you write a text about you:** where "Author names" is on, the text and your picture become public. Until then your picture
stays with your team. Websites have to show the new fields themselves; see [docs/website-api.md](docs/website-api.md).

To update, back up first, then deploy again. The database changes once by itself: three new columns.

## 0.1.19

- **Docs and tables for a connected AI tool, with one choice.** Open API & MCP, press Change next to your connection and choose
  "Docs". A second choice gives it to the tool that is signed in already, so it does not have to sign in again. Start a new chat in
  the tool afterwards. Only you can give your own tools more, and Activity says when you did.
- **New connections have "Docs" chosen** for people who work with docs. Leave it out while you create one, or on the page where the
  tool signs in. Connections that exist do not change by themselves.
- **A tool says what it was not given.** It tells you where to allow it instead of not knowing about docs at all.

Docs that somebody keeps for themselves stay out of reach for connected tools, as before.

Nothing to do for the update. The database does not change.

## 0.1.18

- **Projects and tasks.** A new page Tasks in the group Work of the menu. A project has states with names of your own and shows its
  tasks as a list, a board or a timeline. A task has a person, a day, a priority, planned hours, parts to tick, files and comments.
- **Tasks that wait, and tasks that come again.** A task can wait for another one, and its person hears when they can start. One that
  comes every week or month makes the next one when it is done.
- **Your own list.** "My tasks" has everything that is yours from every project, late ones first. The next five stand on Home, and the
  Calendar shows tasks on their day when you tick "tasks" there.
- **The assistant and API and MCP** can do all of it. Type "@" in the assistant to point at a project or a task.

Owners, Admins, Editors, Social managers and Writers can use Tasks after the update; Owners and Admins create the projects. Roles you
made yourself get it when you add "Work on tasks" to them under Team, Roles. Who sees what stands in [docs/work.md](docs/work.md).

**Connected tools with the access "Read" see projects and tasks too,** as far as their member does, and with "Write drafts" they can
change them. Look at your connections on the page API & MCP if one of them should not.

To update, back up first, then deploy again. The database changes once by itself: new tables for projects and tasks, and the new
permission for the roles that come with the Studio.

## 0.1.17

- **Long blog posts are saved again.** A draft of more than about 10,000 characters was refused with "The text is missing". Now a post
  can have up to 400,000 characters, and a longer one is told so.
- **A long text written with AI in the content plan becomes the post.** It was dropped before, and the post held the short idea.
- **The last words stay when you leave the post editor.** Following a link right after typing, or closing a long post, could lose the
  last three seconds.
- **Links in a blog post have options.** The link button offers "Open in a new tab", Nofollow, Sponsored and UGC, in any combination.
  Websites that show the `html` of the website API get them without a change. The assistant and connected tools can write them too.

Nothing to do for the update. The database does not change.

## 0.1.16

- **Docs.** A new page for plans, briefs, notes and guides, in the group Work of the menu. Docs stand inside docs, several people
  write in one at once, and you can comment, mention people, go back to an older version, print, and make a blog draft from a doc.
  Type `/` for blocks: lists, to-dos, tables, pictures, and posts or ideas that show their state as it is now.
- **Tables.** Lists of your own in a doc or on a page: ten kinds of columns, and the same rows as a table, a board, a calendar or a
  list, with filters and order. Each row has a page with a text and comments. "Show in the Calendar" puts rows with a date next to
  your posts. A column that was deleted or changed can be taken back for a day.
- **Docs only for you.** "Only for me" keeps a doc away from everybody else, also from the Owner. Backups still hold it.
- **Briefs.** An idea in the content plan can have a brief. It is a doc of the team.
- **The search finds docs and posts,** not only pages.
- **The assistant can do what you can do with a button:** docs, the team and roles, settings, connected programs, GitHub, backups
  and Autopilot too, always within your own permissions, and nothing changes before you press Apply. Passwords, keys, sign-in at a
  network and uploads stay on their pages.
- **API and MCP** have operations for docs and tables. They need the new access "Docs", which connections from before do not have.

Owners, Admins, Editors, Social managers and Writers can use Docs after the update. Roles you made yourself get it when you add
"See and write docs" to them under Team, Roles. Who sees what stands in [docs/marketing.md](docs/marketing.md).

To update, back up first, then deploy again. The database changes once by itself: new tables for docs and their lists.

## 0.1.15

- **Compose shows every network beside the text.** The post is one sheet, and next to it stands a preview for each network. Type in a
  preview to change the text for that network only. What is too long is marked in the text, and each problem has the button that
  solves it, on its own preview.
- **Drafts save themselves.** There is no "Save draft" any more. When somebody else changed the same draft, nothing is written over;
  you choose which one stays.
- **Pictures by drop and paste.** Drop files anywhere on the page or paste a copied picture. Put them in order, write the description
  for people who cannot see them, or leave a file out on one network.
- **One button to send.** "When" offers the next free posting time, a time of your choice from the free ones of the week, or now.
- **Threads on X.** A text that is too long becomes a thread with one press, and you can change each part. When a part fails, the retry
  goes on from there and sends nothing twice.
- **Show a post to a client.** "Show to a client" makes an address that works without an account for 7, 30 or 90 days, or until you end
  it. The client says "Looks good" or asks for a change. Their answer stands beside the approval; only a member approves.
- **Duplicate a post** from Queue, from the drafts, or from a post that was sent. The copy is a new draft.

The API and MCP take the same: `leaveOut` and `thread` in the versions of a social post. A request for a social post whose body cannot
be read is now refused with 400; before, it counted as empty.

To update, back up first, then deploy again. The database changes once by itself: two tables for the client pages and their answers,
and a column for the parts of a thread.

## 0.1.14

- **Accounts shows your accounts.** Each connected account has its own picture with the network's mark on it. An account that needs
  a new sign-in stands first, in red, with "Reconnect" beside it.
- **One button says what an account posts for.** It reads "Whole company" or "Gridora and 1 more" and opens a tick for each app.
  It replaces the grid of ticks. A tick is still saved at once, with Undo.
- **All networks in one place.** "Add an account" lists every network with its state: how far its setup is, ready to connect, or how
  many accounts it has.

Facebook and Instagram end the addresses of their pictures after a while. The page then shows the account's first letters until you
sign in to it again.

To update, back up first, then deploy again. The database does not change.

## 0.1.13

- **A calmer assistant.** The message field is one round shape without a double frame. At the foot of the page you can write and send
  at once, and the icon at its end opens the panel. The model is quiet text in the field, and its menu says who gets to read the
  chat. "Copy" is an icon.
- **Files for the assistant.** Paste a copied image, drop files on the field, or choose "Upload files" behind the plus. It takes
  images, MP4 videos and text files (TXT, MD, CSV), six in one message. Images and videos also go into Files, so the assistant can
  put them in a post. Not every model can see images; the assistant says so when yours cannot.
- **Names instead of addresses.** An app that was added with a web address as its name now has a name: `https://example.com/my-app/`
  becomes "My app". "Rename" on Integrations changes the name of an app whose posts are kept in the Studio. Links, keys and the
  website API stay as they are.

To update, back up first, then deploy again. The database changes once by itself: app names that are web addresses become names.

## 0.1.12

- **An assistant on every page.** Ask it about your posts, or say what to do: "Write a social post about this blog post", "What goes
  out this week?". On Home its field is part of the page, everywhere else it waits at the foot of the window. It opens beside the
  page and can be expanded. It uses your own AI key, like the writing help, and is for every role with "Use AI writing help".
- **Nothing changes until you apply it.** The assistant reads by itself, but every change is a card with what will be written. Apply
  it, discard it, or look at the original first. Several changes can be reviewed one after the other. It can do only what your
  role lets you do, and Activity shows its changes with "Assistant".
- **Earlier chats.** Only you see your chats. Search them, rename or delete them. A chat is deleted 90 days after its last message.
- **The API and connected tools** can fill in more when they create a blog post: its text, permalink, description, cover, SEO title,
  category and tags.

To update, back up first, then deploy again. The database changes once by itself: three tables for the chats are added.

## 0.1.11

- **Choose the author of a post.** The section Status of the post editor has "Author", for members who may publish. It can be
  everyone who may write for that website. The author hears about reviews and publishing, and finds the post on Home.

- **Author names on your website.** A new switch for each app on Integrations, off at the start. Switched on, the website API
  sends the name of who wrote each post as `author`. An email address is never sent.

To update, back up first, then deploy again. The database changes once by itself: apps get a column for the switch.

## 0.1.10

- **Categories in the sidebar.** Each website has its own page of categories and tags, with the number of posts that have each
  one. It replaces the window on Integrations.
- **Add a category while you write.** The post editor shows the categories of the chosen website, and "Add new category" stands
  right below.
- **Editors manage categories too.** "Manage categories and tags" is a permission of its own. Owners, Admins and Editors have it,
  and so does every role that could change the apps before. You can change it for each role under Team, Roles.
- **SEO below the text.** A box in the pattern of Rank Math: a focus keyword, a score out of 100, the search result preview, and
  what is done and still to fix. The SEO title, permalink, description and canonical address moved there. The focus keyword stays
  in the Studio.
- **Clearer websites in the editor.** The main website is chosen once, with its category, tags, date and link below it. The
  checkboxes are now "Also publish on", for other websites that get the same text. "Web address" is called "Permalink".
- **The settings of a post can be folded.** Click a heading to fold its section; the browser remembers it. A section opens again
  by itself when Save needs something in it. The cover image stands third now, before the websites.
- **Every page has its title from the first moment**, also on a busy server. Screen readers say it first.

To update, back up first, then deploy again. The database changes once by itself: posts get a column for the focus
keyword, and the roles above get the new permission.

## 0.1.9

- **A new logo and a new brand colour.** The mark is a sheet of paper running over a press roller, which makes the P of
  Pressizo, in coral. Links, the primary buttons and the focus ring are petrol in place of teal (light blue in dark), and the
  text is navy. What is hovered, pressed or selected has a light petrol tint, and a link gets brighter under the pointer. The
  colours of states, websites and networks did not change.

To update, back up first, then deploy again. The database does not change.

## 0.1.8

- **How long a website's key works.** A new key works 30 days, 90 days or until you end it ("Never ends"); one year is no longer
  offered. Keys that exist keep their last day. Home reminds you 30 days before the end, and 7 days before for a key made for
  30 days.
- **The hand cursor in menus.** Items that choose one of a list, such as the websites in the sidebar and the themes, show it like
  every other item.

To update, back up first, then deploy again. The database changes once by itself: the last day of a key may now be empty.

## 0.1.7

- **API & MCP shows the website chosen in the sidebar.** "Your website" lists the keys of that website, creates keys for it and
  writes the examples for it. "AI tools and scripts" lists the connections and access tokens that reach it. The page says how
  many others are not shown and leads to all of them. A reminder on Home about a key opens the page for its website.
- **The first website leads to Integrations.** Adding it in the sidebar opens the page where its categories and its key are set
  up. Adding another one stays on the page.

To update, back up first, then deploy again. The database does not change.

## 0.1.6

- **One choice of website for the lists.** The app switcher in the sidebar now works: Posts with Drafts and Trash, Calendar,
  Content plan and the numbers on Home show the app chosen there, also after a reload. The filter on each page is the same
  choice.
- **A website shows every post that is on it**, also when another website is the main one, with the date it has there. The
  lists name the websites of a post. `list_posts` in the API and MCP server filters the same way and has `websites`.
- **Drafts and Trash are tabs of Posts**, and the list says "Draft" and "Published" instead of hidden and visible.
- **The post editor has the arrangement of the WordPress block editor**: one bar on top, a plain page for the title and the text,
  and the settings in a column beside it, with Publish, Switch to draft and View post first and the websites after them. The API
  keeps its words `visible` and `hidden`.
- **Tables in the post editor.** "Insert table" adds one, and inside a table the same button adds and deletes rows and columns.
  Posts with a table now open in the visual editor, and a table that nobody edits is kept exactly as it was stored.
- **Your website reads categories.** Every post in the website API has `category`, the one it has on that website.
  `/categories` gives the names for a menu, with the number of published posts, and `/posts?category=` the posts of one. What
  your website reads today stays as it is. "Your website" under API & MCP has examples for Next.js, Astro and curl.
- **Save goes to the field that is missing**, also when it is the address or the date on another website.

To update, back up first, then deploy again. The database does not change.

## 0.1.5

- **Coolify deploys a release by itself.** Once the images of a version are published, the workflow asks your Coolify server to
  deploy. It needs two secrets in GitHub; see "Updating by itself" in `docs/deploy-coolify.md`. Both Coolify files now fetch
  the images again on every deployment, so that `latest` is really the latest.
- **Categories and tags for each site.** Every site on Integrations has its own list of categories and tags, which people
  with the right to manage sites add, rename and remove. The API and MCP server do the same.
- **One post on several websites.** The editor lists your websites with a checkbox each. A ticked one shows its own category,
  tags, web address and date; the text is shared. Each website reads the post with its own key, as before. The API and MCP
  server set the same with `websites`. This is for posts kept in the Studio; a post kept on GitHub stays on one website.

To update, back up first, then deploy again. The database gets two tables by itself.

## 0.1.4

- **Autopilot.** Switch it on per app, and it writes the ideas in your content plan as social posts some days before their
  date, with your own AI key. You choose whether the posts wait for approval or go out by themselves.
- **First comment.** Compose takes a comment that is added once the post is out. X and Bluesky need nothing more. LinkedIn may
  refuse it with the permission it has. Facebook, Instagram, Threads and YouTube need one more permission in the developer app:
  add it, name the network in `FIRST_COMMENT_NETWORKS`, then connect the account again.
- **Short links of your own.** Links added to a post can go through the Studio's own address, which counts the clicks. This
  needs a public https address. Links typed in the text stay as they are.
- **Calendar, queue and Home show the post first**, and the dark theme is a neutral near-black.
- **The content plan opens by stage**, suggests ideas, and writes from an outline.
- **Sixteen AI tools** have their own steps under API & MCP.
- **"Your website" is a full reference page**: every field, a request in Next.js, Astro or curl, and the answer beside it, errors
  included.
- A paused queue and paused website access are said on every page where they matter.
- Add a new app from the app switcher.
- **A database of its own in Coolify**: `compose.coolify-own-database.yaml` runs Pressizo with a Postgres that you made in
  Coolify. The deploy guide says how to move a running Studio. Nothing changes if you stay with `compose.coolify.yaml`.

To update, back up first, then deploy again. The database gets two additions by itself.

## 0.1.3

- **Choosing pages is choosing cards.** After you sign in to a network, each page it found is a card with its picture and
  name; click the ones to connect. The boxes for every site beside every page are gone.
- A page named like one of your sites posts for that site, every other page for the whole company. The card says which, and
  you change it on Accounts at any time.

## 0.1.2

- **"Connect with GitHub" goes to GitHub at once.** You choose your account or an organization there; the Studio no longer
  asks for a name.
- "Apps" on Integrations is now "Your sites and products", says what it is for, and stands before "Your website".
- "Your website" says that a site is needed before a key, and the guide says where the key comes from.

## 0.1.1

- **Connecting GitHub is one button.** "Connect with GitHub" asks whether the repository is on your own account or in an
  organization, and the rest happens on GitHub.
- "Where to store post data" says what each answer means for your website and recommends the database.

## 0.1.0

The first public version.

- **Blog**: a visual and a Markdown editor, drafts, review, scheduled posts and version history. Posts are kept in a GitHub
  repository or in the Studio's own database.
- **Your website**: reads the visible posts with a key of its own.
- **Social posts**: one text, adjusted for X, LinkedIn, Facebook, Instagram and YouTube, with a calendar and a queue.
- **Team**: invites, accounts you approve, roles you can edit, and an activity log.
- **API and MCP server** with the rights of the person who connected them.
- **Writing help and covers with AI**, on each person's own key.
- **Backups** to S3 storage, with an import.
- **Coolify**: `compose.coolify.yaml` runs ready-made images, and Coolify makes the keys.
