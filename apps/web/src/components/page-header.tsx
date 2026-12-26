import type { ReactNode } from "react";

/** The one h1 on each page, with room for the page's main actions on the right and a line about the page under it. */
export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="flex-1">
        <h1 className="text-lg font-strong tracking-tight [overflow-wrap:anywhere]">{title}</h1>
        {description ? <p className="mt-1 text-text-2">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
