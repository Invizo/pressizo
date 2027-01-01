# Design Read

Reading this as: a signed-in content studio app for a small marketing team who write blog posts and schedule social posts, in a calm navy and petrol utility style, dial ENERGY 1 / RHYTHM 2 / MOTION 1.

Source: the approved prototype (claude.ai artifact 5wgHvsSJociu8D2tzfcEPi). The product owner asked for that look, so R-30 (no cloning) does not apply. Layout and tokens are re-created in `packages/ui`, not copied from its code.

Why these dials:

- ENERGY 1: people use this for hours to write and schedule. Calm surfaces keep attention on the text and the calendar.
- RHYTHM 2: every page shares one frame (page header, cards, tables), with deliberate breaks where the job differs (editor with side panel, calendar grid, matrix).
- MOTION 1: hover, press and focus states only, plus a short slide for the mobile menu sheet. All of it stops under `prefers-reduced-motion`.

Two places are set higher, both because they are visited once to set something up and not to work in for hours (owner requests, December 2026): the Integrations page and the network setup popup on Accounts are ENERGY 2 / RHYTHM 2 / MOTION 2. See "Integrations page" and "Network setup popup" below.

The one deliberate accent is a deep petrol (a light blue in dark): links, focus rings and the primary button share the hue, and the text is a navy of the same family. The logo has a colour of its own, a coral, and is the only thing that has it: in the interface red means that something failed or will be deleted (decision 282). The page behind the cards is a plain near-white: colour belongs to things that mean something, not to the background (owner request, December 2026). One cool tint sits behind the connection map on Integrations. The Home figures stand on plain white cards, as in the dashboard the owner chose as the reference (December 2026); colour on Home belongs to the lines of its charts and to a change for better or worse. Each app's own colour appears only on its small marker square (spec: studio-interface, "App colour use").

Dark is a neutral near-black with grey steps, chosen by the owner (decision 267). The light blue is the only hue there that is not a status, so the action and a post in trouble are what the eye finds first.

What makes a screen this product's own is the line of a post: the network's own mark, the time in digits of equal width, and readable text of the post. The same three things in the same order stand on the calendar and the queue. A status has colour only when somebody has to act, always with a word.

Every colour is defined for light and dark in `packages/ui/src/tokens.css`. Every text and interface pair is checked in `docs/contrast.md`.

## Colour tokens

Values are listed light / dark. Names are CSS variables.

