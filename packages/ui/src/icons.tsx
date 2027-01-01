import type { ReactNode, SVGProps } from "react";

/*
  A small drawn set, not an icon library. 20px grid, 1.8px round stroke, currentColor.
  Each glyph is decoration next to a name, so it is hidden from screen readers.
  See docs/design-read.md, "Icons".
*/
function Glyph({
  children,
  size = 20,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

export const MenuIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M3.5 6h13M3.5 10h13M3.5 14h13" />
  </Glyph>
);
export const CloseIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m5.5 5.5 9 9m0-9-9 9" />
  </Glyph>
);
export const SearchIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="9" cy="9" r="5.5" />
    <path d="m13 13 3.5 3.5" />
  </Glyph>
);
/** The notifications button in the top bar; on a phone it stands there without its word. */
export const BellIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.3H4z" />
    <path d="M8.4 17.2a2 2 0 0 0 3.2 0M10 4.5V3" />
  </Glyph>
);
export const SunIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="10" cy="10" r="3.5" />
    <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
  </Glyph>
);
export const MoonIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M15.5 12.5A6 6 0 0 1 7.5 4.5a6 6 0 1 0 8 8z" />
  </Glyph>
);
export const SystemIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3" y="4" width="14" height="9.5" rx="1.8" />
    <path d="M7 16.5h6M10 13.5v3" />
  </Glyph>
);
export const ChevronDownIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m5.5 8 4.5 4.5L14.5 8" />
  </Glyph>
);
export const ChevronLeftIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M12 5 7 10l5 5" />
  </Glyph>
);
export const ChevronRightIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m8 5 5 5-5 5" />
  </Glyph>
);
export const CheckIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m4.5 10.5 3.5 3.5 7.5-8" />
  </Glyph>
);
export const PlusIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M10 4.5v11M4.5 10h11" />
  </Glyph>
);
/** Sends a message. */
export const ArrowUpIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M10 15.5v-11M5.2 9.3 10 4.5l4.8 4.8" />
  </Glyph>
);
export const StopIcon = (p: IconProps) => (
  <Glyph {...p} fill="currentColor">
    <rect x="6" y="6" width="8" height="8" rx="1" />
  </Glyph>
);
export const ExpandIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M11.5 4h4.5v4.5M16 4l-4.8 4.8M8.5 16H4v-4.5M4 16l4.8-4.8" />
  </Glyph>
);
export const CollapseIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M15.7 8.8h-4.5V4.3M11.2 8.8 16 4M4.3 11.2h4.5v4.5M8.8 11.2 4 16" />
  </Glyph>
);
/** The assistant's panel beside the page: a window with its right part marked. */
export const SidePanelIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3.5" y="4" width="13" height="12" rx="2.6" />
    <path d="M12.6 7.2v5.6" />
  </Glyph>
);
/** Copies the answer above it. */
export const CopyIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="7.5" y="7.5" width="9" height="9" rx="1.8" />
    <path d="M4.9 12.5h-.2a1.2 1.2 0 0 1-1.2-1.2V5.3a1.8 1.8 0 0 1 1.8-1.8h6a1.2 1.2 0 0 1 1.2 1.2v.2" />
  </Glyph>
);
/** More options of one row. */
export const MoreIcon = (p: IconProps) => (
  <Glyph {...p} strokeWidth={2.6}>
    <path d="M4.5 10v.01M10 10v.01M15.5 10v.01" />
  </Glyph>
);
export const AlertIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M10 3.5 17 16H3z" />
    <path d="M10 8.5v3.2M10 13.8v.1" />
  </Glyph>
);
export const InfoIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 9v4.5M10 6.5v.1" />
  </Glyph>
);
export const LockIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="5" y="9" width="10" height="7.5" rx="1.5" />
    <path d="M7.5 9V7a2.5 2.5 0 0 1 5 0v2" />
  </Glyph>
);

