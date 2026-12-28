import Link from "next/link";
import { Fragment, type ReactNode } from "react";

/**
 * The little Markdown an answer of the assistant has, as React elements. HTML stays text, and pictures are not shown:
 * an answer can repeat what somebody wrote into a post, and a picture would call an address without a click.
 */

const INLINE =
  /(`[^`\n]+`)|(!?\[[^\]\n]*\]\([^\s()]*(?:\([^\s()]*\)[^\s()]*)*\))|(\*\*[^\n]+?\*\*)|(\*[^\s*][^*\n]*\*|_[^\s_][^_\n]*_(?![\w]))|(https?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?])/g;

const linkClass = "text-link underline underline-offset-2 hover:text-link-hover [overflow-wrap:anywhere]";

/** The path of an address inside this Studio, the address of another site, or null for anything else. */
function placeOf(address: string): { inside: string } | { outside: string } | null {
  if (/^\/(?![/\\])/.test(address)) return { inside: address };
  try {
    const url = new URL(address);
    if (typeof window !== "undefined" && url.origin === window.location.origin)
      return { inside: `${url.pathname}${url.search}${url.hash}` };
    return url.protocol === "https:" || url.protocol === "http:" ? { outside: url.href } : null;
  } catch {
    return null;
  }
}

function Anchor({ address, children }: { address: string; children: ReactNode }) {
  const place = placeOf(address);
  if (!place) return <>{children}</>;
  return "inside" in place ? (
    <Link href={place.inside} className={linkClass}>
      {children}
    </Link>
  ) : (
    <a href={place.outside} target="_blank" rel="noreferrer nofollow" className={linkClass}>
      {children}
    </a>
  );
}

export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, link, strong, em, address] = match;
    if (match.index > from) out.push(text.slice(from, match.index));
    from = match.index + whole.length;
    const key = match.index;
    if (code)
      out.push(
        <code
          key={key}
          className="rounded-sm bg-surface-2 px-1 font-mono text-[0.92em] [overflow-wrap:anywhere]"
        >
          {code.slice(1, -1)}
        </code>,
      );
    else if (link) {
      const cut = link.indexOf("](");
      const label = link.slice(link.startsWith("!") ? 2 : 1, cut);
      out.push(
        <Anchor key={key} address={link.slice(cut + 2, -1)}>
          {label ? inline(label) : link.slice(cut + 2, -1)}
        </Anchor>,
      );
    } else if (strong)
      out.push(
        <strong key={key} className="font-strong">
          {inline(strong.slice(2, -2))}
        </strong>,
      );
    else if (em) out.push(<em key={key}>{inline(em.slice(1, -1))}</em>);
    else if (address)
      out.push(
        <Anchor key={key} address={address}>
          {address}
        </Anchor>,
      );
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

const lines = (text: string) =>
  text.split("\n").map((line, i) => (
    <Fragment key={i}>
      {i > 0 ? <br /> : null}
      {inline(line)}
    </Fragment>
  ));

const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
type Item = { depth: number; ordered: boolean; start: number; text: string };

function List({ items }: { items: Item[] }) {
  const first = items[0]!;
  const Tag = first.ordered ? "ol" : "ul";
  const groups: { item: Item; below: Item[] }[] = [];
  for (const item of items) {
    if (item.depth > first.depth && groups.length > 0) groups.at(-1)!.below.push(item);
    else groups.push({ item, below: [] });
  }
  return (
    <Tag
      {...(first.ordered && first.start !== 1 ? { start: first.start } : {})}
      className={`m-0 grid gap-1 pl-5 ${first.ordered ? "list-decimal" : "list-disc"}`}
    >
      {groups.map(({ item, below }, i) => (
        <li key={i}>
          {lines(item.text)}
          {below.length > 0 ? <List items={below} /> : null}
        </li>
      ))}
    </Tag>
  );
}

export function Markdown({ text }: { text: string }) {
  const rows = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i]!;
    const key = i;
    if (!row.trim()) {
      i += 1;
    } else if (/^\s*```/.test(row)) {
      const body: string[] = [];
      for (i += 1; i < rows.length && !/^\s*```/.test(rows[i]!); i += 1) body.push(rows[i]!);
      i += 1;
      blocks.push(
        <pre
          key={key}
          tabIndex={0}
          className="m-0 overflow-x-auto rounded-md bg-surface-2 p-2.5 font-mono text-xs"
        >
          {body.join("\n")}
        </pre>,
      );
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(row)) {
      i += 1;
      blocks.push(<hr key={key} className="m-0 border-0 border-t border-border" />);
    } else if (/^#{1,6}\s/.test(row)) {
      i += 1;
      blocks.push(
        <p key={key} className="m-0 font-strong">
          {inline(row.replace(/^#+\s+/, "").replace(/\s+#+$/, ""))}
        </p>,
      );
    } else if (/^\s*>/.test(row)) {
      const body: string[] = [];
      for (; i < rows.length && /^\s*>/.test(rows[i]!); i += 1) body.push(rows[i]!.replace(/^\s*> ?/, ""));
      blocks.push(
        <blockquote key={key} className="m-0 rounded-md bg-surface-2 px-3 py-2 text-text-2">
          {lines(body.join("\n"))}
        </blockquote>,
      );
    } else if (ITEM.test(row)) {
      const items: Item[] = [];
      for (; i < rows.length; i += 1) {
        const match = ITEM.exec(rows[i]!);
        if (match) {
          const [, space, mark, words] = match;
          const ordered = /\d/.test(mark!);
          items.push({
            depth: space!.length,
            ordered,
            start: ordered ? parseInt(mark!, 10) : 1,
            text: words!,
          });
        } else if (rows[i]!.trim() && /^\s/.test(rows[i]!)) items.at(-1)!.text += `\n${rows[i]!.trim()}`;
        else if (!rows[i]!.trim() && ITEM.test(rows[i + 1] ?? "")) continue;
        else break;
      }
      blocks.push(<List key={key} items={items} />);
    } else {
      const body: string[] = [];
      for (
        ;
        i < rows.length &&
        rows[i]!.trim() &&
        !/^\s*(```|>)/.test(rows[i]!) &&
        !/^#{1,6}\s/.test(rows[i]!) &&
        !(body.length > 0 && ITEM.test(rows[i]!));
        i += 1
      )
        body.push(rows[i]!);
      blocks.push(
        <p key={key} className="m-0">
          {lines(body.join("\n"))}
        </p>,
      );
    }
  }
  return <div className="grid gap-2.5 text-sm leading-6 [overflow-wrap:anywhere]">{blocks}</div>;
}