| Token                   | Light / dark          | Purpose                                                                                                                      |
| ----------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `--color-bg`            | `#fafafa` / `#0e0e0e` | Page background behind cards, so cards read as raised content.                                                               |
| `--color-surface`       | `#ffffff` / `#1a1919` | Cards, inputs, dialogs, menus: anything the user reads or edits.                                                             |
| `--color-surface-2`     | `#f2f4f5` / `#212121` | Table headers, dialog headers, code blocks: quiet secondary areas.                                                           |
| `--color-hover`         | `#e6f0f4` / `#1d282d` | Hover background for rows, menu items and quiet buttons: a tint of the accent, so what answers to the pointer belongs to it. |
| `--color-pressed`       | `#cfe1e8` / `#293b43` | Active (pressed) and selected background.                                                                                    |
| `--color-border`        | `#dde3e5` / `#2b2b2b` | Hairlines between rows and around cards; decorative, not a control edge.                                                     |
| `--color-input-border`  | `#687f87` / `#7d7c7c` | Edge of inputs, selects and checkboxes; must reach 3:1 so controls can be found.                                             |
| `--color-text`          | `#012b3a` / `#ffffff` | Body text and headings.                                                                                                      |
| `--color-text-2`        | `#41606b` / `#a3a3a3` | Help text, labels and metadata; still 4.5:1 on every surface.                                                                |
| `--color-link`          | `#004963` / `#7cc8e4` | Links and the single accent: the same petrol as the primary button, so one hue means "you can act here".                     |
| `--color-link-hover`    | `#006a91` / `#a5dbef` | A link under the pointer: one step brighter, in the same hue.                                                                |
| `--color-focus`         | `#004963` / `#7cc8e4` | Focus ring on every control; 3:1 against every surface it sits on.                                                           |
| `--color-primary`       | `#004963` / `#7cc8e4` | Fill of the one primary action on a screen.                                                                                  |
| `--color-primary-hover` | `#012b3a` / `#a5dbef` | Hover fill of the primary button.                                                                                            |
| `--color-on-primary`    | `#ffffff` / `#012b3a` | Text on the primary fill.                                                                                                    |
| `--color-crit`          | `#8e0b21` / `#ffb4ae` | Error text and destructive wording on a critical background.                                                                 |
| `--color-crit-bg`       | `#fde8e6` / `#3d1518` | Background of error banners, badges and field errors.                                                                        |
| `--color-crit-fill`     | `#c70a24` / `#d92d3a` | Fill of the destructive button and the unread count chip.                                                                    |
| `--color-ok`            | `#0c5132` / `#a6f4c5` | Success text on a success background.                                                                                        |
| `--color-ok-bg`         | `#d3f5e2` / `#0f3a2b` | Background of success banners, badges and published states.                                                                  |
| `--color-info`          | `#0a4f78` / `#b3dbff` | Information text on an information background.                                                                               |
| `--color-info-bg`       | `#dcedfa` / `#0e3140` | Background of notices and drop targets.                                                                                      |
| `--color-warn`          | `#574000` / `#ffe680` | Warning text (needs attention, pending approval).                                                                            |
| `--color-warn-bg`       | `#fff0bd` / `#3b3300` | Background of warnings and the "previewing as" strip.                                                                        |
| `--color-neutral-bg`    | `#e4e9eb` / `#272626` | Background of neutral badges (status without a colour meaning).                                                              |
| `--color-nav`           | `#ffffff` / `#1a1919` | Sidebar panel and the phone menu.                                                                                            |
| `--color-nav-on`        | `#dcebf0` / `#23343b` | Fill of the current sidebar item; paired with heavier weight and a petrol icon so colour is not the only marker.             |
| `--tint-map`            | `#e4edf0` / `#1c2326` | Quiet ground behind the connection map on Integrations; cool, so the red of a broken connection stands out.                  |
| `--logo`                | `#fc4842` / `#ff6a63` | The mark and nothing else. Never a button, link, text or badge: there red means an error.                                    |

## Type

Typeface: Inter Variable, self-hosted (`@fontsource-variable/inter`). Reason: a neutral, tall-x-height face that stays legible at 13px in dense tables, and the one the approved prototype uses. Self-hosting avoids a network call at build or run time. Bricolage Grotesque Variable (`@fontsource-variable/bricolage-grotesque`, self-hosted, OFL) carries headings and the product name: the owner asked for the pairing their AppCycle product uses, so the two read as one family. Monospace appears only for file paths and Markdown source, using the system mono stack.

| Token                  | Value                       | Purpose                                                            |
| ---------------------- | --------------------------- | ------------------------------------------------------------------ |
| `--font-sans`          | Inter Variable, system sans | All interface text.                                                |
| `--font-display`       | Bricolage Grotesque, Inter  | Page titles, card headings, the product name and the Home figures. |
| `--font-mono`          | system monospace            | File paths, commit ids and the Markdown editor only.               |
| `--text-xs`            | 12px / 16px                 | Table headers, badges, help lines, counts.                         |
| `--text-sm`            | 13px / 20px                 | Default body and control text in the dense app UI.                 |
| `--text-md`            | 14px / 22px                 | Lead paragraphs, dialog titles, empty-state headings.              |
| `--text-lg`            | 20px / 24px                 | The single page title (`h1`) on each screen.                       |
| `--font-weight-medium` | 550                         | Buttons, nav items, labels: reads as interactive without shouting. |
| `--font-weight-strong` | 650                         | Page titles, current nav item, card headings.                      |

Each size carries its line height (`--text-xs--line-height` and so on), shown after the slash.

On touch screens and below 760px inputs use 16px so phone browsers do not zoom on focus.

## Spacing

A 4px base with seven steps. Page padding is 24px on desktop and 12px to 16px on a phone; section gaps are 16px, tight groups 8px. Cards use 16px inside.

