import { docToMarkdown, markdownToDoc, type NameLookup } from "./markdown";
import type { DocBlock, DocJson } from "./schema";

/**
 * A new text for a doc that came back as Markdown, from a connected tool or the assistant. Markdown has no place for
 * the numbers of blocks, for mentions or for cards, so every block that reads the same as before is taken from the
 * doc itself, with its comments. A changed line keeps its number, so what was said about it stays beside it.
 */
export function rewriteDoc(before: DocJson, markdown: string, names: NameLookup): DocJson {
  const write = (blocks: DocBlock[]) =>
    docToMarkdown({ type: "doc", content: blocks }, { for: "tool", names }).markdown;
  return { type: "doc", content: join(before.content, read(markdown), write) };
}

const read = (markdown: string) => markdownToDoc(markdown, { studio: true }).content;

type Write = (blocks: DocBlock[]) => string;
/** One side of the comparison: a block and how it reads. An old one can read as several, for example two empty lines. */
type Read = { block: DocBlock; reads: string[] };

const isList = (block: DocBlock) => /List$/.test(block.type) && block.type !== "ideaList";

function join(old: readonly DocBlock[], fresh: readonly DocBlock[], write: Write): DocBlock[] {
  const before = old.map((block) => {
    const text = write([block]);
    // Read back once, so that both sides went the same way.
    return { block, reads: text ? read(text).map((b) => write([b])) : [] };
  });
  const after = fresh.map((block) => ({ block, reads: [write([block])] }));
  return matched(before, after, (o, n) => blend(o, n, write));
}

/** Items of a list, which only read as something inside their list. */
function joinItems(old: DocBlock, fresh: DocBlock, write: Write): DocBlock[] {
  const items = (list: DocBlock) =>
    (list.content ?? []).map((block) => ({
      block,
      reads: [write([{ type: list.type, content: [block] }])],
    }));
  return matched(items(old), items(fresh), (o, n) => blend(o, n, write));
}

/** A changed block, with what the old one in its place had beside its words. */
function blend(old: DocBlock, fresh: DocBlock, write: Write): DocBlock | null {
  if (old.type !== fresh.type) return null;
  if (old.type === "note" || old.type === "blockquote")
    return { ...old, content: join(old.content ?? [], fresh.content ?? [], write) };
  if (old.type === "toggle") {
    const [, ...before] = old.content ?? [];
    const [title, ...after] = fresh.content ?? [];
    return { ...old, content: [title!, ...join(before, after, write)] };
  }
  if (isList(old)) return { ...fresh, content: joinItems(old, fresh, write) };
  const id = old.attrs?.id;
  const empty = fresh.type === "paragraph" && !fresh.content;
  return id === undefined || empty ? fresh : { ...fresh, attrs: { ...fresh.attrs, id } };
}

/** Above this many comparisons the middle of a text counts as new. The start and the end were compared before. */
const MOST = 4_000_000;

function matched(
  old: readonly Read[],
  fresh: readonly Read[],
  change: (old: DocBlock, fresh: DocBlock) => DocBlock | null,
): DocBlock[] {
  const fits = (i: number, j: number) => old[i]!.reads.every((text, k) => fresh[j + k]?.reads[0] === text);
  const size = (i: number) => old[i]!.reads.length;

  let [from, at] = [0, 0];
  while (from < old.length && fits(from, at)) at += size(from++);
  let [to, end] = [old.length, fresh.length];
  while (to > from && end - size(to - 1) >= at && fits(to - 1, end - size(to - 1))) end -= size(--to);

  const [rows, columns] = [to - from, end - at];
  const wide = columns + 1;
  /** The most old blocks that can stay from here on. */
  const stay = rows * columns <= MOST ? new Int32Array((rows + 1) * wide) : null;
  const within = (i: number, j: number) => j + size(from + i) <= columns && fits(from + i, at + j);
  if (stay)
    for (let i = rows - 1; i >= 0; i--)
      for (let j = columns; j >= 0; j--)
        stay[i * wide + j] = Math.max(
          stay[(i + 1) * wide + j]!,
          j < columns ? stay[i * wide + j + 1]! : 0,
          within(i, j) ? 1 + stay[(i + 1) * wide + j + size(from + i)]! : 0,
        );

  const middle: DocBlock[] = [];
  let gone: DocBlock[] = [];
  let come: DocBlock[] = [];
  /** Between two blocks that stay: a new one takes the place of the next old one of its kind. */
  const settle = () => {
    let next = 0;
    for (const block of come) {
      let place: DocBlock | null = null;
      for (let i = next; i < gone.length && !place; i++) {
        place = change(gone[i]!, block);
        if (place) next = i + 1;
      }
      middle.push(place ?? block);
    }
    [gone, come] = [[], []];
  };
  for (let [i, j] = [0, 0]; i < rows || j < columns;) {
    const best = stay?.[i * wide + j] ?? 0;
    if (stay && i < rows && within(i, j) && best === 1 + stay[(i + 1) * wide + j + size(from + i)]!) {
      settle();
      middle.push(old[from + i]!.block);
      j += size(from + i++);
    } else if (i < rows && (!stay || stay[(i + 1) * wide + j] === best)) gone.push(old[from + i++]!.block);
    else come.push(fresh[at + j++]!.block);
  }
  settle();

  const kept = [...old.slice(0, from).map((r) => r.block), ...middle, ...old.slice(to).map((r) => r.block)];
  return kept.length > 0 ? kept : fresh.map((r) => r.block);
}
