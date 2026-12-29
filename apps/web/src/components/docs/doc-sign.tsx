import { DocIcon, TableIcon } from "@studio/ui";
import { docsText } from "../../lib/docs-text";
import { tablesText } from "../../lib/tables-text";

/** The sign before the title of a doc, where docs and tables stand in one list. */
export function DocSign({ table, size = 16 }: { table?: boolean; size?: number }) {
  const Sign = table ? TableIcon : DocIcon;
  return <Sign size={size} className="flex-none text-text-2" />;
}

export const titleIn = (doc: { title: string; table?: boolean }): string =>
  doc.title || (doc.table ? tablesText.untitled : docsText.untitled);