| Token           | Value | Purpose                                             |
| --------------- | ----- | --------------------------------------------------- |
| `--space-1`     | 4px   | Gap between an icon and its label, inside badges.   |
| `--space-2`     | 8px   | Gap between related controls in a row.              |
| `--space-3`     | 12px  | Padding of rows, dialog fields and compact cards.   |
| `--space-4`     | 16px  | Card padding and the gap between cards.             |
| `--space-5`     | 24px  | Page padding and the gap between page sections.     |
| `--space-6`     | 32px  | Space below the page content, before the footer.    |
| `--space-7`     | 40px  | Vertical padding of empty and error states.         |
| `--spacing-tap` | 44px  | Minimum touch target on coarse pointers and phones. |

## Radius

Three radii, never a pill on a container, plus one larger radius for the two panels beside the page and what belongs to the chat. Small stays small so controls look like controls.

| Token            | Value | Purpose                                                                                                                                                                                        |
| ---------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--radius-sm`    | 6px   | Tags, keyboard hints, inline chips inside a control.                                                                                                                                           |
| `--radius-md`    | 8px   | Buttons, inputs, selects, badges, menu items.                                                                                                                                                  |
| `--radius-lg`    | 12px  | Cards, dialogs and sheets: the containers.                                                                                                                                                     |
| `--radius-panel` | 24px  | The sidebar and the assistant's panel, the message field, the person's own words and the suggestions. A field of one row is round at this size, which sets it apart from the fields of a form. |

## Elevation

Almost everything sits flat on the page. Only things that float above it get a shadow (R-12). Cards and buttons use an inset hairline instead of a drop shadow.

| Token                                                                                                  | Purpose                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--shadow-card`                                                                                        | Cards: a one-pixel inset edge plus a faint bottom line; the card is part of the page.                                                                                                                  |
| `--shadow-control`                                                                                     | Buttons and quiet controls: an even inset edge and, in light, one pixel of lift, so they read as pressable without a heavy bottom line.                                                                |
| `--shadow-pop`                                                                                         | Dialogs, sheets, menus and toasts: the only drop shadow, because they cover the page.                                                                                                                  |
| `--shadow-panel`                                                                                       | The sidebar panel: a soft lift, because it stands off the page edge; in dark mode an inset edge instead.                                                                                               |
| `--shadow-field`                                                                                       | The assistant's message field: a hairline and a soft lift, because it stands over the end of the page and is no field of a form. In dark a lighter hairline does most of the work.                     |
| `--elevation-card`, `--elevation-control`, `--elevation-pop`, `--elevation-panel`, `--elevation-field` | The value behind each shadow above, one for light and one for dark. Tailwind copies shadow values into its classes, so only a variable behind them can follow the theme.                               |
| `--select-arrow`                                                                                       | The small arrow in native dropdowns, one drawing for light and one for dark, because a background picture cannot take the text colour. It is the same shape as the arrow of the Studio's own dropdown. |

Backdrop blur is not used anywhere (R-10).

## App marker colours

Each app has its own colour, shown only as a 10px square marker (with the app name always next to it, so colour is never the only signal). The four colours below are defaults for the four apps known today. An app's real colour comes from its record; the fallback is `--app-none`. The marker is a non-text interface part, so each colour has 3:1 against the surface in both themes.

| Token              | Light / dark          | Purpose                                            |
| ------------------ | --------------------- | -------------------------------------------------- |
| `--app-gridora`    | `#00806f` / `#3fc1ad` | Marks Gridora posts, files and calendar entries.   |
| `--app-odoosync`   | `#7a4fd1` / `#b79cf2` | Marks OdooSync entries.                            |
| `--app-fraudguard` | `#c4501b` / `#f08f5e` | Marks FraudGuard entries.                          |
| `--app-invizoai`   | `#9a6a00` / `#e3b341` | Marks Invizo AI entries.                           |
| `--app-none`       | `#757575` / `#9a9a9a` | Marks anything with no app (workspace-wide items). |

Each network's own mark has its own colour, with the value Simple Icons lists for it. The drawings come from there too (CC0) and are used unchanged at 13 to 18px on Accounts, the calendar, the queue and Compose. The network's name always stands beside them, on the tight calendar tiles as hidden text for screen readers. LinkedIn, X and Threads are white in dark, because their own colour would hardly show there. Every colour has 3:1 against the two backgrounds the marks stand on.

