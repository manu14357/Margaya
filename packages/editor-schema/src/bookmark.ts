import { Node } from "@tiptap/core";
import { escapeHtml } from "./escape.js";
import { blockTag, type TagToken, tagAttributes } from "./tag-tokens.js";

// A link card: a web page's title, description, site name, icon and preview
// image, read once by the server when the card is made and stored with the
// card, so viewers (public pages included) never fetch anything themselves.

export const BOOKMARK_TAG = "margaya-bookmark";

/** Upper bounds for the stored preview text (the server trims to these). */
export const BOOKMARK_LIMITS = {
  url: 2048,
  title: 300,
  description: 500,
  siteName: 100,
} as const;

export type BookmarkAttributes = {
  url: string;
  title: string;
  description: string;
  siteName: string;
  iconUrl: string;
  imageUrl: string;
};

/** The URL when it is an absolute http(s) URL, else "". */
export function httpUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > BOOKMARK_LIMITS.url) {
    return "";
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : "";
  } catch {
    return "";
  }
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** Attribute values a card may hold: http(s) URLs and bounded text only. */
export function bookmarkAttributes(
  attrs: Record<string, unknown> | undefined,
): BookmarkAttributes {
  return {
    url: httpUrl(attrs?.url),
    title: text(attrs?.title, BOOKMARK_LIMITS.title),
    description: text(attrs?.description, BOOKMARK_LIMITS.description),
    siteName: text(attrs?.siteName, BOOKMARK_LIMITS.siteName),
    iconUrl: httpUrl(attrs?.iconUrl),
    imageUrl: httpUrl(attrs?.imageUrl),
  };
}

/** `<margaya-bookmark url="…" title="…" … />`; empty values are left out. */
export function bookmarkMarkdown(attrs: Record<string, unknown> | undefined) {
  const card = bookmarkAttributes(attrs);
  if (!card.url) {
    const raw = typeof attrs?.url === "string" ? attrs.url : "";
    return raw ? escapeHtml(raw) : "";
  }
  return `<${BOOKMARK_TAG}${tagAttributes([
    ["url", card.url],
    ["title", card.title],
    ["description", card.description],
    ["site-name", card.siteName],
    ["icon", card.iconUrl],
    ["image", card.imageUrl],
  ])} />`;
}

const HTML_ATTRIBUTES: ReadonlyArray<[keyof BookmarkAttributes, string]> = [
  ["url", "url"],
  ["title", "title"],
  ["description", "description"],
  ["siteName", "site-name"],
  ["iconUrl", "icon"],
  ["imageUrl", "image"],
];

export const BookmarkCard = Node.create({
  name: "bookmarkCard",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return Object.fromEntries(
      HTML_ATTRIBUTES.map(([name, html]) => [
        name,
        {
          default: "",
          parseHTML: (element: HTMLElement) =>
            bookmarkAttributes({ [name]: element.getAttribute(html) ?? "" })[
              name
            ],
          renderHTML: (attributes: Record<string, unknown>) =>
            attributes[name] ? { [html]: String(attributes[name]) } : {},
        },
      ]),
    );
  },

  parseHTML() {
    return [{ tag: `${BOOKMARK_TAG}[url]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return [BOOKMARK_TAG, HTMLAttributes];
  },

  renderText({ node }) {
    return String(node.attrs.title || node.attrs.url || "");
  },

  markdownTokenizer: blockTag("bookmarkCard", BOOKMARK_TAG),

  parseMarkdown: (token) => {
    const attributes = (token as TagToken).attributes ?? {};
    return {
      type: "bookmarkCard",
      attrs: bookmarkAttributes({
        url: attributes.url,
        title: attributes.title,
        description: attributes.description,
        siteName: attributes["site-name"],
        iconUrl: attributes.icon,
        imageUrl: attributes.image,
      }),
    };
  },

  renderMarkdown: (node) => bookmarkMarkdown(node.attrs),
});
