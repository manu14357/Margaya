import {
  DATABASE_LIMITS,
  DATABASE_ROW_LINK_FIELD,
  type DatabaseData,
  type DatabaseRowLink,
  observeDatabase,
  readDatabase,
  readDatabaseRowLink,
  rowValue,
  updateDatabase,
  writeDatabaseRowLink,
} from "@margaya/editor-schema";
import { Link } from "@tanstack/react-router";
import { Table2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import type * as Y from "yjs";
import { useMentionMembers } from "@/hooks/use-mention-members";
import { setCell } from "@/lib/page-database/ops";
import { DatabaseContext, type DatabaseContextValue } from "./database-context";
import { DatabaseRowField } from "./database-row-dialog";
import "./page-database.css";
import { DATABASE_ORIGIN, type DatabaseChange } from "./use-database-store";
import { useLinkedPageDoc } from "./use-linked-page-doc";

// Row pages: a database row opened as its own page shows the row's
// properties above its body, read and written live in the page that holds
// the database.

const pendingLinks = new Map<string, DatabaseRowLink>();

/**
 * Remembers, for this tab, which row a page is about to open as, so the
 * row page can record it in its own document (older row pages, and new
 * ones before their first open, have no record yet).
 */
export function rememberRowPage(pageId: string, link: DatabaseRowLink) {
  pendingLinks.set(pageId, link);
}

function useRowLink(doc: Y.Doc | null, pageId: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!doc) return () => {};
      const map = doc.getMap(DATABASE_ROW_LINK_FIELD);
      map.observe(listener);
      return () => map.unobserve(listener);
    },
    [doc],
  );
  const cache = useRef<{ key: string; link: DatabaseRowLink | null }>({
    key: "",
    link: null,
  });
  const get = useCallback(() => {
    const link =
      (doc ? readDatabaseRowLink(doc) : null) ??
      pendingLinks.get(pageId) ??
      null;
    const key = link
      ? `${link.sourcePageId}|${link.databaseId}|${link.rowId}`
      : "";
    if (cache.current.key !== key) cache.current = { key, link };
    return cache.current.link;
  }, [doc, pageId]);
  return useSyncExternalStore(subscribe, get, get);
}

function useDocDatabase(doc: Y.Doc | null, id: string, synced: boolean) {
  const cache = useRef<{ doc: Y.Doc | null; data: DatabaseData | null }>({
    doc: null,
    data: null,
  });
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!doc) return () => {};
      return observeDatabase(doc, id, () => {
        cache.current = { doc: null, data: null };
        listener();
      });
    },
    [doc, id],
  );
  const get = useCallback(() => {
    if (!doc || !synced) return null;
    if (cache.current.doc === doc) return cache.current.data;
    cache.current = { doc, data: readDatabase(doc, id) };
    return cache.current.data;
  }, [doc, id, synced]);
  return useSyncExternalStore(subscribe, get, get);
}

type Props = {
  /** The row page's own live document. */
  doc: Y.Doc | null;
  pageId: string;
  workspaceId: string;
  projectId: string;
  /** The row page can be edited (its record of the row can be written). */
  editable: boolean;
  /** The row page's title: the row is renamed with it. */
  title?: string;
};

/**
 * The properties of the database row this page is, shown above its body
 * and editable in place when the source page is. Nothing shows for a page
 * that is no row, or whose source page can't be read or no longer lists
 * it.
 */
export function DatabaseRowProperties({
  doc,
  pageId,
  workspaceId,
  projectId,
  editable,
  title,
}: Props) {
  const link = useRowLink(doc, pageId);
  if (!link) return null;
  return (
    <RowProperties
      link={link}
      doc={doc}
      pageId={pageId}
      workspaceId={workspaceId}
      projectId={projectId}
      editable={editable}
      title={title}
    />
  );
}

