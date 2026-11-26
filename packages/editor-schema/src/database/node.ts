import { mergeAttributes, Node } from "@tiptap/core";
import {
  DATABASE_TAG,
  databaseMarkdown,
  databaseTokenizer,
  parseDatabaseToken,
} from "./markdown.js";
import { normalizeDatabase } from "./model.js";

/**
 * A database block: `id` names its data in the page's Yjs document (see
 * yjs.ts). `data` carries the data itself wherever there is no Yjs document
 * to hold it: JSON documents (versions, the API), markdown, the clipboard
 * and editors without collaboration. Inside a live page it is always null.
 */
export const PageDatabase = Node.create({
  name: "pageDatabase",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      id: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-id") ?? "",
        renderHTML: (attributes) =>
          attributes.id ? { "data-id": String(attributes.id) } : {},
      },
      data: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute("data-database");
          if (!raw) return null;
          try {
            return normalizeDatabase(JSON.parse(raw));
          } catch {
            return null;
          }
        },
        renderHTML: (attributes) =>
          attributes.data
            ? { "data-database": JSON.stringify(attributes.data) }
            : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: `div[data-type="${DATABASE_TAG}"]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes({ "data-type": DATABASE_TAG }, HTMLAttributes),
    ];
  },

  markdownTokenizer: databaseTokenizer,
  parseMarkdown: parseDatabaseToken,

  renderMarkdown(node: { attrs?: Record<string, unknown> }) {
    return databaseMarkdown(node.attrs);
  },
});
