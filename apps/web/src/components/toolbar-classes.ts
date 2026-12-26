/** The look of a page toolbar, shared by Content plan and Calendar so the two rows stay the same (decision 204). */

/** One part of a joined view switch (Month | Week). */
export const switchBase =
  "relative -ml-px inline-flex min-h-7 items-center justify-center border border-border px-3 py-1 text-xs font-medium no-underline first:ml-0 first:rounded-l-md last:rounded-r-md focus-visible:z-10 touch:min-h-tap transition-colors motion-reduce:transition-none ";

/** The part that is shown now, and the others. */
export const switchPart = (current: boolean) =>
  switchBase +
  (current
    ? "bg-primary text-on-primary phone:flex-1"
    : "bg-surface text-text hover:bg-hover active:bg-pressed phone:flex-1");

/** A filter: its name and the native select inside one bordered box, so the row reads "App: All". */
export const filterBox =
  "inline-flex min-h-7 min-w-0 cursor-pointer items-center gap-1 rounded-md border border-input-border bg-surface px-2 text-xs text-text-2 hover:border-text-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-focus touch:min-h-tap touch:gap-0.5 touch:px-1.5 touch:text-sm";

export const filterSelect =
  "select-arrow min-w-0 flex-1 cursor-pointer appearance-none border-0 bg-transparent py-1 pl-0 pr-5 text-xs font-medium text-text outline-none [background-position:right_center] [background-size:1rem] touch:pr-4 touch:[background-size:0.75rem] touch:min-h-[calc(var(--spacing-tap)-2px)] touch:text-base";

/** A quiet text link in the row, such as "Clear filters". */
export const toolbarLink = "inline-flex min-h-8 items-center text-sm text-link underline touch:min-h-tap";