| Token              | Light / dark          | Purpose                             |
| ------------------ | --------------------- | ----------------------------------- |
| `--mark-x`         | `#000000` / `#ffffff` | The X mark beside its name.         |
| `--mark-linkedin`  | `#0a66c2` / `#ffffff` | The LinkedIn mark beside its name.  |
| `--mark-facebook`  | `#0866ff` / `#0866ff` | The Facebook mark beside its name.  |
| `--mark-instagram` | `#ff0069` / `#ff0069` | The Instagram mark beside its name. |
| `--mark-youtube`   | `#ff0000` / `#ff0000` | The YouTube mark beside its name.   |
| `--mark-bluesky`   | `#1185fe` / `#1185fe` | The Bluesky mark beside its name.   |
| `--mark-threads`   | `#000000` / `#ffffff` | The Threads mark beside its name.   |

## Chart colours

Each channel has one colour in every chart of Home, whatever the filter shows, so a line never changes colour when another one goes. Every pair of the eight was checked, not only neighbours, because lines cross: at least 15 apart for full colour vision and 8 for red and green blindness (OKLab, x100), and 3:1 against the card, in both themes. X is the one line without a hue; its lightness sets it apart. Colour is never the only sign: every line also has its own mark (disc, square, diamond, triangle, filled or hollow) in the legend, at its highest point and at the day under the pointer, and the legend can show one channel alone.

| Token               | Light / dark          | Purpose                                                                          |
| ------------------- | --------------------- | -------------------------------------------------------------------------------- |
| `--chart-blog`      | `#046c46` / `#207b54` | Line of the blog. A green, the hue it had when the Studio's own colour was teal. |
| `--chart-x`         | `#012b3a` / `#ffffff` | Line of X. The text ink, as in the owner's reference.                            |
| `--chart-linkedin`  | `#3265f3` / `#1777b8` | Line of LinkedIn. Blue, the hue people know it by.                               |
| `--chart-facebook`  | `#5f3d8e` / `#7c64fe` | Line of Facebook. Violet, because LinkedIn holds the blue.                       |
| `--chart-instagram` | `#f84b9f` / `#c72da2` | Line of Instagram.                                                               |
| `--chart-youtube`   | `#b71c0e` / `#de1d3f` | Line of YouTube.                                                                 |
| `--chart-bluesky`   | `#3d9bc3` / `#2aa9a9` | Line of Bluesky (hidden for now, decision 205).                                  |
| `--chart-threads`   | `#be7f49` / `#bb8b45` | Line of Threads (hidden for now, decision 205).                                  |

## Motion

| Token            | Value | Purpose                                                                       |
| ---------------- | ----- | ----------------------------------------------------------------------------- |
| `--motion-fast`  | 120ms | Hover and press colour changes.                                               |
| `--motion-sheet` | 180ms | Slide of the mobile menu sheet and the side sheets. Off under reduced motion. |
| `--motion-link`  | 420ms | A line of the connection map filling in when that part becomes connected.     |

## Integrations page

Reading this as: a setup screen for an Owner who joins the Studio to GitHub once, and later checks that it still works, in the Studio's navy and petrol style, dial ENERGY 2 / RHYTHM 2 / MOTION 2.

- Focal point and motif: the connection map (`connection-map.tsx`), the road a post takes from the Studio through GitHub to the blog repository. A part has a dashed edge until it exists, a ring while it is the step on screen, and a tick once it is done, so the picture is the setup progress. The three parts are the real ones, not a template of three steps; each also says its state in words for screen readers.
- It answers to the person: the repository and the branch appear in the map while they are chosen, before anything is sent, and it says when an account waits for approval.
- Colour with a meaning: the quiet ground while things are being joined or work, the critical background and a broken line when GitHub took the access away.
- Motion with a purpose: a line fills once when its part is connected. While the Studio reads from GitHub, a mark runs from the repository to the Studio, at most five times (4.5 seconds). Nothing moves on its own.
- The page shows one button, "Connect with GitHub". It goes to GitHub at once: the account or organization is chosen there, never in the Studio. One small line under the button prepares for GitHub's first page, which says "Create GitHub App" and names the person's own account.
- What the App can do stands in that window, because the person is about to agree to exactly that on GitHub. It matches `buildManifest()`.
- Per-app controls are switches, not checkboxes, because they save at once. The whole row turns the switch.
- The tiles have a shadow because they stand on the tinted map; the cards around them stay flat.

## Accounts list

