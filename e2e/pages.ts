import { allNavItems, allPages } from "../apps/web/src/lib/nav";

/** The ones with their own entry in the sidebar. Roles, for example, is a tab of Team. */
export const SIDEBAR_PAGES = allNavItems().map((i) => ({ path: i.href, label: i.label }));

/** Parts of a page that stand under its heading. */
const UNDER: Record<string, string> = { "/settings/backup": "Settings", "/tasks/projects": "Tasks" };
/** Every page the Studio has today. Add a page to the navigation and it is covered by every check automatically. */
export const PAGES = [
  ...allPages().map((i) => ({
    path: i.href,
    label: i.label,
    heading: UNDER[i.href] ?? i.label,
  })),
  // The states gallery is not in the navigation; it exists only when COMPONENT_GALLERY=1.
  ...(process.env.COMPONENT_GALLERY === "1"
    ? [{ path: "/states", label: "Interface states", heading: "Interface states" }]
    : []),
];
