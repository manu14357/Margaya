// Word and Outlook copy a list as plain paragraphs that carry their level in
// a style ("mso-list:l0 level2 lfo1") and their bullet or number as text.
// Read as they are, the bullets become part of the sentences. Here they turn
// back into lists; everything else is left to the editor.

const LIST = /mso-list:\s*(?!Ignore)[^;"']*\blevel(\d)/i;
const MARKER = '[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]';
/** "1.", "a)", "iv.", "(2)": anything else marks an unordered list. */
const NUMBERED = /^\(?(?:\d{1,3}|[a-z]|[ivxlcdm]{1,6})[.)]$/i;

function listLevel(element: Element): number | null {
  const level = LIST.exec(element.getAttribute("style") ?? "")?.[1];
  return level ? Math.max(1, Number(level)) : null;
}

/** Pasted HTML with Word's list paragraphs as real lists. */
export function officeListsToHtml(html: string): string {
  if (!/mso-list/i.test(html)) return html;
  // The markers of older versions sit inside conditional comments.
  const document = new DOMParser().parseFromString(
    html
      .replace(/<!--\[if !supportLists\]-->|<!\[if !supportLists\]>/gi, "")
      .replace(/<!--\[endif\]-->|<!\[endif\]>/gi, ""),
    "text/html",
  );
  const items = [...document.querySelectorAll("p, h1, h2, h3, h4, h5, h6")];
  /** The open lists, outermost first. */
  let open: { level: number; list: Element }[] = [];
  let previous: Element | null = null;

  for (const item of items) {
    const level = listLevel(item);
    if (level === null) continue;
    const marker = item.querySelector(MARKER);
    const text = (marker?.textContent ?? "").replace(/[\s\u00a0]+/g, "");
    marker?.remove();
    const kind = NUMBERED.test(text) ? "ol" : "ul";

    // A list goes on while its paragraphs follow each other.
    const top = open[0]?.list;
    if (!top || top !== previous || item.previousElementSibling !== top) {
      open = [];
    }
    while (open.length > 0 && (open.at(-1)?.level ?? 0) > level) open.pop();
    const current = open.at(-1);
    if (
      current?.level === level &&
      open.length === 1 &&
      current.list.localName !== kind
    ) {
      open = [];
    }
    let target = open.at(-1);
    if (!target || target.level < level) {
      const list = document.createElement(kind);
      const parent = target?.list.lastElementChild;
      if (parent) parent.append(list);
      else item.before(list);
      target = { level, list };
      open.push(target);
    }
    const entry = document.createElement("li");
    const paragraph = document.createElement("p");
    paragraph.append(...item.childNodes);
    entry.append(paragraph);
    target.list.append(entry);
    item.remove();
    previous = open[0]?.list ?? null;
  }
  return document.body.innerHTML;
}
