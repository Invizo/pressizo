import type { Channel } from "@studio/networks/analytics/numbers";

/** Eight channels, eight marks: four shapes, filled and then hollow, so no line is known by its colour alone. */
const SHAPES = {
  disc: <circle cx="6" cy="6" r="4" />,
  square: <rect x="2.4" y="2.4" width="7.2" height="7.2" rx="1" />,
  diamond: <path d="M6 1.2 10.8 6 6 10.8 1.2 6z" />,
  triangle: <path d="M6 1.6 11 10H1z" />,
};
const MARKS: Record<Channel, { shape: keyof typeof SHAPES; hollow?: true }> = {
  blog: { shape: "disc" },
  x: { shape: "square" },
  linkedin: { shape: "diamond" },
  facebook: { shape: "triangle" },
  instagram: { shape: "disc", hollow: true },
  youtube: { shape: "square", hollow: true },
  bluesky: { shape: "diamond", hollow: true },
  threads: { shape: "triangle", hollow: true },
};

export const channelColour = (channel: Channel) => `var(--chart-${channel})`;

/** A channel's mark on its line and beside its name. Always next to the name or on a line the legend names. */
export function ChannelMark({ channel, size = 12 }: { channel: Channel; size?: number }) {
  const { shape, hollow } = MARKS[channel];
  return (
    <svg
      viewBox="0 0 12 12"
      width={size}
      height={size}
      aria-hidden="true"
      className="flex-none overflow-visible"
      fill={hollow ? "var(--color-surface)" : channelColour(channel)}
      stroke={hollow ? channelColour(channel) : "var(--color-surface)"}
      strokeWidth={hollow ? 2 : 1.5}
      strokeLinejoin="round"
    >
      {SHAPES[shape]}
    </svg>
  );
}
