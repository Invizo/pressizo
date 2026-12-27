/** The look of a page toolbar, shared by Content plan and Calendar so the two rows stay the same (decision 204). */

/** The track of a view switch (Month | Week). It goes on the element around the parts. */
export const switchTrack = "flex rounded-md bg-neutral-bg p-0.5 phone:w-full";

/**
 * One part of the switch. The current one is raised with an outline and not filled with the brand colour: that fill
 * belongs to the one main action of a page.
 */
export const switchPart = (current: boolean) =>
  "relative inline-flex min-h-7 items-center justify-center rounded-sm border px-3 text-sm font-medium no-underline focus-visible:z-10 touch:min-h-tap phone:flex-1 transition-colors motion-reduce:transition-none " +
  (current
    ? "border-input-border bg-surface text-text"
    : "border-transparent text-text-2 hover:text-text active:bg-pressed");

/** A filter: its name and the native select inside one bordered box, so the row reads "App: All". */
export const filterBox =
  "inline-flex min-h-8 min-w-0 cursor-pointer items-center gap-1 rounded-md border border-input-border bg-surface px-2 text-sm text-text-2 hover:border-text-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-focus touch:min-h-tap touch:gap-0.5 touch:px-1.5";

export const filterSelect =
  "select-arrow min-w-0 flex-1 cursor-pointer appearance-none border-0 bg-transparent py-1 pl-0 pr-5 text-sm font-medium text-text outline-none [background-position:right_center] [background-size:1rem] touch:pr-4 touch:[background-size:0.75rem] touch:min-h-[calc(var(--spacing-tap)-2px)] touch:text-base";

/** A quiet text link in the row, such as "Clear filters". */
export const toolbarLink = "inline-flex min-h-8 items-center text-sm text-link underline touch:min-h-tap";
