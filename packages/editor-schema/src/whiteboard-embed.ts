import { Node } from "@tiptap/core";
import { blockTag, type TagToken, tagAttributes } from "./tag-tokens.js";

// A live preview of a project whiteboard, or of one frame on it, inside a
// page. The block stores only ids plus the board's title as it was when the
// block was made (for markdown, search and readers who can't open the
// board); viewers draw the preview from the board itself, so it follows
// every edit and respects who may see the board.

export const WHITEBOARD_EMBED_TAG = "margaya-whiteboard";

export const WHITEBOARD_EMBED_LIMITS = {
  id: 64,
  title: 300,
} as const;

export type WhiteboardEmbedAttributes = {
  whiteboardId: string;
  /** A frame on the board to show alone, or "" for the whole board. */
  frameId: string;
  /** The board's (or frame's) title when the block was made. */
  title: string;
};

const ID = /^[A-Za-z0-9_-]+$/;

function id(value: unknown): string {
  return typeof value === "string" &&
    value.length <= WHITEBOARD_EMBED_LIMITS.id &&
    ID.test(value)
    ? value
    : "";
}

/** Attribute values a block may hold: plain ids and bounded text. */
export function whiteboardEmbedAttributes(
  attrs: Record<string, unknown> | undefined,
): WhiteboardEmbedAttributes {
  const whiteboardId = id(attrs?.whiteboardId);
  return {
    whiteboardId,
    frameId: whiteboardId ? id(attrs?.frameId) : "",
    title:
      typeof attrs?.title === "string"
        ? attrs.title
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, WHITEBOARD_EMBED_LIMITS.title)
        : "",
  };
}

/** `<margaya-whiteboard id="…" frame="…" title="…" />`; empty values left out. */
export function whiteboardEmbedMarkdown(
  attrs: Record<string, unknown> | undefined,
): string {
  const embed = whiteboardEmbedAttributes(attrs);
  if (!embed.whiteboardId) return "";
  return `<${WHITEBOARD_EMBED_TAG}${tagAttributes([
    ["id", embed.whiteboardId],
    ["frame", embed.frameId],
    ["title", embed.title],
  ])} />`;
}

export const WhiteboardEmbed = Node.create({
  name: "whiteboardEmbed",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      whiteboardId: {
        default: "",
        parseHTML: (element: HTMLElement) => id(element.getAttribute("id")),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.whiteboardId
            ? { id: String(attributes.whiteboardId) }
            : {},
      },
      frameId: {
        default: "",
        parseHTML: (element: HTMLElement) => id(element.getAttribute("frame")),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.frameId ? { frame: String(attributes.frameId) } : {},
      },
      title: {
        default: "",
        parseHTML: (element: HTMLElement) =>
          whiteboardEmbedAttributes({
            whiteboardId: "x",
            title: element.getAttribute("title") ?? "",
          }).title,
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.title ? { title: String(attributes.title) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: `${WHITEBOARD_EMBED_TAG}[id]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return [WHITEBOARD_EMBED_TAG, HTMLAttributes];
  },

  renderText({ node }) {
    return String(node.attrs.title ?? "");
  },

  markdownTokenizer: blockTag("whiteboardEmbed", WHITEBOARD_EMBED_TAG),

  parseMarkdown: (token) => {
    const attributes = (token as TagToken).attributes ?? {};
    return {
      type: "whiteboardEmbed",
      attrs: whiteboardEmbedAttributes({
        whiteboardId: attributes.id,
        frameId: attributes.frame,
        title: attributes.title,
      }),
    };
  },

  renderMarkdown: (node) => whiteboardEmbedMarkdown(node.attrs),
});
