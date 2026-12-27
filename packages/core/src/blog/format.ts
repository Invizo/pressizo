export type FormatKind =
  "h2" | "h3" | "bold" | "italic" | "link" | "ul" | "ol" | "quote" | "code" | "image" | "table";

const NEW_TABLE = "| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n|  |  |";

export type Edit = { text: string; start: number; end: number };

/** Wraps the selection (or a placeholder word) in markers and keeps the placeholder selected. */
function wrap(text: string, s: number, e: number, left: string, right: string, placeholder: string): Edit {
  const chosen = text.slice(s, e) || placeholder;
  const next = text.slice(0, s) + left + chosen + right + text.slice(e);
  return { text: next, start: s + left.length, end: s + left.length + chosen.length };
}

/** Prefixes every line the selection touches. */
function prefixLines(text: string, s: number, e: number, prefix: (i: number) => string): Edit {
  const from = text.lastIndexOf("\n", s - 1) + 1;
  const nl = text.indexOf("\n", e);
  const to = nl === -1 ? text.length : nl;
  const lines = text.slice(from, to).split("\n");
  const out = lines.map((l, i) => prefix(i) + l).join("\n");
  return { text: text.slice(0, from) + out + text.slice(to), start: from, end: from + out.length };
}

/**
 * What a toolbar button does to the text. Pure so it can be tested: the editor only applies the result
 * to the textarea. `value` is the link address or the image Markdown for the two buttons that need one.
 */
export function applyFormat(
  text: string,
  start: number,
  end: number,
  kind: FormatKind,
  value?: string,
): Edit {
  switch (kind) {
    case "h2":
      return prefixLines(text, start, end, () => "## ");
    case "h3":
      return prefixLines(text, start, end, () => "### ");
    case "bold":
      return wrap(text, start, end, "**", "**", "bold text");
    case "italic":
      return wrap(text, start, end, "_", "_", "italic text");
    case "code": {
      const chosen = text.slice(start, end);
      return chosen.includes("\n")
        ? wrap(text, start, end, "```\n", "\n```", "code")
        : wrap(text, start, end, "`", "`", "code");
    }
    case "quote":
      return prefixLines(text, start, end, () => "> ");
    case "ul":
      return prefixLines(text, start, end, () => "- ");
    case "ol":
      return prefixLines(text, start, end, (i) => `${i + 1}. `);
    case "link": {
      const label = text.slice(start, end) || "link text";
      const address = value ?? "https://";
      const insert = `[${label}](${address})`;
      const next = text.slice(0, start) + insert + text.slice(end);
      const a = start + label.length + 3;
      return { text: next, start: a, end: a + address.length };
    }
    case "image": {
      const insert = value ?? "";
      const lead = start > 0 && text[start - 1] !== "\n" ? "\n\n" : "";
      const trail = end < text.length && text[end] !== "\n" ? "\n\n" : "";
      const next = text.slice(0, start) + lead + insert + trail + text.slice(end);
      const pos = start + lead.length + insert.length;
      return { text: next, start: pos, end: pos };
    }
    case "table": {
      // After the line the caret is in, with an empty line on both sides: a table that touches text is not one.
      const nl = text.indexOf("\n", end);
      const at = nl === -1 ? text.length : nl;
      const before = text.slice(0, at).replace(/\n+$/, "");
      const after = text.slice(at).replace(/^\n+/, "");
      const lead = before ? `${before}\n\n` : "";
      const first = lead.length + 2;
      return {
        text: lead + NEW_TABLE + (after ? `\n\n${after}` : ""),
        start: first,
        end: first + "Column 1".length,
      };
    }
  }
}
