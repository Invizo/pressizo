import { isDeepStrictEqual } from "node:util";
import YAML, { isAlias, isMap, isPair, isScalar, isSeq, type Pair, type YAMLMap } from "yaml";

/** One field to change, by its path. `value` undefined takes it out. `day`: only the day of a date changes. */
export type FieldChange = {
  path: string[];
  value: string | boolean | string[] | undefined;
  day?: boolean;
};

export type EditResult = { ok: true; text: string } | { ok: false; reason: string };

class Unusual extends Error {}

/**
 * Changes single values of a frontmatter and leaves every other character alone. The library is asked only where a
 * value stands: writing its document back would re-indent lists, change quotes and join folded lines that nobody
 * touched. Afterwards the text is read again, and unless exactly the wanted fields differ nothing is returned.
 */
export function editFrontmatter(source: string, changes: FieldChange[], eol: string): EditResult {
  if (changes.length === 0) return { ok: true, text: source };
  let text = source + eol;
  try {
    const expected = YAML.parse(text) as Record<string, unknown>;
    for (const change of changes) {
      const written = apply(text, change, eol);
      text = written.text;
      expect(expected, change.path, written.value);
    }
    if (!isDeepStrictEqual(YAML.parse(text), expected)) throw new Unusual(changes[0]!.path.join("."));
  } catch (error) {
    const field = error instanceof Unusual ? error.message : changes[0]!.path.join(".");
    return {
      ok: false,
      reason: `The Studio cannot change the field "${field}" in this file without touching other lines, because of the way its frontmatter is written. Change it on GitHub.`,
    };
  }
  return { ok: true, text: text.slice(0, -eol.length) };
}

/** Makes the same change to the plain object, so the two can be compared. An emptied group goes too. */
function expect(root: Record<string, unknown>, path: string[], value: unknown): void {
  const key = path[0]!;
  if (path.length === 1) {
    if (value === undefined) delete root[key];
    else root[key] = value;
    return;
  }
  const group = (root[key] ??= {}) as Record<string, unknown>;
  expect(group, path.slice(1), value);
  if (Object.keys(group).length === 0) delete root[key];
}

type Found = { pair: Pair; map: YAMLMap };

function find(map: YAMLMap, key: string): Found | null {
  const pair = map.items.find((p) => isPair(p) && isScalar(p.key) && p.key.value === key);
  return pair ? { pair, map } : null;
}

const start = (node: unknown): number => (node as { range: [number, number, number] }).range[0];
const end = (node: unknown): number => (node as { range: [number, number, number] }).range[1];

function apply(text: string, change: FieldChange, eol: string): { text: string; value: unknown } {
  const name = change.path.join(".");
  const doc = YAML.parseDocument(text);
  if (doc.errors.length > 0 || !isMap(doc.contents) || doc.contents.flow) throw new Unusual(name);
  let map: YAMLMap = doc.contents;
  const trail: Found[] = [];
  for (const [i, key] of change.path.entries()) {
    const found = find(map, key);
    if (!found) {
      if (change.value === undefined) return { text, value: undefined };
      return add(text, map, trail, change.path.slice(i), change.value, eol, name);
    }
    trail.push(found);
    if (i === change.path.length - 1) break;
    const next = found.pair.value;
    if (isMap(next)) map = next;
    else if (next === null || (isScalar(next) && next.value === null)) {
      if (change.value === undefined) return { text, value: undefined };
      return add(text, null, trail, change.path.slice(i + 1), change.value, eol, name);
    } else throw new Unusual(name);
  }
  if (change.value === undefined) return remove(text, trail, name);
  return replace(text, trail.at(-1)!, change, eol, name);
}

/** `value` as it stands in the file: the quotes the field already has, and quotes where YAML needs them. */
function render(value: string | boolean, like: unknown, flow: boolean): string {
  if (typeof value === "boolean") return String(value);
  const type = isScalar(like) ? like.type : undefined;
  const quotes =
    /[\r\n]/.test(value) || (flow && /[[\]{},]/.test(value))
      ? "QUOTE_DOUBLE"
      : type === "QUOTE_DOUBLE" || type === "QUOTE_SINGLE"
        ? type
        : "PLAIN";
  return YAML.stringify(value, { lineWidth: 0, version: "1.1", defaultStringType: quotes }).trimEnd();
}