Reading this as: the page of a small team that looks up which accounts it has and what each one posts for, and now and then adds one, in the Studio's navy and petrol style, dial ENERGY 1 / RHYTHM 2 / MOTION 1.

- Focal point: the accounts, each with its own picture and the network's mark on its corner. People know their pages by the picture, and it tells three Facebook Pages apart where three equal marks did not.
- What an account posts for is an answer on a button, "Whole company" or "Gridora and 2 more", with a tick per app behind it. The grid of ticks it replaces was mostly empty boxes and grew sideways with every website.
- Two parts of unequal weight: the accounts, and beside them "Add an account" with every network in a fixed order. A network stands in one place from its setup to its fifth account. Below 896px of the list's own width the second part goes under the first; without accounts it is the whole page.
- The normal state is not repeated in every row: the first line says that all accounts can post. Red marks only an account that cannot, and that account stands first. "Queue paused" stands in a row only when other queues run.
- The dashed line of the setup popup returns in small beside "Set up needed", and fills as steps are ticked. It says the same as the words next to it.
- One fact per network before the work starts: what costs money, who reviews, what stays private. No time is promised, because nobody can know how long a portal takes.
- A tick is saved when it is made, with Undo in the message, so there is no Save button to forget and the panel stays open for the next tick. The last tick of an account cannot be removed, and the panel says why.
- The filled button appears only for the one next step: a single network that waits for the first account of the page, the accounts just found, or a new sign-in.
- An app's colour square is shown only for an app that has a colour. A row of equal grey squares told nobody anything.

## Compose

Reading this as: a desk for the person who writes one post for several networks, in the Studio's navy and petrol style, dial ENERGY 2 / RHYTHM 2 / MOTION 1. The owner approved the prototype `docs/prototypes/compose.html`.

- Focal point: the text, on one sheet with everything that belongs to it. There is no box in a box and no box "Post settings"; a link and a first comment open where they are used.
- Motif: the preview is the page people will see, and it is written in. A network's problem stands on its own preview, with the button that solves it, not in a list somewhere else.
- The words past a limit are marked in the text itself, because "68 too many" does not say where to cut.
- One filled button. It is named after what "When" says, so nobody has to choose between four ways to send.
- Red is only for what stops the post, yellow for what is left away without stopping it. A network without a problem has a tick and no colour.
- On a phone the sheet and the previews are two tabs, and "When" with the send button stay at the foot of the screen, above the assistant's field.
- The page for a client has the previews and one question, "Does this post look good?". It shows nothing else of the Studio, because the reader has no account and no use for it.

## Network setup popup

Reading this as: a guide for an Owner who has the network's developer portal open in another tab and moves between the two, in the Studio's navy and petrol style, dial ENERGY 2 / RHYTHM 2 / MOTION 2.

- Focal point and motif: the road from Integrations, standing up. A step has a dashed edge until it is done, a ring while it is open, and then a tick with a filled line to the next step. The number of steps is what the network needs, three for X and five for Threads.
- One step is open at a time, because the person does one thing in the portal at a time. Every step can be opened in any order, so someone who already has an app goes straight to the last one.
- What to set is a list of the portal's own field names with the value beside each. Only what is pasted or searched for has a copy button.
- A question at the top changes the steps where the network has two kinds of app: LinkedIn (profiles or company pages) and Facebook (with or without Instagram).
- Yellow is for what costs money, cannot be undone or is easily missed. Blue is for what is good to know.
- The footer stays in view with the count of finished steps and the link to the portal. The popup hangs from the top of the window, so its heading does not move when a step opens.
- Motion with a purpose: the line fills once when a step is ticked, and a step's content drops 6px from its heading. No fade, so the text can be read from the first frame.

## The assistant

Reading this as: a helper that stands beside the work, for the same small marketing team, in the arrangement of Shopify's Sidekick because the owner asked for it by name, dial ENERGY 1 / RHYTHM 2 / MOTION 1.

