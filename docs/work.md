# Projects and tasks

Work that is different each time: a website for a client, the next version of a software, your own office. The page Tasks stands in the group Work of the menu and has two parts, "My tasks" and "Projects". This page says who sees a project, what a task can hold, what the Studio does by itself, and what connected tools get.

## Who sees a project

| Permission         | What it allows                                                           | Starting roles besides Owner and Admin |
| ------------------ | ------------------------------------------------------------------------ | -------------------------------------- |
| `marketing.tasks`  | Open projects, and create, change, move, comment on and delete tasks     | Editor, Social manager, Writer         |
| `marketing.manage` | Create, rename, archive and bring back projects, and change their states |                                        |

Roles made by hand get neither by themselves. An Owner adds them under Team, Roles.

- **A project can belong to an app.** Then only members who work on that app find it: in the list, the search, "My tasks", the Calendar, by its address or through a tool. For everybody else it does not exist.
- **A project without an app** is for the whole team. Somebody whose role manages projects for some apps only can change it only if they made it.
- **A task goes only to somebody who can open it.** The list of people has nobody else.
- **A project cannot be deleted, only archived.** Its open tasks leave "My tasks" and Home until somebody brings it back, and it takes no new ones. An app with projects cannot be taken out of the Studio: give them another app first, or the whole team.

## States

A project has between 2 and 12 states with names of your own. A new one starts with one of three sets: To do, In work, Done; the same with "With the client"; or Ideas, Next, In work, Testing, Done. The last state is always the one for what is done. It can be renamed and not removed.

When a state is removed, its tasks move to the one before it. The dialog says how many and where before you save.

## A task

It has a name, a state, a person or nobody, a start, a day it is due, a priority, planned hours, a text, parts to tick, files, and comments. Everything saves itself. Below it stands who changed the state, the person or the day, and when.

| Limit                           | Value             |
| ------------------------------- | ----------------- |
| Name of a project, task or part | 200 characters    |
| Text of a task                  | 20,000 characters |
| Parts, files                    | 200, 50           |
| Comment                         | 4,000 characters  |

- **Files** come from Files, which takes pictures and videos. A task does not hold PDFs. A web address in the text becomes a link.
- **Two people at once:** a field that somebody else changed since you opened the task is not overwritten. You see their value and your words, and decide.
- **Deleted tasks** can be brought back for 30 days, in the menu of their project.

## List, board and timeline

The same tasks, seen three ways. The list and the board follow the states. The timeline shows six weeks and says how many tasks it leaves out because they have no day. The page remembers the view you chose last. Each of them can show one person, or what nobody has yet.

A task moves by dragging, with the "Move" menu, or in its panel. The message after it has "Undo".

## What the Studio does by itself

- **Waiting.** A task can wait for one other task of the same project. While that one is open, it says so, and comes up in "My tasks" only two days before its own day. When the other one is done, its person gets a notice. Nothing is locked: a task that waits can still be moved. Two tasks cannot wait for each other, also not through others.
- **Coming again.** A task with a day can come again every day, week or month, or every so many of them. When it is done, the next one is made with the same person, text, parts, files and planned hours. Its day is counted from the day of the old one, so work done late does not move the rhythm. If that day has passed too, the first one that has not is taken. A task due on the 31st goes back to the 31st after a shorter month. Undo takes the next one away again, unless somebody has worked on it.
- **Notices** go to whoever is given a task, is named in a comment with "@", has a task somebody commented on, or can start now. Nobody gets one for what they did themselves.

## Where tasks show up

- **My tasks:** everything open of yours from every project, in the order late, today, next, without a day.
- **Home:** the next five of them. Without an open task, Home looks as before.
- **Calendar:** tasks on the day they are due, once you tick "tasks" above it. This is for you alone, and off at first, because the Calendar is for posts. A task there can be moved to another day.
- **Search** (Cmd or Ctrl and K): projects by their name, tasks by their name and text.
- **Files:** a picture says which task uses it.

## Connected tools and the assistant

There is an operation for everything a button does here ([api-and-mcp.md](api-and-mcp.md), "Projects and tasks"). A tool needs the access "Read" to see projects and tasks and "Write drafts" to change them, and gets what its member may see. **Connections from before have these already,** so a tool that you allowed to read posts reads projects and tasks too, after the update. Limit it to some apps, or end it, on the page API & MCP.

The assistant shows a card before it changes something, with everything that would come of it: the next task of one that comes again, the task that is still open, or how many tasks move because their state goes. Type "@" in its field to point at a project or a task.
