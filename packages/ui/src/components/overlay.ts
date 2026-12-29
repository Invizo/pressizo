/** The dimmed page behind a dialog, a sheet and the command menu. */
export const overlayClass = "fixed inset-0 z-50 bg-black/50";

/**
 * Where the focus goes back to when a dialog closes. The row of a menu that opened it is gone by then, so it is the
 * button of that menu.
 */
export function openerOf(active: Element | null): Element | null {
  const menu = active?.closest('[role="menu"]');
  const button = menu && document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
  return button ? openerOf(button) : active;
}
