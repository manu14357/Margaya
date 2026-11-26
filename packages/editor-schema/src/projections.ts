import type { JSONContent } from "@tiptap/core";
import { databasePlainText, normalizeDatabase } from "./database/model.js";

// Projections the server derives from a page document on every persist:
// plain text for search, and the entities the document references.

function inlineText(node: JSONContent): string {
  switch (node.type) {
    case "text":
      return node.text ?? "";
    case "hardBreak":
      return "\n";
    case "margayaMention":
      return `@${String(node.attrs?.label ?? "")}`;
    case "margayaIssueLink":
      return String(node.attrs?.issueKey ?? "");
    case "margayaPageLink":
      return String(node.attrs?.title ?? "");
    case "dateChip":
      return String(node.attrs?.date ?? "");
    case "mathInline":
      return String(node.attrs?.latex ?? "");
    default:
      return (node.content ?? []).map(inlineText).join("");
  }
}

// Images are left out: they are blocks in a page, so counting them would
// flatten a document with a top-level image into one line.
function isTextBlock(node: JSONContent): boolean {
  return (node.content ?? []).some(
    (child) =>
      child.type === "text" ||
      child.type === "hardBreak" ||
      child.type === "margayaMention" ||
      child.type === "margayaIssueLink" ||
      child.type === "margayaPageLink" ||
      child.type === "attachmentCard" ||
      child.type === "dateChip" ||
      child.type === "mathInline",
  );
}

// Atom blocks whose text is in their attributes.
function atomBlockText(node: JSONContent): string | null {
  const attrs = node.attrs ?? {};
  if (node.type === "bookmarkCard") {
    return [attrs.title, attrs.description, attrs.url]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean)
      .join(" ");
  }
  if (node.type === "whiteboardEmbed") return String(attrs.title ?? "");
  // A synced block's text belongs to its source page.
  if (node.type === "syncedPage") return "";
  if (node.type === "mathBlock") return String(attrs.latex ?? "");
  if (node.type === "pageDatabase") {
    return attrs.data
      ? databasePlainText(normalizeDatabase(attrs.data)).join("\n")
      : "";
  }
  return null;
}

function collectBlocks(node: JSONContent, lines: string[]) {
  const atomText = atomBlockText(node);
  if (atomText !== null) {
    if (atomText.trim()) lines.push(atomText.trim());
    return;
  }
  if (isTextBlock(node)) {
    const text = inlineText(node).trim();
    if (text) lines.push(text);
    return;
  }
  for (const child of node.content ?? []) collectBlocks(child, lines);
}

/**
 * Plain text: text, "@label" for mentions, task keys and page-link titles,
 * with one newline between blocks. Empty blocks are skipped.
 */
export function jsonToPlainText(json: JSONContent): string {
  const lines: string[] = [];
  collectBlocks(json, lines);
  return lines.join("\n");
}

export type DocumentReferences = {
  /** Mentioned members. */
  userIds: string[];
  /** Linked tasks, by id. */
  taskIds: string[];
  /** Task links that carry only a key (for example WEB-12); resolve them in the workspace. */
  taskKeys: string[];
  /** Linked pages. */
  pageIds: string[];
};

/**
 * The members, tasks and pages a document references, each once, in
 * document order. A page linking to itself (`selfPageId`) is ignored.
 */
export function referencesFromJson(
  json: JSONContent,
  { selfPageId }: { selfPageId?: string } = {},
): DocumentReferences {
  const userIds = new Set<string>();
  const taskIds = new Set<string>();
  const taskKeys = new Set<string>();
  const pageIds = new Set<string>();

  const visit = (node: JSONContent) => {
    const attrs = node.attrs ?? {};
    if (node.type === "margayaMention" && attrs.id) {
      userIds.add(String(attrs.id));
    } else if (node.type === "margayaIssueLink") {
      if (attrs.taskId) taskIds.add(String(attrs.taskId));
      else if (attrs.issueKey) taskKeys.add(String(attrs.issueKey));
    } else if (node.type === "margayaPageLink" && attrs.pageId) {
      const pageId = String(attrs.pageId);
      if (pageId !== selfPageId) pageIds.add(pageId);
    } else if (node.type === "syncedPage" && attrs.pageId) {
      // A synced block links its source page.
      const pageId = String(attrs.pageId);
      if (pageId !== selfPageId) pageIds.add(pageId);
    } else if (node.type === "pageDatabase" && attrs.data) {
      // A row opened as a page links that page.
      for (const row of normalizeDatabase(attrs.data).rows) {
        if (row.pageId && row.pageId !== selfPageId) pageIds.add(row.pageId);
      }
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(json);

  return {
    userIds: [...userIds],
    taskIds: [...taskIds],
    taskKeys: [...taskKeys],
    pageIds: [...pageIds],
  };
}
