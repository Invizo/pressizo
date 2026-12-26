import { cn } from "@studio/ui";
import type { NetworkId } from "@studio/networks/media-limits";
import type { ReactNode } from "react";
import { markerColour } from "../../lib/apps";
import { accountsText as t } from "../../lib/accounts-text";
import { COMPANY, hasLink, type Column, type Links } from "./links";
import { NetworkMark } from "./network-mark";

/*
  The parts of the list on Accounts. On a wide container it is a table: network, account, one tick column per app. On a
  narrow one (a phone, or a window beside the open sidebar) each row becomes a block and every tick carries its app's
  name. The width that counts is the container's (`@4xl`), not the window's.
*/

/** With more apps than this the ticks would leave no room for the account's name, so the list stays in blocks. */
export const MAX_TICK_COLUMNS = 6;
/** The width of one tick column. */
export const tickWidth = (columns: Column[]) => (columns.length > 5 ? 76 : 90);

const rowClass =
  "group/row grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] px-4 pb-2 @4xl:table-row @4xl:px-0 @4xl:pb-0";
const cellBase = "p-0 text-left align-top font-normal @4xl:table-cell";
/** The rest of a row, beside the network. */
export const wideCell = cn(cellBase, "col-span-full block");

/** The line of a block that holds the account: the second one when the network's name stands above it. */
const narrowLine = "row-start-1 group-has-[th]/row:row-start-2";

/** One network, or the block of accounts just found on it. */
export function Group({ children, className, ...props }: { children: ReactNode; className?: string }) {
  return (
    <tbody className={cn("block border-t border-border @4xl:table-row-group", className)} {...props}>
      {children}
    </tbody>
  );
}

export const Row = ({ children, ...props }: { children: ReactNode; "data-testid"?: string }) => (
  <tr className={rowClass} {...props}>
    {children}
  </tr>
);

/** The network a group of rows belongs to: its mark, its name, and what can be done with the network itself. */
export function NetworkCell({
  networks,
  rows = 1,
  children,
}: {
  networks: { id: string; name: string }[];
  rows?: number;
  children?: ReactNode;
}) {
  return (
    <th
      scope="rowgroup"
      rowSpan={rows}
      className={cn(
        cellBase,
        "col-span-full row-start-1 flex flex-wrap items-center gap-x-4 gap-y-1 pt-3 @4xl:w-42 @4xl:py-3.5 @4xl:pl-4 @4xl:pr-3",
      )}
    >
      {networks.map((network) => (
        <span
          key={network.id}
          className="flex min-h-6 items-center gap-2.5 text-md font-strong @4xl:not-first:mt-1.5"
        >
          <NetworkMark network={network.id as NetworkId} />
          <span data-testid="network-name">{network.name}</span>
        </span>
      ))}
      {children ? (
        <span className="-mr-3 ml-auto @4xl:ml-3.5 @4xl:mr-0 @4xl:mt-0.5 @4xl:block">{children}</span>
      ) : null}
    </th>
  );
}

/** Whose row this is. */
export const WhoCell = ({ children }: { children: ReactNode }) => (
  <td className={cn(cellBase, narrowLine, "col-span-full block pb-1 pt-2 @4xl:py-3.5 @4xl:pr-3")}>
    {children}
  </td>
);

/** What else can be done with this row. In the narrow layout it stands at the end of the account's own line. */
export const MoreCell = ({ children }: { children: ReactNode }) => (
  <td
    className={cn(
      narrowLine,
      "-col-end-1 -mr-3 justify-self-end p-0 pt-1 text-right align-top touch:pt-0",
      "@4xl:mr-0 @4xl:table-cell @4xl:w-16 @4xl:pr-1 @4xl:pt-4.5",
    )}
  >
    {children}
  </td>
);

/** The small square in the app's own colour. The company has none: it is not an app. */
export const AppMarker = ({ column, className }: { column: Column; className?: string }) =>
  column.key === COMPANY ? null : (
    <span
      aria-hidden="true"
      className={cn("size-2.5 flex-none rounded-[3px]", className)}
      style={{ background: markerColour(column.key) }}
    />
  );

/** One tick per app. Ticked means: posts for this app can go out through this account. */
export function AppCells({
  rowId,
  account,
  network,
  columns,
  links,
  onToggle,
}: {
  rowId: string;
  account: string;
  network: string;
  columns: Column[];
  links: Links;
  onToggle: (key: string) => void;
}) {
  return columns.map((column) => {
    const id = `${rowId}-${column.key}`;
    return (
      <td key={column.key} className={cn(cellBase, "block @4xl:w-(--tick-width)")}>
        <label
          htmlFor={id}
          className="flex min-h-9 items-center gap-2 rounded-md transition-colors duration-(--motion-fast) hover:bg-hover touch:min-h-tap @4xl:min-h-16 @4xl:justify-center"
        >
          <input
            id={id}
            type="checkbox"
            className="size-4.5 flex-none touch:size-5"
            aria-label={t.postsFor(account, network, column.inSentence)}
            checked={hasLink(links, column.key)}
            onChange={() => onToggle(column.key)}
          />
          <span aria-hidden="true" className="leading-4 @4xl:hidden">
            {column.name}
            {column.off ? <span className="block text-xs text-text-2">{t.socialOff}</span> : null}
          </span>
        </label>
      </td>
    );
  });
}

/** The column names. In the narrow layout every tick has its name beside it, so they are for screen readers only. */
export function LedgerHead({ columns, bare }: { columns: Column[]; bare: boolean }) {
  if (bare)
    return (
      <thead className="sr-only">
        <tr>
          <th scope="col">{t.networkColumn}</th>
          <th scope="col">{t.needsColumn}</th>
        </tr>
      </thead>
    );
  const head = "p-0 pb-2 align-bottom text-xs font-medium text-text-2";
  return (
    <thead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
      <tr>
        <td colSpan={2} />
        {columns.length > 0 ? (
          <th
            scope="colgroup"
            colSpan={columns.length}
            className="p-0 pb-1.5 pl-3.5 pt-3 text-left text-xs font-medium text-text-2"
          >
            {t.postsForColumn}
          </th>
        ) : null}
        <td />
      </tr>
      <tr>
        <th scope="col" className={cn(head, "pl-4 text-left")}>
          {t.networkColumn}
        </th>
        <th scope="col" className={cn(head, "text-left")}>
          {t.accountColumn}
        </th>
        {columns.map((column) => (
          <th key={column.key} scope="col" className={cn(head, "px-1 text-center text-text")}>
            <AppMarker column={column} className="mx-auto mb-1.5 block" />
            {column.name}
            {column.off ? <span className="block text-text-2">{t.socialOff}</span> : null}
          </th>
        ))}
        <th scope="col" className={head}>
          <span className="sr-only">{t.more}</span>
        </th>
      </tr>
    </thead>
  );
}

/** Something is wrong with this row, in words. */
export const RowAlert = ({ tone = "crit", children }: { tone?: "crit" | "warn"; children: ReactNode }) => (
  <p
    role="alert"
    className={cn(
      "mt-2 rounded-md px-3 py-2 text-xs font-medium",
      tone === "crit" ? "bg-crit-bg text-crit" : "bg-warn-bg text-warn",
    )}
  >
    {children}
  </p>
);
