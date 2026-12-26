/**
 * Sections of docs/owner-actions.md that the Studio points to when something is not set up.
 * A test checks each title is a real heading in that file.
 */
export const OWNER_ACTION_SECTIONS = {
  github: "The GitHub App",
  networks: "Network developer apps",
  traffic: "Cloudflare Web Analytics",
  ai: "AI writing help",
} as const;

export type OwnerActionKey = keyof typeof OWNER_ACTION_SECTIONS;

/** One sentence that names the file and section holding the steps for the owner. */
export function ownerActionsPointer(key: OwnerActionKey): string {
  return `Steps for the owner: docs/owner-actions.md, section "${OWNER_ACTION_SECTIONS[key]}".`;
}