- Closed it is one row at the foot of the page, 512 px wide and centred: add, the words, send, a thin line, and the icon that opens the panel. What is sent from it opens the panel too. It takes room at the end of the page, so it never lies on the last button for good. On a touch screen it is one button, because the chat fills the screen there. On Home it is a part of the page, above "Needs your attention", with suggestions under it until there is a chat, on a phone in one row to swipe, so the page itself stays in view.
- The field has no edge like the fields of a form, only a hairline and a soft shadow. With the focus it gets one line of 2 px in the colour of form borders, not a border and a ring: it has the focus most of the time, and the accent there would pull the eye off the answer. The model stands in it as quiet text, because it is a setting and not the next step.
- Who gets to read the chat is said in the menu of the models, where the provider is chosen, and once in an empty chat. Under the field it was read at every message and then by nobody.
- Files stand above the words as small chips, a picture with its picture. "Copy" is an icon: the answer above says what is copied, and the tooltip and the screen reader say the word.
- Open it is a panel 384 px wide with the shape and shadow of the sidebar, so the page stands between the two. Under 1240 px there is no room for three columns and it lies over the right side of the page; on a phone it fills the window.
- The accent is on Apply, or on "Start review" when several changes wait. The person's words stand in a grey box on the right, grey because the blue tint means hovered or selected. The assistant's stand free on the left, without a picture, a name or a sparkle: it is a tool, not a person.
- What was read is a small grey line with a tick, so the person can see where an answer comes from.

## Docs

Reading this as: the paper of a small team, where plans and notes are written and read for hours, in the Studio's navy and petrol style, dial ENERGY 1 / RHYTHM 2 / MOTION 1. The owner approved the prototype `docs/prototypes/marketing.html` and asked for something "like Notion" by name.

- Focal point: the title and the text on one white sheet, in a narrow column. Nothing stands in the text that is not of the text: the handle of a block shows at the pointer or the caret, the bar for bold and links only over marked words.
- Motif: a block that shows the Studio, a post with its state or ideas with their stage. It is the reason to write a plan here and not elsewhere, so it is the only thing in the text with a frame of its own.
- The tree stands beside the sheet and is quieter than it: no boxes, the open doc marked by tint and weight. "Only me" is a part of its own, so nobody has to remember which doc is private; the private doc says it again under its title.
- Who else is here is said in words above the doc and shown as a caret with a name. Four tones of the state colours, because more people are rarely in one paragraph. On a phone the caret has no name, for want of room.
- "Saved" is always in the same place and always a word. Yellow only when something waits or a doc is locked.
- On a phone the tree is the page before the doc, the bar of blocks stands above the keyboard, and menus come up as sheets. Nothing needs a drag: each block has "Move up" and "Move down".
- Printed, it is paper: the name of the company, the text and page numbers, without the Studio around it.

## Tables

Reading this as: a table inside a doc for a small agency team, in the Studio's own calm language, dial ENERGY 1 / RHYTHM 2 / MOTION 1. "Like Notion" is the owner's wish and holds for what it does.

- Focal point: the rows. The lines between them are hairlines, there is no box around the table and no second colour in the head. Views stand above it as tabs, and filter, order and columns are words, because three small pictures would have to be learned.
- Colour stands only on choices, in the five tones that states have everywhere in the Studio, and the word stands in each. A board has the same colours as a dot beside the name of a column, not as a tinted column.
- A cell looks like text until somebody is in it. Then it has the focus line of every field, and the keyboard goes on as in a sheet: arrows between cells, Enter to write, Escape to leave.
- On a phone the name of a row stands still while the columns move under the thumb, and a cell opens a sheet. Nothing needs a drag: a card on a board has "Move to".
- In the Calendar a row has a hairline and no app colour, so posts stay what the eye finds first.

## Tasks

Reading this as: the work of a small agency, looked at several times a day by the people who do it, in the Studio's own calm language, dial ENERGY 1 / RHYTHM 2 / MOTION 1. The prototype was approved before.

- Focal point: the names of the tasks. "My tasks" is a list in the order of days, because the question there is "what now". A project asks "where does it stand", so its states make the groups of the list and the columns of the board.
- Colour stands only where somebody has to act: late, urgent and high. Each has its word, and late has the number of days. States have no colours, because their names are the team's own and a colour would claim a meaning.
- A task opens in a panel beside the list, so the place in the list is not lost. On a phone the panel is the whole page.
- On a phone the columns of the board stand below each other, and "Move" does what dragging does on a desk.
- The timeline is six weeks and not a chart of dependencies: a small team asks which weeks are full.
- In the Calendar a task has a hairline and no app colour, as a row of a table has, and says "Late" when its day has passed.

