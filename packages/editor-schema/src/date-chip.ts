import { Node } from "@tiptap/core";
import { inlineTag, type TagToken } from "./tag-tokens.js";

// A calendar date inside a line of text. It stores the day only (no time,
// no time zone), so every reader sees the same day; the editor shows it in
// the reader's locale.

export const DATE_TAG = "margaya-date";

/** A real `YYYY-MM-DD` calendar day, or "". */
export function calendarDay(value: unknown): string {
  if (typeof value !== "string") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return "";
  const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? value
    : "";
}

export const DateChip = Node.create({
  name: "dateChip",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      date: {
        default: "",
        parseHTML: (element: HTMLElement) =>
          calendarDay(element.getAttribute("date")),
        renderHTML: (attributes: Record<string, unknown>) => ({
          date: calendarDay(attributes.date),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: `${DATE_TAG}[date]` }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [DATE_TAG, HTMLAttributes, calendarDay(node.attrs.date)];
  },

  renderText({ node }) {
    return calendarDay(node.attrs.date);
  },

  markdownTokenizer: inlineTag("dateChip", DATE_TAG),

  parseMarkdown: (token) => ({
    type: "dateChip",
    attrs: { date: calendarDay((token as TagToken).attributes?.date) },
  }),

  renderMarkdown: (node) => {
    const date = calendarDay(node.attrs?.date);
    return date ? `<${DATE_TAG} date="${date}"></${DATE_TAG}>` : "";
  },
});