/* Page glyphs for the sidebar. Same 20px grid and stroke as the set above. */
export const HomeIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M3.5 9.2 10 3.8l6.5 5.4V16a.8.8 0 0 1-.8.8H4.3a.8.8 0 0 1-.8-.8z" />
    <path d="M8 16.8v-4.6h4v4.6" />
  </Glyph>
);
export const PostsIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5 3.5h7l3 3v10a.8.8 0 0 1-.8.8H5.8a.8.8 0 0 1-.8-.8V4.3a.8.8 0 0 1 .8-.8z" />
    <path d="M12 3.5v3h3M7.5 10.5h5M7.5 13.5h5" />
  </Glyph>
);
/** One post going out to several places: the paper plane says "sent", which no other page is about. */
export const SocialPostsIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M16.5 3.5 3.5 8.6l5 2.9 2.9 5z" />
    <path d="m8.5 11.5 3.6-3.6" />
  </Glyph>
);
export const CategoriesIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M3.5 4.3v5.3l6.9 6.9a.8.8 0 0 0 1.1 0l5-5a.8.8 0 0 0 0-1.1L9.6 3.5H4.3a.8.8 0 0 0-.8.8z" />
    <circle cx="7" cy="7" r="1" />
  </Glyph>
);
export const FilesIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3.5" y="4.5" width="13" height="11" rx="1.6" />
    <circle cx="7.6" cy="8.4" r="1.2" />
    <path d="m3.8 14.2 3.7-3.4 3 2.6 2.2-1.8 3.2 2.6" />
  </Glyph>
);
export const ComposeIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M4 16l.8-3.4L13.2 4.2a1.6 1.6 0 0 1 2.3 0l.3.3a1.6 1.6 0 0 1 0 2.3L7.4 15.2z" />
    <path d="m11.8 5.6 2.6 2.6" />
  </Glyph>
);
export const CalendarIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3.5" y="4.8" width="13" height="11.7" rx="1.6" />
    <path d="M3.5 8.6h13M7 3.2v3M13 3.2v3" />
  </Glyph>
);
export const QueueIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9" />
    <circle cx="4" cy="5.5" r=".6" />
    <circle cx="4" cy="10" r=".6" />
    <circle cx="4" cy="14.5" r=".6" />
  </Glyph>
);
export const PlanIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3.5" y="3.5" width="5.5" height="7" rx="1.2" />
    <rect x="11" y="3.5" width="5.5" height="4" rx="1.2" />
    <rect x="11" y="9.5" width="5.5" height="7" rx="1.2" />
    <rect x="3.5" y="12.5" width="5.5" height="4" rx="1.2" />
  </Glyph>
);
export const AccountsIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="10" cy="7.4" r="3" />
    <path d="M4.2 16.2c.6-2.8 2.9-4.4 5.8-4.4s5.2 1.6 5.8 4.4" />
  </Glyph>
);
export const PlugIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M7.5 3.5v4M12.5 3.5v4M5.5 7.5h9v2.2a4.5 4.5 0 0 1-9 0zM10 14.2v2.3" />
  </Glyph>
);
export const PeopleIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="7.6" cy="7.6" r="2.6" />
    <path d="M2.8 15.8c.5-2.4 2.4-3.8 4.8-3.8s4.3 1.4 4.8 3.8" />
    <path d="M12.8 5.3a2.4 2.4 0 0 1 0 4.6M14.2 12.2c1.7.4 2.7 1.7 3 3.6" />
  </Glyph>
);
export const ActivityIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="10" cy="10" r="6.6" />
    <path d="M10 6.2V10l2.6 1.6" />
  </Glyph>
);
export const SettingsIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M3.5 6.5h8M15 6.5h1.5M3.5 13.5H5M8.5 13.5h8" />
    <circle cx="13" cy="6.5" r="1.7" />
    <circle cx="6.7" cy="13.5" r="1.7" />
  </Glyph>
);

/** The editor toolbars. Each picture is the thing the button makes. */
export const BulletListIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M8 5.5h8M8 10h8M8 14.5h8M4.2 5.5h.01M4.2 10h.01M4.2 14.5h.01" />
  </Glyph>
);
export const NumberListIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M9 5.5h7M9 14.5h7M3.5 4.2l1.3-.9v4.4M3.4 12.9c.2-1.3 2.5-1.3 2.5.1 0 1-2.5 1.9-2.5 3.3h2.6" />
  </Glyph>
);
export const TableIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3" y="4" width="14" height="12" rx="1.8" />
    <path d="M3 8h14M3 12h14M8.5 8v8" />
  </Glyph>
);
export const TaskListIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m3 5.5 1.3 1.3L7 4M10 5.5h6.5M10 14.5h6.5" />
    <rect x="3.2" y="12.6" width="3.6" height="3.6" rx="0.8" />
  </Glyph>
);
export const LinkIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9" />
    <path d="M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9" />
  </Glyph>
);
export const QuoteIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M8 6c-2.6.6-4 2.5-4 5v2.5h4V10H5.5M16 6c-2.6.6-4 2.5-4 5v2.5h4V10h-2.5" />
  </Glyph>
);
/** Beside a Home figure that went up or down against the period before. */
export const TrendUpIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m3.5 14 4.5-4.5 3 3 5.5-6M12.5 6.5h4v4" />
  </Glyph>
);
export const TrendDownIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M3.5 6 8 10.5l3-3 5.5 6M12.5 13.5h4v-4" />
  </Glyph>
);
export const CodeIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M7 6 3.5 10 7 14M13 6l3.5 4-3.5 4" />
  </Glyph>
);
/** The MCP page: a window with a prompt, where Claude Code lives. */
export const PromptIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
    <path d="m6 8 2.5 2.5L6 13M11 13h3" />
  </Glyph>
);
export const UndoIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M7 4 3.5 7.5 7 11M3.5 7.5H12a4.2 4.2 0 0 1 0 8.5H8" />
  </Glyph>
);
export const RedoIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M13 4l3.5 3.5L13 11M16.5 7.5H8A4.2 4.2 0 0 0 8 16h4" />
  </Glyph>
);
export const EmojiIcon = (p: IconProps) => (
  <Glyph {...p}>
    <circle cx="10" cy="10" r="6.7" />
    <path d="M7.3 11.8c1.3 1.8 4.1 1.8 5.4 0M7.8 8h.01M12.2 8h.01" />
  </Glyph>
);

