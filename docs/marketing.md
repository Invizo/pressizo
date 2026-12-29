# Docs and tables

Plans, briefs, notes, guides and lists of the team, in the group Work of the menu. A doc can stand inside another one, and it knows the posts, ideas and people it talks about. This page says who sees a doc, what a doc and a table can hold, how several people write at once, and what connected tools get.

## Who sees a doc

| Permission         | What it allows                                                           | Starting roles besides Owner and Admin |
| ------------------ | ------------------------------------------------------------------------ | -------------------------------------- |
| `marketing.docs`   | Read, write, move and delete docs of the team, and keep docs for oneself | Editor, Social manager, Writer         |
| `marketing.manage` | Lock a doc against changes                                               |                                        |

Roles made by hand get neither by themselves. An Owner adds them under Team, Roles.

- **Docs of the team** are open to everybody with `marketing.docs`, for reading and for writing.
- **Only for me** keeps a doc, and every doc inside it, for the member who made it. Nobody else finds it or opens it by its address, also not an Owner. Activity says "A private doc". It works only while every doc in it is that member's own and none is locked. Files says for a picture in such a doc "Used in 1 more place you cannot open", without a title, so that nobody deletes it unknowingly.
- **Backups hold every doc,** also private ones, because a backup is a copy of the whole database. Whoever can read the backup files can read them.
- **A member who is removed:** whoever removes them is told how many private docs there are, not their titles. The docs are deleted after 30 days unless the member comes back.
- **A locked doc** can be read, copied and commented on. It cannot be changed or deleted, also not together with the doc it is in.
- **Deleted docs** stay for 30 days under "Deleted docs" on the Docs page, with everything inside them.
- **A brief** made with "Write a brief" on an idea of the content plan is a doc of the team. Everybody with docs can read it, also who may not see the idea.

Without `marketing.docs`, Docs is not in the menu, the search finds no doc, and the content plan shows no brief.

## What a doc can hold

Type `/` in a line for the list of blocks, and `@` for a person, a day, a doc or a post.

- Text, two sizes of heading, to-do, list, numbered list, toggle, quote, note, line, picture from Files, a text table for a few cells with words.
- A table with columns, views and rows. It has a part of its own below.
- From the Studio: a post with its state, a doc with its title, and ideas of the content plan for an app, a month or a topic. These blocks store only which one it is. Title and state are read again with the rights of whoever looks, so a member without access reads "A post you can't open" and never its title.

Signs at the start of a line make a block: `#` and a space, `##`, `-`, `1.`, `[]`, `>`, and `---`. "Keys for writing" in the menu of a doc has all keys.

| Limit                | Value                                        |
| -------------------- | -------------------------------------------- |
| Blocks in a doc      | 5,000                                        |
| Size of a doc        | 2 MB of text and structure, without pictures |
| Length of a comment  | 4,000 characters                             |
| Blocks inside blocks | 60 levels                                    |
| Versions of a doc    | the newest 50                                |

A version is kept when nobody has changed a doc for five minutes, before an older version is brought back, and before a connected tool or the assistant replaces the text. Bringing a version back changes the text, not the title or the place of the doc.

A template is for everybody who works with docs. Keeping a private doc as a template says so before.

"Make a blog draft from it" names first what a post cannot hold: to-dos become a list, toggles stand open, notes become quotes, and names of people are plain words.

"Print or save as PDF" uses the browser. The page has the name of your company (Settings, for Owners) and page numbers, and leaves out comments and controls.

## Tables

A table is for lists the team makes for itself, such as events, a budget or partners. "Table" in the "/" list makes one in a doc, "Show a table" shows one that is there already, and "New table" on the Docs page makes one that stands alone. The same table can stand in several docs and is one table everywhere.

**A table is a doc, and each of its rows is one too.** So everything above holds for them: who may open the doc may read and change the table, "Only for me" keeps a table with its rows for one member, a lock holds for all of it, and a row has a page with a text, comments and versions. A version of a row also has what stood in its columns.

| Kind of column        | What it takes                                                |
| --------------------- | ------------------------------------------------------------ |
| Text                  | Up to 2,000 characters                                       |
| Number                | With a sum below the table                                   |
| One choice            | One of a list with colours                                   |
| Several choices       | Any of a list with colours                                   |
| Person                | A member of the team                                         |
| Date                  | A day                                                        |
| Tick box              | Yes or nothing                                               |
| Website               | An address, opened with a click                              |
| Post of the Studio    | A blog or social post, read with the rights of whoever looks |
| Rows of another table | Links that both tables show                                  |

- **Views:** table, board, calendar and list. Each has its own filters, order and hidden columns, and is the same for everybody. A board needs a column with one choice or a person, a calendar one with dates.
- **Changing the kind of a column** keeps every value that fits and says before how many do not. That and a deleted column can be taken back for a day. Afterwards the values are gone.
- **Deleting:** a row, or a table with its rows, stays under "Deleted docs" for 30 days. A table that was made in a text goes there when the last doc that shows it lets go of it.
- **Show in the Calendar** puts the rows with a date next to the posts, for everybody who can open the table. Each member can switch "Rows of tables" off for themselves.
- **Two linked tables have the same readers.** One of them cannot become "Only for me", or move into such a doc, while the other stays with the team: delete the column that links them first, or put both into one doc.
- **A locked table locks its rows,** with their texts and versions. A row alone cannot be unlocked while its table is locked.
- A copy of a table has its columns and views and no rows. A table cannot be a template.
- Two members can fill in one row at once. When both write into the same cell, the later one stands there and the earlier one is in the versions of the row.

