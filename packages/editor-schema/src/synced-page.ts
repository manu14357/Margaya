import { Node } from "@tiptap/core";
import { blockTag, type TagToken, tagAttributes } from "./tag-tokens.js";

// A synced block: another page's content shown live inside this page. The
// block stores only the source page's id, never a copy of its content or
// title, so readers who can't open the source see a placeholder and nothing
// of it leaks through this page's markdown, search text or exports. Viewers
// read the source itself, with their own rights.

export const SYNCED_PAGE_TAG = "margaya-synced-page";

/** How many synced blocks may nest inside one another on screen. */
export const SYNCED_PAGE_MAX_DEPTH = 3;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The source page id, or "" for anything that isn't a plain id. */
export function syncedPageId(value: unknown): string {
  return typeof value === "string" && ID.test(value) ? value : "";
}

/** `<margaya-synced-page id="…" />`, or "" without a source. */
export function syncedPageMarkdown(
  attrs: Record<string, unknown> | undefined,
): string {
  const pageId = syncedPageId(attrs?.pageId);
  if (!pageId) return "";
  return `<${SYNCED_PAGE_TAG}${tagAttributes([["id", pageId]])} />`;
}

export const SyncedPage = Node.create({
  name: "syncedPage",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      pageId: {
        default: "",
        parseHTML: (element: HTMLElement) =>
          syncedPageId(element.getAttribute("id")),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.pageId ? { id: String(attributes.pageId) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: `${SYNCED_PAGE_TAG}[id]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return [SYNCED_PAGE_TAG, HTMLAttributes];
  },

  // The source's text belongs to the source page.
  renderText: () => "",

  markdownTokenizer: blockTag("syncedPage", SYNCED_PAGE_TAG),

  parseMarkdown: (token) => ({
    type: "syncedPage",
    attrs: {
      pageId: syncedPageId((token as TagToken).attributes?.id),
    },
  }),

  renderMarkdown: (node) => syncedPageMarkdown(node.attrs),
});
