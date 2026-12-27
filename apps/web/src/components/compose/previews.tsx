import { NETWORK_LIMITS } from "@studio/networks/adapters/limits";
import type { NetworkCheck } from "@studio/networks/publishing/compose";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { composeText as t } from "../../lib/compose-text";
import type { ComposeMedia } from "./composer";

/** The text as the network will keep it: cut at the limit, the rest dropped. */
function visibleText(check: NetworkCheck): { text: string; cut: boolean } {
  if (check.overflowFrom === null) return { text: check.text, cut: false };
  return { text: check.text.slice(0, check.overflowFrom), cut: true };
}

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function Pictures({ network, media }: { network: NetworkId; media: ComposeMedia[] }) {
  const images = media.filter((m) => m.mimeType.startsWith("image/"));
  const videos = media.filter((m) => m.mimeType.startsWith("video/"));
  if (images.length === 0 && videos.length === 0) return null;
  const first = images[0];
  const ig = network === "instagram";
  return (
    <div className="grid gap-1">
      <div
        className="relative overflow-hidden rounded-md bg-surface-2"
        style={{
          aspectRatio: ig
            ? "4 / 5"
            : first?.width && first?.height
              ? `${Math.min(Math.max(first.width / first.height, 0.8), 2)}`
              : "16 / 9",
        }}
        data-testid={`media-frame-${network}`}
      >
        {first ? (
          <img
            src={`/api/media/${first.id}/file?size=thumb`}
            alt={`Preview of ${first.fileName}`}
            width={480}
            height={ig ? 600 : 270}
            className="size-full object-cover"
          />
        ) : (
          <span className="grid size-full place-items-center text-xs text-text-2">
            Video: {videos[0]!.fileName}
          </span>
        )}
        {images.length > 1 ? (
          <span className="absolute bottom-1 right-1 rounded-sm bg-black/75 px-1.5 py-0.5 text-xs text-white">
            1 of {images.length}
          </span>
        ) : null}
      </div>
      {ig && first?.width && first?.height ? (
        <p className="text-xs text-text-2" data-testid="ig-crop-note">
          {Math.abs(first.width / first.height - 0.8) < 0.01
            ? t.igNoCrop
            : t.igCrop(first.width, first.height)}
        </p>
      ) : null}
    </div>
  );
}

export function NetworkPreview({
  network,
  check,
  accountName,
  link,
  media,
  title,
  comment,
}: {
  network: NetworkId;
  check: NetworkCheck;
  accountName: string;
  link: string;
  media: ComposeMedia[];
  title: string;
  /** The first comment this network gets, or "". */
  comment: string;
}) {
  const { text, cut } = visibleText(check);
  const name = NETWORK_NAMES[network];
  const cardFromLink =
    link &&
    (network === "bluesky" ||
      network === "threads" ||
      network === "linkedin" ||
      network === "facebook" ||
      network === "x");
  return (
    <section
      aria-label={`${name} preview`}
      className="grid gap-2 rounded-lg bg-surface p-3 shadow-card"
      data-testid={`preview-${network}`}
    >
      <header className="flex items-center justify-between gap-2 text-xs text-text-2">
        <span className="font-medium text-text">{accountName || name}</span>
        <span>{name}</span>
      </header>
      {network === "youtube" ? (
        <>
          <p className="break-words text-sm font-semibold text-text">{title || "Untitled video"}</p>
          <p className="line-clamp-3 break-words whitespace-pre-wrap text-sm text-text">{text}</p>
          <p className="text-xs text-text-2">{t.ytPreview}</p>
        </>
      ) : (
        <>
          {text ? <p className="break-words whitespace-pre-wrap text-sm text-text">{text}</p> : null}
          {cut ? <p className="text-xs text-crit">{t.previewCut(NETWORK_LIMITS[network].text.max)}</p> : null}
        </>
      )}
      {network !== "youtube" ? <Pictures network={network} media={media} /> : null}
      {cardFromLink ? (
        <div className="rounded-md border border-border p-2 text-xs">
          <p className="truncate font-medium text-text">{host(link)}</p>
          <p className="text-text-2">{t.previewCard}</p>
        </div>
      ) : link ? (
        <p className="break-all text-xs text-text-2">{link}</p>
      ) : null}
      {comment ? (
        <div className="border-t border-border pt-2 pl-4" data-testid={`preview-comment-${network}`}>
          <p className="text-xs text-text-2">{t.commentLabel}</p>
          <p className="break-words whitespace-pre-wrap text-sm text-text">{comment}</p>
        </div>
      ) : null}
    </section>
  );
}
