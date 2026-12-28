"use client";

import type { NetworkId } from "@studio/networks/media-limits";
import { useState } from "react";
import { initialsOf } from "../avatar";
import { NetworkMark } from "./network-mark";

/**
 * An account's own picture, or its first letters, with the network's mark on its corner. The name and the network stand
 * beside it as text, so it says nothing to a screen reader.
 */
export function AccountPicture({
  name,
  src,
  network,
}: {
  name: string;
  src: string | null;
  /** Left out where the network is named above. */
  network?: string;
}) {
  const [failed, setFailed] = useState(false);
  const shape = "size-10 flex-none rounded-full";
  return (
    <span className="relative flex-none">
      {src && !failed ? (
        <img
          // The picture may have failed before the page was ready to hear of it.
          ref={(img) => {
            if (img?.complete && img.naturalWidth === 0 && img.currentSrc) setFailed(true);
          }}
          src={src}
          alt=""
          width={40}
          height={40}
          onError={() => setFailed(true)}
          className={`${shape} object-cover`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${shape} grid place-items-center bg-neutral-bg text-sm font-strong text-text`}
        >
          {initialsOf(name, name)}
        </span>
      )}
      {network ? (
        <span className="absolute -bottom-1 -right-1 grid size-5 place-items-center rounded-full bg-surface">
          <NetworkMark network={network as NetworkId} size={14} />
        </span>
      ) : null}
    </span>
  );
}
