import type { JSONContent } from "@tiptap/core";
import { formatTaskKey, taskUrl } from "@/lib/task-key";

// What the "@" and "[[" pickers (and the slash menu's "Link to page" and
// "Link to task") offer, and the node each choice inserts: a member
// mention, a page link, a task link, or a new page linked in place.

export type ReferenceKind = "member" | "page" | "task";

export type ReferenceItem =
  | { kind: "member"; id: string; label: string; image?: string | null }
  | {
      kind: "page";
      id: string;
      title: string;
      logoKind?: string | null;
      logoValue?: string | null;
      projectName?: string;
    }
  | {
      kind: "task";
      id: string;
      title: string;
      key: string;
      workspaceId: string;
      projectId: string;
      projectName?: string;
    }
  | { kind: "create"; title: string };

export type MemberCandidate = {
  id: string;
  label: string;
  image?: string | null;
};

export type PageCandidate = {
  id: string;
  title: string;
  logoKind?: string | null;
  logoValue?: string | null;
  archivedAt?: unknown;
};

/** A global-search result (pages and tasks are used). */
export type SearchCandidate = {
  id: string;
  type: string;
  title: string;
  projectId?: string;
  projectName?: string;
  projectSlug?: string;
  workspaceId?: string;
  taskNumber?: number;
};

const PER_KIND = 6;

function matches(text: string, needle: string): boolean {
  return text.toLowerCase().includes(needle);
}

/**
 * The picker's list for `query`: members (for "@"), then pages (the
 * project's own first, then other projects' from search), then tasks
 * (from search), each at most six, and "Create page" when a page title
 * was typed and the caller may create pages.
 */
export function referenceItems({
  query,
  kinds,
  members = [],
  projectPages = [],
  searchResults = [],
  currentPageId,
  workspaceId,
  canCreatePage,
  untitled,
}: {
  query: string;
  kinds: readonly ReferenceKind[];
  members?: readonly MemberCandidate[];
  projectPages?: readonly PageCandidate[];
  searchResults?: readonly SearchCandidate[];
  currentPageId?: string;
  workspaceId: string;
  canCreatePage: boolean;
  untitled: string;
}): ReferenceItem[] {
  const needle = query.trim().toLowerCase();
  const items: ReferenceItem[] = [];

  if (kinds.includes("member")) {
    for (const member of members) {
      if (items.length >= PER_KIND) break;
      if (!needle || matches(member.label, needle)) {
        items.push({
          kind: "member",
          id: member.id,
          label: member.label,
          image: member.image ?? null,
        });
      }
    }
  }

  if (kinds.includes("page")) {
    const pages: ReferenceItem[] = [];
    const seen = new Set<string>(currentPageId ? [currentPageId] : []);
    for (const page of projectPages) {
      if (pages.length >= PER_KIND) break;
      if (seen.has(page.id) || page.archivedAt) continue;
      if (needle && !matches(page.title.trim() || untitled, needle)) continue;
      seen.add(page.id);
      pages.push({
        kind: "page",
        id: page.id,
        title: page.title,
        logoKind: page.logoKind ?? null,
        logoValue: page.logoValue ?? null,
      });
    }
    for (const result of searchResults) {
      if (pages.length >= PER_KIND) break;
      if (result.type !== "page" || seen.has(result.id)) continue;
      seen.add(result.id);
      pages.push({
        kind: "page",
        id: result.id,
        title: result.title,
        projectName: result.projectName,
      });
    }
    items.push(...pages);
  }

  if (kinds.includes("task") && needle) {
    let count = 0;
    for (const result of searchResults) {
      if (count >= PER_KIND) break;
      if (result.type !== "task" || !result.projectId) continue;
      count += 1;
      items.push({
        kind: "task",
        id: result.id,
        title: result.title,
        key: result.projectSlug
          ? formatTaskKey(result.projectSlug, result.taskNumber)
          : "",
        workspaceId: result.workspaceId ?? workspaceId,
        projectId: result.projectId,
        projectName: result.projectName,
      });
    }
  }

  const title = query.trim();
  if (kinds.includes("page") && canCreatePage && title) {
    const exists = items.some(
      (item) =>
        item.kind === "page" && item.title.trim().toLowerCase() === needle,
    );
    if (!exists) items.push({ kind: "create", title: title.slice(0, 255) });
  }
  return items;
}

/** The node a chosen item becomes ("create" is linked once it exists). */
export function referenceNode(
  item: Exclude<ReferenceItem, { kind: "create" }>,
): JSONContent {
  switch (item.kind) {
    case "member":
      return {
        type: "margayaMention",
        attrs: { id: item.id, label: item.label },
      };
    case "page":
      return {
        type: "margayaPageLink",
        attrs: { pageId: item.id, title: item.title },
      };
    case "task":
      return {
        type: "margayaIssueLink",
        attrs: {
          url: taskUrl({
            workspaceId: item.workspaceId,
            projectId: item.projectId,
            taskId: item.id,
          }),
          issueKey: item.key,
          taskId: item.id,
        },
      };
  }
}
