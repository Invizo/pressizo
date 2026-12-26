import { RBAC_MESSAGES } from "./messages";
import { LOCKED_PERMISSIONS } from "./permissions";

/** The member doing the thing, taken from their own role (never a preview). */
export type Actor = { memberId: string; roleKey: string | null; permissions: readonly string[] };

export type RuleRefusal = {
  ok: false;
  code: "role_above_own" | "last_owner" | "only_owner" | "self" | "locked" | "lockout";
  message: string;
};
export type RuleResult = { ok: true } | RuleRefusal;

const refuse = (code: RuleRefusal["code"], message: string): RuleRefusal => ({ ok: false, code, message });

/**
 * A role may not hold a permission its creator lacks. For a change, only permissions added
 * by the change are checked, so renaming or trimming a role the actor does not fully hold still works.
 */
export function checkGrantPermissions(
  actor: Actor,
  wanted: readonly string[],
  alreadyHeld: readonly string[],
): RuleResult {
  const added = wanted.filter((p) => !alreadyHeld.includes(p));
  if (added.some((p) => !actor.permissions.includes(p))) {
    return refuse("role_above_own", RBAC_MESSAGES.roleAboveOwn);
  }
  return { ok: true };
}

/** Permissions only Owner may hold are refused on every other role, whoever asks. */
export function checkLockedPermissions(
  wanted: readonly string[],
  alreadyHeld: readonly string[],
): RuleResult {
  const added = wanted.filter((p) => !alreadyHeld.includes(p));
  if (added.some((p) => (LOCKED_PERMISSIONS as readonly string[]).includes(p))) {
    return refuse("locked", RBAC_MESSAGES.lockedPermission);
  }
  return { ok: true };
}

/** Inviting someone, or changing their role, to this role. Owner and Admin hold the same permissions, so Owner is its own rule. */
export function checkAssignRole(
  actor: Actor,
  role: { key: string | null; permissions: readonly string[] },
): RuleResult {
  if (role.key === "owner" && actor.roleKey !== "owner") {
    return refuse("role_above_own", RBAC_MESSAGES.roleAboveOwn);
  }
  return checkGrantPermissions(actor, role.permissions, []);
}

export type MemberChange =
  | {
      action: "change_role";
      target: { id: string; roleKey: string | null };
      newRole: { key: string | null; permissions: readonly string[] };
    }
  | { action: "change_scope" | "suspend" | "remove"; target: { id: string; roleKey: string | null } };

/**
 * Membership rules: at least one Owner, only an Owner touches Owners and Admins,
 * no one suspends or removes themselves, no giving a role above one's own.
 * `activeOwners` is the number of active Owners right now.
 */
export function checkMemberChange(actor: Actor, change: MemberChange, activeOwners: number): RuleResult {
  const { target } = change;
  const targetIsOwner = target.roleKey === "owner";
  const targetIsAdmin = target.roleKey === "admin";
  const actorIsOwner = actor.roleKey === "owner";

  const losesOwner =
    targetIsOwner &&
    (change.action === "suspend" ||
      change.action === "remove" ||
      (change.action === "change_role" && change.newRole.key !== "owner"));
  if (losesOwner && activeOwners <= 1) return refuse("last_owner", RBAC_MESSAGES.lastOwner);

  const removing = change.action === "suspend" || change.action === "remove";
  // Changing another Admin's role would be a way around it: made a Viewer first, anyone could suspend them.
  const otherAdmin = targetIsAdmin && (removing || target.id !== actor.memberId);
  if (!actorIsOwner && (targetIsOwner || otherAdmin)) {
    return refuse("only_owner", RBAC_MESSAGES.onlyOwnerManagesOwners);
  }
  if (removing && target.id === actor.memberId) return refuse("self", RBAC_MESSAGES.noSelfRemoval);
  if (change.action === "change_role") return checkAssignRole(actor, change.newRole);
  return { ok: true };
}
