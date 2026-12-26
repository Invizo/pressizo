import { allNavItems, allPages } from "../apps/web/src/lib/nav";

/** The ones with their own entry in the sidebar. Roles, for example, is a tab of Team. */
export const SIDEBAR_PAGES = allNavItems().map((i) => ({ path: i.href, label: i.label }));

/** Every page the Studio has today; Backup is a part of Settings and stands under its heading. Add a page to the navigation and it is covered by every check automatically. */
export const PAGES = [
  ...allPages().map((i) => ({
    path: i.href,
    label: i.label,
    heading: i.href === "/settings/backup" ? "Settings" : i.label,
  })),
  // The states gallery is not in the navigation; it exists only when COMPONENT_GALLERY=1.
  ...(process.env.COMPONENT_GALLERY === "1"
    ? [{ path: "/states", label: "Interface states", heading: "Interface states" }]
    : []),
];
