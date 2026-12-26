/** The refusal texts of specs/access-control and specs/team-membership. Tests pin them word for word. */
export const RBAC_MESSAGES = {
  roleAboveOwn: "You can't give a role with more access than your own",
  lastOwner: "A workspace needs at least one Owner",
  onlyOwnerManagesOwners: "Only an Owner can do this to an Owner or an Admin",
  noSelfRemoval: "You can't suspend or remove yourself",
  ownerFixed: "The Owner role always has full access",
  lockedPermission: "Set up connections is always Owner only and can't be given to another role",
  selfLockout:
    "You can't remove Manage roles from a role you hold yourself. Ask another Owner or Admin to do it",
  roleNameTaken: "A role with that name already exists",
  roleScopeInvalid: "Choose apps from the list, or leave it on all apps",
  roleNameEmpty: "Give the role a name",
  roleNameTooLong: "A role name can be at most 40 characters",
  roleNotFound: "That role was not found",
  unknownPermission: (key: string) => `"${key}" is not a permission`,
  roleInUse: (names: readonly string[]) =>
    `This role is in use by ${joinNames(names)}. Move them to another role first.`,
} as const;

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