/** The page Tasks: a sheet on a board with a tick. The list with a tick stands for to-dos in a doc. */
export const TasksIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M7.5 4.5H5.3a.8.8 0 0 0-.8.8v10.4a.8.8 0 0 0 .8.8h9.4a.8.8 0 0 0 .8-.8V5.3a.8.8 0 0 0-.8-.8h-2.2" />
    <rect x="7.5" y="3" width="5" height="3" rx="0.8" />
    <path d="m7.4 11.2 1.9 1.9 3.5-3.8" />
  </Glyph>
);
/** The page Docs: an open book, because the sheet with lines already stands for posts. */
export const DocsIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M10 5.4C8.4 4.2 6.2 3.9 3.5 4v11.2c2.7-.1 4.9.2 6.5 1.4 1.6-1.2 3.8-1.5 6.5-1.4V4c-2.7-.1-4.9.2-6.5 1.4zM10 5.4v11.2" />
  </Glyph>
);
/** One doc in a list, and a doc inside another. */
export const DocIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5 4.3a.8.8 0 0 1 .8-.8H12l3 3v9.2a.8.8 0 0 1-.8.8H5.8a.8.8 0 0 1-.8-.8z" />
    <path d="M12 3.5v3h3" />
  </Glyph>
);
/** Comments on a doc or a block. */
export const CommentIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5 4.5h10A1.5 1.5 0 0 1 16.5 6v6A1.5 1.5 0 0 1 15 13.5H9.5L6 16.5v-3H5A1.5 1.5 0 0 1 3.5 12V6A1.5 1.5 0 0 1 5 4.5z" />
  </Glyph>
);
/** Holds a block: drag it, or press it for its menu. */
export const GripIcon = (p: IconProps) => (
  <Glyph {...p} strokeWidth={2.4}>
    <path d="M7.5 5v.01M12.5 5v.01M7.5 10v.01M12.5 10v.01M7.5 15v.01M12.5 15v.01" />
  </Glyph>
);
/** Moves a block one place down; the way up is the arrow that also sends. */
export const ArrowDownIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M10 4.5v11M5.2 10.7l4.8 4.8 4.8-4.8" />
  </Glyph>
);
/** A line that opens: the sign of the block "Toggle". */
export const ToggleIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m4 4.5 3.5 3L4 10.5zM10 7.5h6.5M10 12h6.5M10 16h4" />
  </Glyph>
);
/** The block "Note": words in a box. */
export const NoteIcon = (p: IconProps) => (
  <Glyph {...p}>
    <rect x="3" y="4.5" width="14" height="11" rx="1.8" />
    <path d="M6.5 8.5h7M6.5 11.5h4.5" />
  </Glyph>
);
/** The block "Line". */
export const RuleIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M3.5 10h13M6 5.5h8M6 14.5h8" strokeOpacity={0.45} />
    <path d="M3.5 10h13" />
  </Glyph>
);
/** Plain text, as a kind of block. */
export const TextIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M4.5 6V4.5h11V6M10 4.5v11M8 15.5h4" />
  </Glyph>
);

/** A repository: a bound book with the bookmark GitHub uses for one. Only on the Integrations map. */
export const RepositoryIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="M5.8 3.5h9.7v13H5.8A1.8 1.8 0 0 1 4 14.7V5.3a1.8 1.8 0 0 1 1.8-1.8z" />
    <path d="M4 14.7a1.8 1.8 0 0 1 1.8-1.8h9.7M8 3.5V9l1.8-1.3L11.6 9V3.5" />
  </Glyph>
);

/**
  GitHub's own mark, unchanged, from its Octicons set (MIT). Used only where the Studio names its connection to GitHub;
  a redrawn version would be a wrong logo.
*/
export function GitHubMark({ size = 20, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  );
}

/** Up and down chevrons: this control opens a list to choose from. */
export const SelectorIcon = (p: IconProps) => (
  <Glyph {...p}>
    <path d="m6.5 7.8 3.5-3.5 3.5 3.5M6.5 12.2l3.5 3.5 3.5-3.5" />
  </Glyph>
);

/**
  The Pressizo mark: a sheet of paper running over a press roller, which makes the P. Its foot is cut like the tail of
  a speech bubble. Bowl and roller share one centre. One colour, the coral of `--logo`. The favicon in apps/web/src/app/icon.svg and
  docs/pictures/icon.svg are the same drawing: change all three together.
*/
export function Logomark({ size = 28, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="var(--logo)"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M5 13a11 11 0 1 1 11 11h-2v-5.3a5.8 5.8 0 1 0-3.8-5.7v12.3L5 30.5z" />
      <circle cx="16" cy="13" r="3.2" />
    </svg>
  );
}
