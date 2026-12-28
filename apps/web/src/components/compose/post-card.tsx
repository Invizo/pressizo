import { cn } from "@studio/ui";

import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import type { ReactNode } from "react";
import { composeText as t } from "../../lib/compose-text";

export type CardFile = {
  id: string;
  fileName: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  description?: string;
};

type Props = {
  network: NetworkId;
  /** The account's name, and its handle for the networks that show it. */
  name: string;
  handle: string | null;
  text: ReactNode;
  files: CardFile[];
  /** Where a file of the post is read from. */
  srcOf: (file: CardFile, small: boolean) => string;
  link: string;
  comment: ReactNode;
  /** The further posts of a thread. */
  thread?: ReactNode[];
  /** YouTube's title, above the description. */
  title?: ReactNode;
};

const video = (f: CardFile) => f.mimeType.startsWith("video/");
const initials = (name: string) =>
  name
    .split(/\s+/u)
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? "")
    .join("");

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const tag = "absolute bottom-2 right-2 rounded-sm bg-black/80 px-1.5 text-xs tabular-nums text-white";

function Avatar({ network, name, small }: { network: NetworkId; name: string; small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid flex-none place-items-center bg-pressed font-display font-strong text-text",
        small ? "size-7.5 text-xs" : "size-9.5 text-sm",
        network === "linkedin" && !small ? "rounded-sm" : "rounded-full",
      )}
    >
      {initials(name)}
    </span>
  );
}

/** The files as the network lays them out. One picture keeps its shape; several share a frame of 16 to 9. */
function Files({
  network,
  files,
  srcOf,
  className,
}: Pick<Props, "network" | "files" | "srcOf"> & { className: string }) {
  const clip = files.find(video);
  const single = network === "instagram" || network === "youtube" || !!clip || files.length === 1;
  const shown = single ? [network === "instagram" ? files[0]! : (clip ?? files[0]!)] : files.slice(0, 4);
  const first = shown[0]!;
  const shape =
    network === "instagram"
      ? "4 / 5"
      : network === "youtube"
        ? "16 / 9"
        : first.width && first.height
          ? String(Math.min(Math.max(first.width / first.height, 0.8), 1.91))
          : "16 / 9";
  const more = files.length - shown.length;
  return (
    <div
      data-testid={`media-frame-${network}`}
      style={{ aspectRatio: single ? shape : "16 / 9" }}
      className={cn(
        "grid gap-0.5 overflow-hidden",
        single ? "max-h-112" : "grid-cols-2",
        shown.length > 2 && "grid-rows-2",
        className,
      )}
    >
      {shown.map((f, i) => (
        <figure
          key={f.id}
          className={cn("relative min-h-0 bg-surface-2", shown.length === 3 && i === 0 && "row-span-2")}
        >
          {video(f) ? (
            <video
              src={srcOf(f, false)}
              controls
              preload="metadata"
              width={f.width ?? 480}
              height={f.height ?? 270}
              aria-label={f.description?.trim() || f.fileName}
              className="size-full object-contain"
            />
          ) : (
            <img
              src={srcOf(f, true)}
              alt={f.description?.trim() || f.fileName}
              width={f.width ?? 480}
              height={f.height ?? 270}
              className={cn(
                "size-full",
                single && network !== "instagram" ? "object-contain" : "object-cover",
              )}
            />
          )}
          {i === shown.length - 1 && more > 0 ? (
            <span className={tag}>
              {network === "instagram" ? t.onePicture(files.length) : t.morePictures(more)}
            </span>
          ) : null}
        </figure>
      ))}
    </div>
  );
}

/** One post the way its network shows it. The text is a field in Compose and plain words on the page for a client. */
export function PostCard({
  network,
  name,
  handle,
  text,
  files,
  srcOf,
  link,
  comment,
  thread = [],
  title,
}: Props) {
  const visual = network === "instagram" || network === "youtube";
  const clip = files.filter(video);
  const media = network === "youtube" ? clip : files;
  const edge = network === "x" ? "mt-2.5 rounded-lg" : cn("mt-2.5 -mx-3.5", !comment && "-mb-3.5");
  const none = (words: string) => (
    <div className="-mx-3.5 grid h-48 place-items-center bg-surface-2 px-4 text-sm text-text-2">{words}</div>
  );
  const person = (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar network={network} name={name} />
      <p className="min-w-0 leading-tight [overflow-wrap:anywhere]">
        <span className="font-strong">{network === "instagram" && handle ? handle : name}</span>
        {network === "x" && handle ? <span className="text-text-2"> {handle}</span> : null}
      </p>
    </div>
  );
  const linkPart = !link ? null : media.length > 0 || visual ? (
    <p className="mt-1 text-link [overflow-wrap:anywhere]">{link}</p>
  ) : (
    <div className="mt-2.5 rounded-md border border-border px-3 py-2.5">
      <p className="truncate font-strong">{host(link)}</p>
      <p className="text-xs text-text-2">{t.linkCard(NETWORK_NAMES[network])}</p>
    </div>
  );
  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg bg-surface p-3.5 text-md text-text shadow-card",
        network === "instagram" && "max-w-90",
      )}
    >
      {network === "youtube" ? (
        <div className="-mt-3.5 mb-3">
          {clip.length > 0 ? (
            <Files network={network} files={clip} srcOf={srcOf} className="-mx-3.5" />
          ) : (
            none(t.videoHere)
          )}
        </div>
      ) : (
        person
      )}
      {network === "instagram" ? (
        <div className="mb-2 mt-3">
          {media.length > 0 ? (
            <Files network={network} files={media} srcOf={srcOf} className="-mx-3.5" />
          ) : (
            none(t.pictureHere)
          )}
        </div>
      ) : null}
      {title}
      {text}
      {linkPart}
      {!visual && media.length > 0 ? (
        <Files
          network={network}
          files={media}
          srcOf={srcOf}
          className={thread.length > 0 && network !== "x" ? "mt-2.5 rounded-lg" : edge}
        />
      ) : null}
      {thread.map((part, i) => (
        <div key={i} className="mt-3 flex gap-2.5 border-t border-border pt-3">
          <Avatar network={network} name={name} small />
          <div className="min-w-0 flex-1">{part}</div>
        </div>
      ))}
      {comment ? (
        <div
          className="mt-3 flex gap-2.5 border-t border-border pt-3"
          data-testid={`preview-comment-${network}`}
        >
          <Avatar network={network} name={name} small />
          <div className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
            <p className="text-xs text-text-2">{t.commentLabel}</p>
            {comment}
          </div>
        </div>
      ) : null}
    </div>
  );
}
