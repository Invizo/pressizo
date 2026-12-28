import { cn } from "@studio/ui";
import type { NetworkId } from "@studio/networks/media-limits";
import type { ReactNode } from "react";
import type { NetworkView } from "./accounts-manager";
import { NetworkMark } from "./network-mark";

/**
 * A network: its mark and name, how far it is, and the one button that goes on. `note` is what to know before starting;
 * beside the list of accounts it stands below, and on a wide panel between the name and the button.
 */
export function NetworkRow({
  networks,
  state,
  note,
  noteTestId,
  action,
}: {
  networks: NetworkView[];
  state?: ReactNode;
  note?: string;
  noteTestId?: string;
  action?: ReactNode;
}) {
  return (
    <li
      data-testid={`network-${networks[0]!.id}`}
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-t border-border px-4 py-3",
        "@2xl:grid-cols-[13rem_minmax(0,1fr)_auto] @2xl:gap-x-5",
      )}
    >
      <div className="grid gap-0.5">
        {networks.map((network) => (
          <span key={network.id} className="flex min-h-6 items-center gap-2.5 text-md font-medium">
            <NetworkMark network={network.id as NetworkId} size={18} />
            <span data-testid="network-name">{network.name}</span>
          </span>
        ))}
        {state ? <div className="pl-7 text-xs text-text-2">{state}</div> : null}
      </div>
      <div className="justify-self-end @2xl:col-start-3">{action}</div>
      {note ? (
        <p
          data-testid={noteTestId}
          className="col-span-full max-w-[60ch] pl-7 text-xs text-text-2 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1 @2xl:pl-0 @2xl:text-sm"
        >
          {note}
        </p>
      ) : null}
    </li>
  );
}
