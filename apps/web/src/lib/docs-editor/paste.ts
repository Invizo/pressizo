/**
 * What comes from a website or a word processor, made into HTML the schema of a doc can read. Headings, lists, links
 * and bold stay. The schema itself leaves out scripts, styles and every tag it does not know.
 */

/** Google Docs wraps everything in a bold that is not bold; Word writes lists as paragraphs with a sign in front. */
export function cleanPasted(html: string): { html: string; pictures: boolean } {
  // Text from the editor itself is already right, and has numbers in it that must stay.
  if (html.includes("data-pm-slice")) return { html, pictures: false };
  const page = new DOMParser().parseFromString(html, "text/html");
  const { body } = page;
  const pictures = body.querySelector("img, picture, svg image") !== null;
  body
    .querySelectorAll("script, style, template, noscript, iframe, object, svg, img, picture, [hidden]")
    .forEach((el) => el.remove());
  for (const el of body.querySelectorAll<HTMLElement>("[style]")) {
    const style = (el.getAttribute("style") ?? "").replace(/\s+/g, "").toLowerCase();
    if (
      /(^|;)(display:none|visibility:hidden|mso-hide:all|opacity:0(;|$)|font-size:0(px|pt|em)?(;|$))/.test(
        style,
      )
    )
      el.remove();
    else if ((el.tagName === "B" || el.tagName === "STRONG") && /font-weight:(normal|[1-4]00)/.test(style))
      el.replaceWith(...el.childNodes);
  }
  wordLists(page);
  // Mails and older websites lay out their text with tables of one cell.
  for (const table of [...body.querySelectorAll("table")].reverse())
    if (table.querySelectorAll("td, th").length === 1)
      table.replaceWith(...table.querySelector("td, th")!.childNodes);
  return { html: body.innerHTML, pictures };
}

const level = (el: Element): number | null => {
  const found = /mso-list:[^;"']*?level(\d)/i.exec(el.getAttribute("style") ?? "");
  return found ? Number(found[1]) : null;
};

function wordLists(page: Document): void {
  type Open = { list: HTMLElement; level: number };
  let open: Open[] = [];
  let last: Element | null = null;
  for (const line of [...page.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6")]) {
    const deep = level(line);
    if (deep === null) continue;
    const mark = [...line.querySelectorAll<HTMLElement>("span")].find((s) =>
      /mso-list:\s*ignore/i.test(s.getAttribute("style") ?? ""),
    );
    const sign = mark?.textContent?.trim() ?? "";
    mark?.remove();
    const ordered = /^\(?[0-9a-z]{1,4}[.)]$/i.test(sign);
    // Something else between two lines ends the list.
    if (last && line.previousElementSibling !== last) open = [];
    while (open.length > 0 && open.at(-1)!.level > deep) open.pop();
    if (open.at(-1)?.level !== deep) {
      const list = page.createElement(ordered ? "ol" : "ul");
      const parent = open.at(-1)?.list.lastElementChild;
      if (parent) parent.append(list);
      else line.before(list);
      open.push({ list, level: deep });
    }
    const item = page.createElement("li");
    const text = page.createElement("p");
    text.append(...line.childNodes);
    item.append(text);
    open.at(-1)!.list.append(item);
    line.remove();
    last = open[0]!.list;
  }
}

/** Text without HTML that somebody wrote with the signs of Markdown. */
export const looksLikeMarkdown = (text: string): boolean =>
  /^(#{1,6} |[-*+] |\d+[.)] |> |\|.+\|$|```)/m.test(text) || /\[[^\]]+\]\((https?:|\/)/.test(text);