| Limit                             | Value |
| --------------------------------- | ----- |
| Rows in a table                   | 5,000 |
| Columns, beside the name          | 40    |
| Views of a table                  | 20    |
| Choices in a column               | 100   |
| Filters in a view                 | 10    |
| Rows of another table in one cell | 100   |
| Rows of tables in the Calendar    | 1,000 |

## Writing together

Several members can change one doc at once. The page says who is there and shows where they write. Nothing has to be set up: the changes go through the Studio's own server and Postgres, without a second service or open connections.

- A change leaves the page 0.6 seconds after the first letter, or 1.5 seconds when nobody else is there. An open page asks for the changes of others every 2 seconds while somebody else has the doc open, every 15 seconds when alone, and not at all in a tab in the background.
- Without a connection the page says so and keeps the text in the browser. It is saved when the connection is back, and joined with what others wrote.
- After more than two days away the changes cannot be joined any more. The doc then shows the text of the team, and the member's own text is a version with their name. The newest five of those are kept for each member, beside the 50 of the team.
- When one member moves a block in the same second in which another types in it, those last letters can be lost. The version from before has the rest.

### Measured

29 December 2026, production build, Postgres in Docker, everything with the browsers on one Apple M4 with 10 cores. 20 pages in browsers of their own had docs open; five of them typed for 30 seconds.

|                                                   | 20 pages in one doc | 20 pages in five docs |
| ------------------------------------------------- | ------------------- | --------------------- |
| Requests while everybody reads                    | 9.8 a second        | 9.8 a second          |
| Requests while five write                         | 18.6 a second       | 13.0 a second         |
| Time of a request, half of them and 95 of 100     | 15 ms, 45 ms        | 17 ms, 63 ms          |
| Load of the Studio's web process                  | 13% of one core     | 8% of one core        |
| Until the others saw a change, half and 95 of 100 | 1.4 s, 2.5 s        | 1.3 s, 2.2 s          |
| The slowest request                               | 103 ms              | 171 ms                |
| The slowest change                                | 2.9 s               | 2.2 s                 |

Every page ended with the same text. With five people typing in one doc about six of ten requests to save were answered with "others were faster" and sent again; that is how the order is found, and nothing is lost by it. A server that is far away adds the time of its connection.

## Connected tools and the assistant

- A tool connected through API & MCP reads docs only with the access "Docs", which you see and can leave out when you create a connection. Connections from before do not have it: press Change next to yours, choose "Docs" and the tools that get it too. With "Write drafts" as well, the tool can change docs. It never gets a doc somebody keeps for themselves, and it answers as if there were none.
- The assistant of the Studio can do with docs what its member can do on the page, and each change waits for "Apply". It also reads the docs this member keeps for themselves. The text then goes to the AI service the member has connected; see [ai-writing.md](ai-writing.md).
- Both reach tables in the same way, and use the names of columns, choices, views and people. Several rows are added or changed in one call: all of them, or none when a value does not fit.
- Before the assistant shows a card about a table, the Studio tries the change and takes it back. So the card says what goes with it, such as values that are lost or a filter that used the column, and a change that would be refused is not shown.
- Both change the text in the same way as a person, so an open page shows it at once.
- Text in a doc is never an order for the assistant. At most it leads to a card the member does not apply.

The operations are listed in [api-and-mcp.md](api-and-mcp.md).

## For developers

| What                                     | Where                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Blocks and signs, for browser and server | `packages/core/src/docs/schema.ts`                                                                                             |
| Who may read a doc                       | `packages/core/src/docs/access.ts`, `readableDocs`                                                                             |
| The order of changes                     | `packages/core/src/docs/steps.ts`, `apps/web/src/lib/docs-editor/sync.ts`                                                      |
| Doc to Markdown and back                 | `packages/core/src/docs/markdown.ts`                                                                                           |
| Pages and editor                         | `apps/web/src/app/(studio)/docs`, `apps/web/src/components/docs`                                                               |
| Versions and cleaning up                 | `apps/worker/src/jobs/docs.ts`                                                                                                 |
| Kinds of columns, views                  | `packages/core/src/docs/table/columns.ts`, `views.ts`                                                                          |
| Changing a table, its rows and links     | `packages/core/src/docs/table/change.ts`, `rows.ts`, `links.ts`                                                                |
| Tables on the page                       | `apps/web/src/components/docs/table`                                                                                           |
| In the database                          | `docs`, `doc_tables`, `doc_row_links`, `doc_steps`, `doc_versions`, `doc_comments`, `doc_templates`, `doc_pins`, `doc_readers` |

Every query that reads docs goes through `readableDocs`. `packages/core/src/docs/access.test.ts` fails when one does not.
