/** What a reader of a post sees change. Tags, category and search fields are not among it. */
type ReadersSee = {
  title: string;
  description: string;
  body: string;
  cover: string | null;
  coverAlt: string | null;
};
type Before = ReadersSee & { status: string };

const FIELDS = ["title", "description", "body", "cover", "coverAlt"] as const;

/**
 * The column to write with a change of a post: the moment when a published post stays published and says something else,
 * otherwise nothing, so the date from before stays. Every way to change a post asks here.
 */
export function updatedDate(
  before: Before,
  after: ReadersSee & { status: string },
  now: Date,
  minorEdit = false,
): { contentUpdatedAt?: Date } {
  if (minorEdit || before.status !== "visible" || after.status !== "visible") return {};
  // A file ends with a line break and the editor's text may not.
  const differs = FIELDS.some((f) => (before[f] ?? "").trim() !== (after[f] ?? "").trim());
  return differs ? { contentUpdatedAt: now } : {};
}
