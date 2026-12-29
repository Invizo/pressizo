/**
 * Which toggles are open. That is how one person reads, so it is not part of the doc: it stays in this browser. A
 * toggle somebody just made is open, everything else starts closed.
 */

const KEY = "studio-docs-toggles";
const KEPT = 300;

function read(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export const isToggleOpen = (id: string | null): boolean => id === null || read().includes(id);

export function setToggleOpen(id: string | null, open: boolean): void {
  if (id === null) return;
  const others = read().filter((o) => o !== id);
  try {
    localStorage.setItem(KEY, JSON.stringify(open ? [id, ...others].slice(0, KEPT) : others));
  } catch {
    // Then it is closed again after the page was loaded.
  }
}
