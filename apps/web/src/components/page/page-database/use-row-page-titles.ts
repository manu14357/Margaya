import { type DatabaseData, rowValue } from "@margaya/editor-schema";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useUpdatePage } from "@/hooks/mutations/page/use-update-page";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import { setCell } from "@/lib/page-database/ops";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import {
  DATABASE_ORIGIN,
  DATABASE_SYNC_ORIGIN,
  type DatabaseChange,
} from "./use-database-store";

// A row opened as a page and that page are one thing, so they share one
// name: renaming the row renames its page, and renaming the page (in the
// page itself, the page tree, anywhere) renames the row.

function titleText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Rows with a page whose title an edit changed: page id → new title. */
export function renamedRowPages(
  before: DatabaseData,
  after: DatabaseData,
): Map<string, string> {
  const renamed = new Map<string, string>();
  const title = after.properties[0];
  if (title?.type !== "title") return renamed;
  const previous = new Map(before.rows.map((row) => [row.id, row]));
  for (const row of after.rows) {
    if (!row.pageId) continue;
    const old = previous.get(row.id);
    if (!old || old.pageId !== row.pageId) continue;
    const next = titleText(rowValue(row, title));
    if (next !== titleText(rowValue(old, title))) {
      renamed.set(row.pageId, next.slice(0, 255));
    }
  }
  return renamed;
}

/**
 * The changes that bring rows in line with their pages' titles. `seen`
 * holds the page titles last looked at: a page is copied into its row the
 * first time it is seen and then only when its title changes, so a row
 * renamed a moment ago (its page not yet refreshed) is never set back.
 */
export function rowTitlesFromPages(
  data: DatabaseData,
  pages: readonly { id: string; title: string }[],
  seen: Map<string, string>,
  skip: ReadonlySet<string> = new Set(),
): { rowId: string; title: string | null }[] {
  const title = data.properties[0];
  if (title?.type !== "title") return [];
  const byId = new Map(pages.map((page) => [page.id, page]));
  const out: { rowId: string; title: string | null }[] = [];
  for (const row of data.rows) {
    if (!row.pageId || skip.has(row.pageId)) continue;
    const page = byId.get(row.pageId);
    if (!page) continue;
    const pageTitle = page.title.trim();
    const last = seen.get(row.pageId);
    seen.set(row.pageId, pageTitle);
    if (last === pageTitle) continue;
    if (titleText(rowValue(row, title)) !== pageTitle) {
      out.push({ rowId: row.id, title: pageTitle || null });
    }
  }
  return out;
}

type Input = {
  data: DatabaseData;
  /** Writes the database (the second argument is the Yjs origin). */
  update: (change: DatabaseChange, origin?: string) => void;
  editable: boolean;
  /** Rows can have pages here (a member's view of a project page). */
  enabled: boolean;
  projectId: string;
};

/**
 * Keeps the titles of rows that have pages and of those pages the same.
 * Returns the `update` the block's views use, which renames a row's page
 * along with the row.
 */
export function useRowPageTitles({
  data,
  update,
  editable,
  enabled,
  projectId,
}: Input): (change: DatabaseChange) => void {
  const { t } = useTranslation();
  const linked = enabled && data.rows.some((row) => row.pageId);
  const pages = useGetPages(projectId, { enabled: linked });
  const { mutate: renamePage } = useUpdatePage();
  // Pages being renamed from here, and the titles last seen of each page.
  const pending = useRef(new Map<string, string>());
  const seen = useRef(new Map<string, string>());

  const sync = enabled && editable;
  const tracked = useCallback(
    (change: DatabaseChange) => {
      let before: DatabaseData | null = null;
      let after: DatabaseData | null = null;
      update((current) => {
        const next = change(current);
        before = current;
        after = next;
        return next;
      }, DATABASE_ORIGIN);
      if (!sync || !before || !after) return;
      for (const [pageId, title] of renamedRowPages(before, after)) {
        pending.current.set(pageId, title);
        seen.current.set(pageId, title);
        renamePage(
          { pageId, projectId, json: { title } },
          {
            onError: (error, _variables, context) => {
              // The row keeps its new name: the page list rolls back to the
              // old title, which is not copied over it unless it changes.
              const old = context?.list?.find((page) => page.id === pageId);
              if (old) seen.current.set(pageId, old.title.trim());
              toast.error(
                pageErrorMessage(error) ?? t("pages:toasts.titleError"),
              );
            },
            onSettled: () => {
              if (pending.current.get(pageId) === title) {
                pending.current.delete(pageId);
              }
            },
          },
        );
      }
    },
    [update, sync, renamePage, projectId, t],
  );

  const pageList = pages.data;
  const fetching = pages.isFetching;
  useEffect(() => {
    if (!sync || !pageList || fetching) return;
    const title = data.properties[0];
    if (!title) return;
    const changes = rowTitlesFromPages(
      data,
      pageList,
      seen.current,
      new Set(pending.current.keys()),
    );
    if (changes.length === 0) return;
    update(
      (current) =>
        changes.reduce(
          (next, change) => setCell(next, change.rowId, title.id, change.title),
          current,
        ),
      DATABASE_SYNC_ORIGIN,
    );
  }, [sync, pageList, fetching, data, update]);

  return tracked;
}
