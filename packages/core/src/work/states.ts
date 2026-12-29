/** States of projects, for the pages and the server alike. No server code in here. */

export const STATE_LIMITS = { least: 2, most: 12, name: 40 } as const;

/** What a new project can start with. The last state of each is the one for what is done. */
export const STATE_SETS = {
  simple: ["To do", "In work", "Done"],
  client: ["To do", "In work", "With the client", "Done"],
  software: ["Ideas", "Next", "In work", "Testing", "Done"],
} as const satisfies Record<string, readonly string[]>;
export type StateSet = keyof typeof STATE_SETS;
export const isStateSet = (value: unknown): value is StateSet =>
  typeof value === "string" && Object.hasOwn(STATE_SETS, value);

/**
 * Where the tasks of a state stand when it is removed: at the state before it that stays, or at the first one.
 * `before` is the order until now, `kept` what stays.
 */
export function landing(before: readonly string[], kept: readonly string[], removed: string): string {
  const at = before.indexOf(removed);
  return before.slice(0, at).findLast((id) => kept.includes(id)) ?? kept[0]!;
}