## People and their pictures

A person is a round picture beside their name: 28 px in the top bar, 36 px in a list, 64 px on Settings. Round, because every app marker is square, so a person and an app are never mistaken for each other. Without a picture the initials stand on the neutral tint, in one colour for everyone: a colour per person would look like it means something.

## Icons

Decision: no icon library. Lucide (and its look-alikes) is not used, because its recognisable thin-stroke set is the default-icon tell (antislop R-04) and nothing in a content studio needs 1,500 glyphs.

Instead `packages/ui/src/icons.tsx` holds a small hand-drawn set taken from the approved prototype: 20px grid, 1.8px round-cap stroke, `currentColor`. Each glyph exists for one function and is `aria-hidden` next to a visible or screen-reader name: menu, close, search, sun, moon, system (monitor), chevron down, chevron left, check, plus, alert, info, lock, plus one glyph per sidebar page (home, docs, posts, blog plan, files, social posts, compose, calendar, queue, content plan, accounts, integrations, API & MCP, team, activity, settings), drawn for that page and not reused, and a selector (up and down chevrons) on the app switcher. The collapsed sidebar shows the same page icon alone with a tooltip and an accessible name. If a screen needs a glyph that is not in the set, it gets a text label instead until one is drawn with a written reason.

Social posts has a paper plane, for what is sent: Posts beside it has the written sheet, and Compose the pen.

Two belong to the figures on Home: a line that climbs and one that falls, in front of "Up 2 from 0" and "Down 3 from 4". They say the direction before the words are read, and the words say it without them. The buttons on those cards have no icon.

Two were added for the connection map on Integrations, where a tile without a picture would not read as a place: a repository (a bound book with a bookmark, drawn on the same grid) and GitHub's own mark, unchanged, from its Octicons set (MIT). The GitHub mark is not redrawn in our stroke, because a redrawn logo is a wrong logo, and it appears only where the Studio names its connection to GitHub.

Nine belong to Docs: an open book for the page, a sheet with a folded corner for one doc, a speech bubble for comments, six dots to hold a block, an arrow down beside the one that goes up, and the blocks that had no picture yet (text, toggle, note, line). In the list that "/" opens they are found faster than words, and the word stands beside each.

Seven belong to the assistant: an arrow up (send), a square (stop), two arrows apart and two together (expand and collapse), three dots (options of one chat), a window with its right part marked (opens the panel, which stands there) and two sheets (copy the answer above; the owner asked for the icon in place of the word). The first two stand in a round button in the field, the only round buttons with a colour, because that place has no room for a word; each has its name for screen readers.

The bell stands in front of "Notifications" in the top bar. A phone has no room for that word beside the menu, search and theme buttons, so there the bell stands alone with the word as its accessible name and the unread count beside it.

## Logo

A combination mark: the drawn mark plus "Pressizo" in Bricolage Grotesque. The mark (`Logomark` in `packages/ui/src/icons.tsx`) is a sheet of paper running over a press roller, and the sheet makes the P of Pressizo. Its foot is cut at a slant like the tail of a speech bubble: the press for the blog, the bubble for the social posts. The owner asked for a new logo and colour made with UI/UX Pro after looking at Postiz and similar tools. It was drawn by hand as SVG, not generated.

It replaced a P cut out of a teal speech bubble, because Publer has a P in a teal shape and Postiz a P on a card. The new P stands free, with no card, shield or bubble around it, and the bowl stays open where the sheet ends.

It uses one colour, a coral (`--logo`), in one weight. The bowl, the space inside it and the roller share one centre, so the gap around the roller is even, and the roller is still a separate dot at 16px. Leave free space around it of at least the width of its stem. Do not put it in a gradient, tilt it, or close the bowl. The favicon (`apps/web/src/app/icon.svg`) and the picture in the README (`docs/pictures/icon.svg`) are the same drawing, and a test keeps the three in step. Trademark clearance has not been checked, neither for the mark nor for the name Pressizo.

## Writing

Plain, specific, short. Buttons name the action ("Save post", not "Submit"). Empty, error and loading states say what happened and the next step. No em dashes, no en dashes as dashes, no invented numbers or people. The message catalogue (task 4.4) holds shared text.