function RowProperties({
  link,
  doc,
  pageId,
  workspaceId,
  projectId,
  editable,
  title,
}: Props & { link: DatabaseRowLink }) {
  const { t, i18n } = useTranslation();
  const source = useLinkedPageDoc(link.sourcePageId);
  const data = useDocDatabase(source.doc, link.databaseId, source.synced);
  const members = useMentionMembers(workspaceId);
  const row =
    data?.rows.find((r) => r.id === link.rowId && r.pageId === pageId) ?? null;
  const canEdit = editable && source.canWrite;

  // Once the source confirms the row, this page records it for later opens.
  useEffect(() => {
    if (!doc || !row || !editable) return;
    const stored = readDatabaseRowLink(doc);
    if (
      stored?.sourcePageId === link.sourcePageId &&
      stored.databaseId === link.databaseId &&
      stored.rowId === link.rowId
    ) {
      pendingLinks.delete(pageId);
      return;
    }
    writeDatabaseRowLink(doc, link);
    pendingLinks.delete(pageId);
  }, [doc, row, editable, link, pageId]);

  const sourceDoc = source.doc;
  const update = useCallback(
    (change: DatabaseChange) => {
      if (!sourceDoc) return;
      updateDatabase(sourceDoc, link.databaseId, change, DATABASE_ORIGIN);
    },
    [sourceDoc, link.databaseId],
  );
  const names = useMemo(
    () => new Map(members.map((member) => [member.id, member.label])),
    [members],
  );

  // The page and its row share a name: a renamed page renames the row.
  const titleProperty = data?.properties[0];
  const rowTitle =
    row && titleProperty?.type === "title"
      ? rowValue(row, titleProperty)
      : null;
  const rowId = row?.id;
  const titlePropertyId = titleProperty?.id;
  // Copied once when first seen, then only when the page's title changes:
  // a row renamed in the database a moment ago (its page not yet updated
  // here) is never set back.
  const copiedTitle = useRef<string | null>(null);
  useEffect(() => {
    if (title === undefined || !rowId || !titlePropertyId || !canEdit) return;
    const next = title.trim().slice(0, DATABASE_LIMITS.text);
    if (copiedTitle.current === next) return;
    copiedTitle.current = next;
    const current = typeof rowTitle === "string" ? rowTitle.trim() : "";
    if (next === current) return;
    update((data) => setCell(data, rowId, titlePropertyId, next || null));
  }, [title, rowId, titlePropertyId, rowTitle, canEdit, update]);

  const context = useMemo<DatabaseContextValue | null>(
    () =>
      data
        ? {
            data,
            update,
            editable: canEdit,
            publicView: false,
            members,
            memberName: (id) => names.get(id) || data.people[id] || "",
            userId: null,
            locale: i18n?.resolvedLanguage || i18n?.language || "en-US",
            openRowPage: () => {},
            canOpenRowPage: () => false,
            expandRow: () => {},
            titleEditRowId: null,
            editRowTitle: () => {},
            deleteBlock: null,
          }
        : null,
    [
      data,
      update,
      canEdit,
      members,
      names,
      i18n?.resolvedLanguage,
      i18n?.language,
    ],
  );

  if (!row || !context || !data) return null;
  const properties = data.properties.slice(1);
  const databaseName = data.title || t("pages:database.titlePlaceholder");

  return (
    <DatabaseContext.Provider value={context}>
      <section
        className="margaya-db-row-props"
        aria-label={t("pages:database.rowPage.label")}
      >
        <p className="margaya-db-row-props-source">
          <Table2 className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {t("pages:database.rowPage.source")}{" "}
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId"
              params={{ workspaceId, projectId, pageId: link.sourcePageId }}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              {databaseName}
            </Link>
          </span>
        </p>
        {properties.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            {properties.map((property) => (
              <DatabaseRowField
                key={property.id}
                property={property}
                row={row}
              />
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">
            {t("pages:database.rowPage.noProperties")}
          </p>
        )}
      </section>
    </DatabaseContext.Provider>
  );
}