const renderList = (items: string[]): string => `[${items.map((t) => render(t, null, true)).join(", ")}]`;

function replace(
  text: string,
  { pair, map }: Found,
  change: FieldChange,
  eol: string,
  name: string,
): { text: string; value: unknown } {
  const node = pair.value;
  const value = change.value!;
  if (isAlias(node)) throw new Unusual(name);
  if (node === null || start(node) === end(node)) {
    // "cover:" with nothing after it: the value goes right behind the colon.
    const colon = text.indexOf(":", end(pair.key));
    const shown = Array.isArray(value)
      ? renderList(value)
      : change.day
        ? value
        : render(value, null, !!map.flow);
    return { text: `${text.slice(0, colon + 1)} ${String(shown)}${text.slice(colon + 1)}`, value };
  }
  const from = start(node);
  const to = end(node);
  let shown: string;
  let result: unknown = value;
  if (Array.isArray(value)) {
    if (isSeq(node) && !node.flow) {
      const indent = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
      if (/\S/.test(indent)) throw new Unusual(name);
      shown = value
        .map((t) => `- ${render(t, isSeq(node) ? node.items[0] : null, false)}`)
        .join(eol + indent);
    } else shown = renderList(value);
  } else if (change.day && isScalar(node) && typeof node.value === "string") {
    const rest = node.value.trim().slice(10);
    result = `${String(value)}${rest}`;
    const quote = node.type === "QUOTE_DOUBLE" ? '"' : node.type === "QUOTE_SINGLE" ? "'" : "";
    shown = `${quote}${String(result)}${quote}`;
  } else shown = render(value, node, !!map.flow);
  // A folded text or a list ends after its last line break, which the next field needs.
  const tail = /\r?\n$/.exec(text.slice(from, to)) ? eol : "";
  return { text: text.slice(0, from) + shown + tail + text.slice(to), value: result };
}

function add(
  text: string,
  map: YAMLMap | null,
  trail: Found[],
  path: string[],
  value: string | boolean | string[],
  eol: string,
  name: string,
): { text: string; value: unknown } {
  let indent = "";
  let at = text.length;
  if (map && trail.length > 0) {
    // Into a group that exists: behind its last field, as far in as its first.
    const first = map.items[0];
    const last = map.items.at(-1);
    if (map.flow || !first || !last) throw new Unusual(name);
    const from = start(first.key);
    indent = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
    at = lineEnd(text, last.value === null ? end(last.key) : Math.max(end(last.key), end(last.value)));
  } else if (!map) {
    // Into a group that is there but empty.
    const key = trail.at(-1)!.pair.key;
    const from = start(key);
    indent = `${text.slice(text.lastIndexOf("\n", from - 1) + 1, from)}  `;
    at = lineEnd(text, end(key));
  }
  if (/\S/.test(indent)) throw new Unusual(name);
  const lines = path.map((key, i) => {
    const front = `${indent}${"  ".repeat(i)}${key}:`;
    if (i < path.length - 1) return front;
    const isDay = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && /date/i.test(key);
    return `${front} ${Array.isArray(value) ? renderList(value) : isDay ? value : render(value, null, false)}`;
  });
  return { text: text.slice(0, at) + lines.join(eol) + eol + text.slice(at), value };
}

/** Where the line that holds `at` ends, behind its line break. `at` may already be there after a folded text. */
function lineEnd(text: string, at: number): number {
  if (text[at - 1] === "\n") return at;
  const next = text.indexOf("\n", at);
  return next === -1 ? text.length : next + 1;
}

function remove(text: string, trail: Found[], name: string): { text: string; value: undefined } {
  // A group that would be left empty goes as a whole.
  let i = trail.length - 1;
  while (i > 0 && trail[i]!.map.items.length === 1) i--;
  const { pair, map } = trail[i]!;
  if (map.flow) throw new Unusual(name);
  const from = text.lastIndexOf("\n", start(pair.key) - 1) + 1;
  if (/\S/.test(text.slice(from, start(pair.key)))) throw new Unusual(name);
  const to = lineEnd(text, pair.value === null ? end(pair.key) : Math.max(end(pair.key), end(pair.value)));
  return { text: text.slice(0, from) + text.slice(to), value: undefined };
}
